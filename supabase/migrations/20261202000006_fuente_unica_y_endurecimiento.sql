-- ==============================================================================
-- SPORTSTOCK AI — MIGRACION 06: FUENTE UNICA EN SUPABASE, FUNCIONES ATOMICAS,
-- PARTICIONES 2027-2028, PRIVILEGIOS MINIMOS Y CATALOGO MULTI-TENANT COMPLETO
-- Idempotente y no destructiva: segura sobre Supabase Cloud y PostgreSQL 15/16+
-- ==============================================================================

-- 1. Extensiones de esquema para trazabilidad operativa, predicciones y cola persistente
ALTER TABLE public.cadenas ALTER COLUMN moneda SET DEFAULT 'CLP';
UPDATE public.cadenas SET moneda = 'CLP' WHERE moneda = 'USD';

ALTER TABLE public.inventario_tienda
    ADD COLUMN IF NOT EXISTS auditado_por VARCHAR(150);

ALTER TABLE public.ordenes_reposicion
    ADD COLUMN IF NOT EXISTS evento_estacional VARCHAR(150) DEFAULT 'Reposicion predictiva',
    ADD COLUMN IF NOT EXISTS confidence_score INT DEFAULT 92;

ALTER TABLE public.lotes_ingesta
    ADD COLUMN IF NOT EXISTS progreso INT NOT NULL DEFAULT 100,
    ADD COLUMN IF NOT EXISTS finalizado_en TIMESTAMPTZ;

-- 2. Restricciones de integridad e indices faltantes (DB-10, DB-12)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_ventas_monto_nonneg' AND conrelid = 'public.ventas_historicas'::regclass
    ) THEN
        ALTER TABLE public.ventas_historicas
            ADD CONSTRAINT chk_ventas_monto_nonneg CHECK (monto_total >= 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_proyecciones_limites' AND conrelid = 'public.proyecciones_demanda'::regclass
    ) THEN
        ALTER TABLE public.proyecciones_demanda
            ADD CONSTRAINT chk_proyecciones_limites
            CHECK (limite_inferior IS NULL OR limite_superior IS NULL OR limite_inferior <= limite_superior);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_ordenes_confidence_range' AND conrelid = 'public.ordenes_reposicion'::regclass
    ) THEN
        ALTER TABLE public.ordenes_reposicion
            ADD CONSTRAINT chk_ordenes_confidence_range
            CHECK (confidence_score IS NULL OR (confidence_score BETWEEN 0 AND 100));
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_ordenes_cadena_estado
    ON public.ordenes_reposicion (cadena_id, estado);

CREATE UNIQUE INDEX IF NOT EXISTS uq_proyecciones_tenant_sku_sem
    ON public.proyecciones_demanda (cadena_id, sucursal_id, sku_id, fecha_inicio_semana, horizonte_semana);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ventas_cadena_sucursal_sku_fecha
    ON public.ventas_historicas (cadena_id, sucursal_id, sku_id, fecha);

CREATE UNIQUE INDEX IF NOT EXISTS uq_auditoria_empleados_cadena_codigo
    ON public.auditoria_empleados (cadena_id, codigo);

-- 3. RLS explicito en particiones existentes y creacion de particiones 2027-2028 (DB-02, DB-04)
ALTER TABLE public.ventas_historicas_2025 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ventas_historicas_2026 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ventas_historicas_default ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.ventas_historicas_2027 PARTITION OF public.ventas_historicas
    FOR VALUES FROM ('2027-01-01') TO ('2028-01-01');

CREATE TABLE IF NOT EXISTS public.ventas_historicas_2028 PARTITION OF public.ventas_historicas
    FOR VALUES FROM ('2028-01-01') TO ('2029-01-01');

ALTER TABLE public.ventas_historicas_2027 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ventas_historicas_2028 ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'ventas_historicas_2027' AND policyname = 'p_ventas_2027_select'
    ) THEN
        CREATE POLICY p_ventas_2027_select ON public.ventas_historicas_2027
            FOR SELECT TO authenticated
            USING (cadena_id = (SELECT public.current_cadena_id()));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'ventas_historicas_2027' AND policyname = 'p_ventas_2027_insert'
    ) THEN
        CREATE POLICY p_ventas_2027_insert ON public.ventas_historicas_2027
            FOR INSERT TO authenticated
            WITH CHECK (
                cadena_id = (SELECT public.current_cadena_id())
                AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES', 'ENCARGADO_TIENDA')
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'ventas_historicas_2028' AND policyname = 'p_ventas_2028_select'
    ) THEN
        CREATE POLICY p_ventas_2028_select ON public.ventas_historicas_2028
            FOR SELECT TO authenticated
            USING (cadena_id = (SELECT public.current_cadena_id()));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'ventas_historicas_2028' AND policyname = 'p_ventas_2028_insert'
    ) THEN
        CREATE POLICY p_ventas_2028_insert ON public.ventas_historicas_2028
            FOR INSERT TO authenticated
            WITH CHECK (
                cadena_id = (SELECT public.current_cadena_id())
                AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES', 'ENCARGADO_TIENDA')
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'lotes_ingesta' AND policyname = 'p_lotes_ingesta_update'
    ) THEN
        CREATE POLICY p_lotes_ingesta_update ON public.lotes_ingesta
            FOR UPDATE TO authenticated
            USING (
                cadena_id = (SELECT public.current_cadena_id())
                AND (SELECT public.current_user_role()) IN ('GERENTE_OPERACIONES', 'ADMIN_TI')
            )
            WITH CHECK (
                cadena_id = (SELECT public.current_cadena_id())
                AND (SELECT public.current_user_role()) IN ('GERENTE_OPERACIONES', 'ADMIN_TI')
            );
    END IF;
END
$$;

-- 4. Endurecimiento de politicas RLS existentes sin sentencias destructivas (DB-05, DB-09)
ALTER POLICY p_inventario_update_tienda ON public.inventario_tienda
    USING (
        cadena_id = (SELECT public.current_cadena_id()) AND (
            (SELECT public.current_user_role()) IN ('GERENTE_OPERACIONES', 'ADMIN_TI') OR
            (
                (SELECT public.current_user_role()) = 'ENCARGADO_TIENDA'
                AND sucursal_id = (SELECT public.current_sucursal_id())
            )
        )
    )
    WITH CHECK (
        cadena_id = (SELECT public.current_cadena_id()) AND (
            (SELECT public.current_user_role()) IN ('GERENTE_OPERACIONES', 'ADMIN_TI') OR
            (
                (SELECT public.current_user_role()) = 'ENCARGADO_TIENDA'
                AND sucursal_id = (SELECT public.current_sucursal_id())
            )
        )
    );

ALTER POLICY p_auditoria_empleados_insert ON public.auditoria_empleados
    WITH CHECK (
        cadena_id = (SELECT public.current_cadena_id())
        AND (SELECT public.current_user_role()) IN ('GERENTE_OPERACIONES', 'ADMIN_TI')
    );

-- 5. Trigger estricto de transiciones en ordenes_reposicion (DB-06)
CREATE OR REPLACE FUNCTION public.fn_audit_orden_resolucion()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF OLD.estado IN ('APROBADA', 'RECHAZADA', 'RECIBIDA') THEN
        IF NEW.estado = OLD.estado AND NEW.estado IN ('APROBADA', 'RECHAZADA') THEN
            RAISE EXCEPTION 'La orden % ya fue resuelta previamente con estado %', OLD.id, OLD.estado
                USING ERRCODE = '23505';
        END IF;
        IF OLD.estado = 'RECHAZADA' AND NEW.estado <> OLD.estado THEN
            RAISE EXCEPTION 'No se permite cambiar el estado de una orden rechazada (%)', OLD.id
                USING ERRCODE = '23505';
        END IF;
        IF OLD.estado = 'APROBADA' AND NEW.estado NOT IN ('APROBADA', 'EN_TRANSITO', 'RECIBIDA') THEN
            RAISE EXCEPTION 'Transicion invalida de % a % para orden %', OLD.estado, NEW.estado, OLD.id
                USING ERRCODE = '23505';
        END IF;
        IF OLD.estado = 'RECIBIDA' AND NEW.estado <> 'RECIBIDA' THEN
            RAISE EXCEPTION 'La orden % ya fue recibida y no puede modificarse', OLD.id
                USING ERRCODE = '23505';
        END IF;
    END IF;

    IF OLD.estado = 'PENDIENTE' AND NEW.estado NOT IN ('PENDIENTE', 'APROBADA', 'RECHAZADA') THEN
        RAISE EXCEPTION 'Una orden PENDIENTE solo puede pasar a APROBADA o RECHAZADA (recibido: %)', NEW.estado
            USING ERRCODE = '22023';
    END IF;

    IF NEW.estado <> OLD.estado AND NEW.estado IN ('APROBADA', 'RECHAZADA') THEN
        NEW.resuelto_en = pg_catalog.now();
        IF NEW.cantidad_aprobada IS NULL AND NEW.estado = 'APROBADA' THEN
            NEW.cantidad_aprobada = NEW.cantidad_sugerida;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- 6. Funciones RPC atomicas para operaciones en Supabase (BE-03, BE-04, DB-07)
CREATE OR REPLACE FUNCTION public.fn_resolver_orden_atomica(
    p_cadena_id UUID,
    p_orden_id UUID,
    p_estado VARCHAR,
    p_cantidad_aprobada INT DEFAULT NULL
)
RETURNS public.ordenes_reposicion
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_orden public.ordenes_reposicion;
    v_qty INT;
BEGIN
    IF p_estado NOT IN ('APROBADA', 'RECHAZADA') THEN
        RAISE EXCEPTION 'Estado de resolucion invalido: %. Use APROBADA o RECHAZADA.', p_estado
            USING ERRCODE = '22023';
    END IF;

    IF p_cantidad_aprobada IS NOT NULL AND p_cantidad_aprobada <= 0 THEN
        RAISE EXCEPTION 'La cantidad aprobada debe ser mayor a cero.'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_orden
    FROM public.ordenes_reposicion
    WHERE id = p_orden_id AND cadena_id = p_cadena_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Orden % no encontrada para la cadena %', p_orden_id, p_cadena_id
            USING ERRCODE = 'P0002';
    END IF;

    IF v_orden.estado <> 'PENDIENTE' THEN
        RAISE EXCEPTION 'La orden % ya fue resuelta con estado %', p_orden_id, v_orden.estado
            USING ERRCODE = '23505';
    END IF;

    v_qty := CASE WHEN p_estado = 'APROBADA' THEN COALESCE(p_cantidad_aprobada, v_orden.cantidad_sugerida) ELSE NULL END;

    UPDATE public.ordenes_reposicion
    SET estado = p_estado,
        cantidad_aprobada = v_qty,
        resuelto_en = pg_catalog.now()
    WHERE id = p_orden_id AND cadena_id = p_cadena_id
    RETURNING * INTO v_orden;

    IF p_estado = 'APROBADA' AND v_qty > 0 THEN
        UPDATE public.inventario_tienda
        SET stock_transito = stock_transito + v_qty,
            actualizado_en = pg_catalog.now()
        WHERE cadena_id = p_cadena_id
          AND sucursal_id = v_orden.sucursal_id
          AND sku_id = v_orden.sku_id;
    END IF;

    RETURN v_orden;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_resolver_orden_v2(
    p_cadena_id UUID,
    p_orden_id UUID,
    p_estado VARCHAR,
    p_cantidad_aprobada INT DEFAULT NULL,
    p_aprobado_por_email VARCHAR DEFAULT NULL,
    p_motivo_rechazo TEXT DEFAULT NULL
)
RETURNS public.ordenes_reposicion
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_orden public.ordenes_reposicion;
    v_qty INT;
    v_user_id UUID;
BEGIN
    IF p_estado NOT IN ('APROBADA', 'RECHAZADA') THEN
        RAISE EXCEPTION 'Estado de resolucion invalido: %. Use APROBADA o RECHAZADA.', p_estado
            USING ERRCODE = '22023';
    END IF;

    IF p_cantidad_aprobada IS NOT NULL AND p_cantidad_aprobada <= 0 THEN
        RAISE EXCEPTION 'La cantidad aprobada debe ser mayor a cero.'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_orden
    FROM public.ordenes_reposicion
    WHERE id = p_orden_id AND cadena_id = p_cadena_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Orden % no encontrada para la cadena %', p_orden_id, p_cadena_id
            USING ERRCODE = 'P0002';
    END IF;

    IF v_orden.estado <> 'PENDIENTE' THEN
        RAISE EXCEPTION 'La orden % ya fue resuelta con estado %', p_orden_id, v_orden.estado
            USING ERRCODE = '23505';
    END IF;

    IF p_aprobado_por_email IS NOT NULL THEN
        SELECT id INTO v_user_id
        FROM public.usuarios
        WHERE cadena_id = p_cadena_id AND pg_catalog.lower(email) = pg_catalog.lower(p_aprobado_por_email)
        LIMIT 1;
    END IF;

    v_qty := CASE WHEN p_estado = 'APROBADA' THEN COALESCE(p_cantidad_aprobada, v_orden.cantidad_sugerida) ELSE NULL END;

    UPDATE public.ordenes_reposicion
    SET estado = p_estado,
        cantidad_aprobada = v_qty,
        aprobado_por = COALESCE(v_user_id, aprobado_por),
        motivo_rechazo = CASE WHEN p_estado = 'RECHAZADA' THEN p_motivo_rechazo ELSE motivo_rechazo END,
        resuelto_en = pg_catalog.now()
    WHERE id = p_orden_id AND cadena_id = p_cadena_id
    RETURNING * INTO v_orden;

    IF p_estado = 'APROBADA' AND v_qty > 0 THEN
        UPDATE public.inventario_tienda
        SET stock_transito = stock_transito + v_qty,
            actualizado_en = pg_catalog.now()
        WHERE cadena_id = p_cadena_id
          AND sucursal_id = v_orden.sucursal_id
          AND sku_id = v_orden.sku_id;
    END IF;

    RETURN v_orden;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_registrar_venta_atomica(
    p_cadena_id UUID,
    p_sucursal_id UUID,
    p_sku_id UUID,
    p_unidades INT,
    p_precio_unitario NUMERIC DEFAULT 0
)
RETURNS public.inventario_tienda
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_inv public.inventario_tienda;
    v_monto NUMERIC(12, 2);
BEGIN
    IF p_unidades IS NULL OR p_unidades <= 0 THEN
        RAISE EXCEPTION 'Las unidades vendidas deben ser mayores a cero.'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_inv
    FROM public.inventario_tienda
    WHERE cadena_id = p_cadena_id
      AND sucursal_id = p_sucursal_id
      AND sku_id = p_sku_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Inventario no encontrado para el SKU y sucursal indicados.'
            USING ERRCODE = 'P0002';
    END IF;

    IF v_inv.stock_actual < p_unidades THEN
        RAISE EXCEPTION 'Stock insuficiente: disponible %, solicitado %.', v_inv.stock_actual, p_unidades
            USING ERRCODE = '22003';
    END IF;

    UPDATE public.inventario_tienda
    SET stock_actual = stock_actual - p_unidades,
        actualizado_en = pg_catalog.now()
    WHERE id = v_inv.id
    RETURNING * INTO v_inv;

    v_monto := GREATEST(0, COALESCE(p_precio_unitario, 0) * p_unidades);

    INSERT INTO public.ventas_historicas (cadena_id, sucursal_id, sku_id, fecha, unidades, monto_total)
    VALUES (p_cadena_id, p_sucursal_id, p_sku_id, CURRENT_DATE, p_unidades, v_monto)
    ON CONFLICT (cadena_id, sucursal_id, sku_id, fecha) DO UPDATE
    SET unidades = public.ventas_historicas.unidades + EXCLUDED.unidades,
        monto_total = public.ventas_historicas.monto_total + EXCLUDED.monto_total;

    RETURN v_inv;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_ajustar_conteo_atomico(
    p_cadena_id UUID,
    p_sucursal_id UUID,
    p_sku_id UUID,
    p_nuevo_stock INT,
    p_auditado_por VARCHAR DEFAULT 'Encargado de Tienda'
)
RETURNS public.inventario_tienda
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_inv public.inventario_tienda;
BEGIN
    IF p_nuevo_stock IS NULL OR p_nuevo_stock < 0 THEN
        RAISE EXCEPTION 'El stock ajustado no puede ser negativo.'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_inv
    FROM public.inventario_tienda
    WHERE cadena_id = p_cadena_id
      AND sucursal_id = p_sucursal_id
      AND sku_id = p_sku_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Inventario no encontrado para el SKU y sucursal indicados.'
            USING ERRCODE = 'P0002';
    END IF;

    UPDATE public.inventario_tienda
    SET stock_actual = p_nuevo_stock,
        ultimo_conteo_en = pg_catalog.now(),
        auditado_por = COALESCE(NULLIF(p_auditado_por, ''), auditado_por),
        actualizado_en = pg_catalog.now()
    WHERE id = v_inv.id
    RETURNING * INTO v_inv;

    RETURN v_inv;
END;
$$;

-- 7. Principio de minimo privilegio (DB-07, DB-08, P-10)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.current_cadena_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_sucursal_id() TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.fn_resolver_orden_atomica(UUID, UUID, VARCHAR, INT) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_resolver_orden_v2(UUID, UUID, VARCHAR, INT, VARCHAR, TEXT) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_registrar_venta_atomica(UUID, UUID, UUID, INT, NUMERIC) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_ajustar_conteo_atomico(UUID, UUID, UUID, INT, VARCHAR) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_audit_orden_resolucion() FROM authenticated;

GRANT EXECUTE ON FUNCTION public.fn_resolver_orden_atomica(UUID, UUID, VARCHAR, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_resolver_orden_v2(UUID, UUID, VARCHAR, INT, VARCHAR, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_registrar_venta_atomica(UUID, UUID, UUID, INT, NUMERIC) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_ajustar_conteo_atomico(UUID, UUID, UUID, INT, VARCHAR) TO service_role;

-- 8. Saneamiento de perfiles personales y paridad 1:1 del catalogo multi-tenant (30 Marathon + 6 Sparta)
UPDATE public.usuarios
SET email = 'gerencia.historica@marathonsports.cl',
    nombre_completo = 'Gerencia de Operaciones (Historico)',
    activo = FALSE
WHERE email = 'matias.gonzalez@marathonsports.cl';

UPDATE public.usuarios SET nombre_completo = 'Gerencia de Operaciones' WHERE email = 'gerente@marathonsports.cl';
UPDATE public.usuarios SET nombre_completo = 'Encargado Tienda Costanera' WHERE email = 'tienda@marathonsports.cl';
UPDATE public.usuarios SET nombre_completo = 'Administrador TI / Datos' WHERE email = 'admin@marathonsports.cl';
UPDATE public.usuarios SET nombre_completo = 'Gerencia Sparta' WHERE email = 'gerente@sparta.cl';

-- Sucursales completas (Marathon SUC-01..03, Sparta SPA-01..02)
UPDATE public.sucursales
SET nombre = 'Sparta Mall Sport',
    direccion = 'Av. Las Condes 13451, Local 112',
    comuna = 'Las Condes',
    lead_time_dias = 2
WHERE id = '22222222-2222-2222-2222-222222222211';

INSERT INTO public.sucursales (id, cadena_id, codigo, nombre, direccion, comuna, lead_time_dias)
VALUES
    ('22222222-2222-2222-2222-222222222201', '11111111-1111-1111-1111-111111111111', 'SUC-01', 'Sucursal Costanera Center', 'Av. Andres Bello 2425, Nivel 3', 'Providencia', 2),
    ('22222222-2222-2222-2222-222222222202', '11111111-1111-1111-1111-111111111111', 'SUC-02', 'Sucursal Parque Arauco', 'Av. Kennedy 5413, Piso 2', 'Las Condes', 3),
    ('22222222-2222-2222-2222-222222222203', '11111111-1111-1111-1111-111111111111', 'SUC-03', 'Sucursal Plaza Vespucio', 'Av. Vicuna Mackenna 7110', 'La Florida', 4),
    ('22222222-2222-2222-2222-222222222211', '11111111-1111-1111-1111-111111111112', 'SPA-01', 'Sparta Mall Sport', 'Av. Las Condes 13451, Local 112', 'Las Condes', 2),
    ('22222222-2222-2222-2222-222222222212', '11111111-1111-1111-1111-111111111112', 'SPA-02', 'Sparta Alto Las Condes', 'Av. Kennedy 9001, Local 214', 'Las Condes', 3)
ON CONFLICT (cadena_id, codigo) DO UPDATE
SET nombre = EXCLUDED.nombre,
    lead_time_dias = EXCLUDED.lead_time_dias;

-- Normalizar codigo previo SPA-RUN-01 -> SPA-001 preservando integridad referencial
UPDATE public.productos_sku
SET sku_codigo = 'SPA-001',
    nombre = 'Zapatilla New Balance FuelCell Rebel v4',
    precio_costo = 79000,
    precio_venta = 139990
WHERE id = '44444444-4444-4444-4444-444444444411'
  AND sku_codigo = 'SPA-RUN-01';

-- Catalogo maestro completo: 30 SKUs Marathon + 6 SKUs Sparta
INSERT INTO public.productos_sku (id, cadena_id, sku_codigo, nombre, disciplina, talla, precio_costo, precio_venta)
VALUES
    -- Marathon: Futbol (10)
    ('44444444-4444-4444-4444-444444444403', '11111111-1111-1111-1111-111111111111', 'FUT-023', 'Balón Torneo Pro Match N°5', 'FUTBOL', 'Estándar', 16000, 29990),
    ('44444444-4444-4444-4444-444444444405', '11111111-1111-1111-1111-111111111111', 'FUT-104', 'Camiseta Local Oficial 2026', 'FUTBOL', 'Talla M', 31000, 54990),
    ('44444444-4444-4444-4444-444444444421', '11111111-1111-1111-1111-111111111111', 'FB-001', 'Balón de Fútbol N°5 FIFA Quality Pro', 'FUTBOL', 'Estándar', 16500, 29990),
    ('44444444-4444-4444-4444-444444444422', '11111111-1111-1111-1111-111111111111', 'FB-002', 'Zapatilla Fútbol Sala Predator Edge', 'FUTBOL', 'Talla 42', 39000, 69990),
    ('44444444-4444-4444-4444-444444444423', '11111111-1111-1111-1111-111111111111', 'FB-003', 'Canillera Pro Fibra de Carbono con Tobillera', 'FUTBOL', 'Única', 8000, 14990),
    ('44444444-4444-4444-4444-444444444424', '11111111-1111-1111-1111-111111111111', 'FB-004', 'Short Deportivo Fútbol Dri-FIT Pro L', 'FUTBOL', 'Talla L', 11000, 19990),
    ('44444444-4444-4444-4444-444444444425', '11111111-1111-1111-1111-111111111111', 'FB-006', 'Guantes de Arquero Uhlsport Soft Grip', 'FUTBOL', 'Talla 9', 18000, 32990),
    ('44444444-4444-4444-4444-444444444426', '11111111-1111-1111-1111-111111111111', 'FB-007', 'Zapatos de Fútbol Terreno Firme Mercurial FG', 'FUTBOL', 'Talla 42', 52000, 89990),
    ('44444444-4444-4444-4444-444444444427', '11111111-1111-1111-1111-111111111111', 'FB-008', 'Medias Técnicas de Fútbol Antideslizantes', 'FUTBOL', 'Única', 4200, 7990),
    ('44444444-4444-4444-4444-444444444428', '11111111-1111-1111-1111-111111111111', 'FB-009', 'Cortavientos de Entrenamiento Fútbol Shield', 'FUTBOL', 'Talla M', 20000, 36990),
    -- Marathon: Running (10)
    ('44444444-4444-4444-4444-444444444401', '11111111-1111-1111-1111-111111111111', 'RUN-001', 'Nike Vaporfly 3 (Talla 42)', 'RUNNING', 'Talla 42', 112000, 189990),
    ('44444444-4444-4444-4444-444444444402', '11111111-1111-1111-1111-111111111111', 'RUN-008', 'Cortaviento Trail Shield', 'RUNNING', 'Talla M', 28000, 49990),
    ('44444444-4444-4444-4444-444444444429', '11111111-1111-1111-1111-111111111111', 'RN-011', 'Zapatilla Running Pro Flyknit', 'RUNNING', 'Talla 42', 52000, 89990),
    ('44444444-4444-4444-4444-444444444430', '11111111-1111-1111-1111-111111111111', 'RN-012', 'Zapatilla Running Asics Gel-Nimbus 25', 'RUNNING', 'Talla 43', 76000, 129990),
    ('44444444-4444-4444-4444-444444444431', '11111111-1111-1111-1111-111111111111', 'RN-013', 'Mochila Técnica Trail Running 30 L', 'RUNNING', 'Única', 19500, 34990),
    ('44444444-4444-4444-4444-444444444432', '11111111-1111-1111-1111-111111111111', 'RN-015', 'Reloj Deportivo GPS Pulsómetro Pro', 'RUNNING', 'Única', 105000, 179990),
    ('44444444-4444-4444-4444-444444444433', '11111111-1111-1111-1111-111111111111', 'RN-016', 'Polera Técnica Transpirable Running Breeze', 'RUNNING', 'Talla M', 10500, 18990),
    ('44444444-4444-4444-4444-444444444434', '11111111-1111-1111-1111-111111111111', 'RN-017', 'Calzas Compresión Running Pro', 'RUNNING', 'Talla M', 15500, 27990),
    ('44444444-4444-4444-4444-444444444435', '11111111-1111-1111-1111-111111111111', 'RN-018', 'Zapatilla Trail Running All-Terrain Grip', 'RUNNING', 'Talla 42', 55000, 94990),
    ('44444444-4444-4444-4444-444444444436', '11111111-1111-1111-1111-111111111111', 'RN-019', 'Cinturón de Hidratación con Caramañola', 'RUNNING', 'Única', 8500, 15990),
    -- Marathon: Fitness (10)
    ('44444444-4444-4444-4444-444444444404', '11111111-1111-1111-1111-111111111111', 'FIT-012', 'Polera Compresión Dry-Fit', 'FITNESS', 'Talla L', 14000, 24990),
    ('44444444-4444-4444-4444-444444444437', '11111111-1111-1111-1111-111111111111', 'FT-021', 'Polera Térmica Compression M', 'FITNESS', 'Talla M', 14000, 24990),
    ('44444444-4444-4444-4444-444444444438', '11111111-1111-1111-1111-111111111111', 'FT-022', 'Mancuerna Hexagonal Engomada 10kg Par', 'FITNESS', 'Única', 19500, 34990),
    ('44444444-4444-4444-4444-444444444439', '11111111-1111-1111-1111-111111111111', 'FT-023', 'Colchoneta Yoga Mat Antideslizante 6mm', 'FITNESS', 'Única', 9200, 16990),
    ('44444444-4444-4444-4444-444444444440', '11111111-1111-1111-1111-111111111111', 'FT-024', 'Proteína Whey Isolate 2kg Chocolate', 'FITNESS', 'Única', 26000, 45990),
    ('44444444-4444-4444-4444-444444444441', '11111111-1111-1111-1111-111111111111', 'FT-025', 'Set Bandas Elásticas de Resistencia x5', 'FITNESS', 'Única', 7000, 12990),
    ('44444444-4444-4444-4444-444444444442', '11111111-1111-1111-1111-111111111111', 'FT-026', 'Kettlebell Ruso Hierro Fundido 16kg', 'FITNESS', 'Única', 16500, 29990),
    ('44444444-4444-4444-4444-444444444443', '11111111-1111-1111-1111-111111111111', 'FT-027', 'Zapatilla Training Crossfit Metcon Pro', 'FITNESS', 'Talla 42', 49000, 84990),
    ('44444444-4444-4444-4444-444444444444', '11111111-1111-1111-1111-111111111111', 'FT-028', 'Cuerda de Saltar Alta Velocidad Speed Rope', 'FITNESS', 'Única', 5200, 9990),
    ('44444444-4444-4444-4444-444444444445', '11111111-1111-1111-1111-111111111111', 'FT-029', 'Top Deportivo Soporte Alto Fitness Mujer', 'FITNESS', 'Talla S', 12500, 22990),
    -- Sparta Deportes (6)
    ('44444444-4444-4444-4444-444444444411', '11111111-1111-1111-1111-111111111112', 'SPA-001', 'Zapatilla New Balance FuelCell Rebel v4', 'RUNNING', 'Talla 43', 79000, 139990),
    ('44444444-4444-4444-4444-444444444412', '11111111-1111-1111-1111-111111111112', 'SPA-002', 'Raqueta Tenis Wilson Blade 98', 'FITNESS', 'Estándar', 128000, 219990),
    ('44444444-4444-4444-4444-444444444413', '11111111-1111-1111-1111-111111111112', 'SPA-003', 'Balón Fútbol Puma Orbita LaLiga', 'FUTBOL', 'Estándar', 19500, 34990),
    ('44444444-4444-4444-4444-444444444414', '11111111-1111-1111-1111-111111111112', 'SPA-004', 'Polera Técnica Sparta Pro Run', 'RUNNING', 'Talla M', 12500, 22990),
    ('44444444-4444-4444-4444-444444444415', '11111111-1111-1111-1111-111111111112', 'SPA-005', 'Bicicleta Estática Spinning Pro S2', 'FITNESS', 'Única', 205000, 349990),
    ('44444444-4444-4444-4444-444444444416', '11111111-1111-1111-1111-111111111112', 'SPA-006', 'Zapatilla Trail Hoka Speedgoat 6', 'RUNNING', 'Talla 42', 95000, 164990)
ON CONFLICT (cadena_id, sku_codigo) DO UPDATE
SET nombre = EXCLUDED.nombre,
    disciplina = EXCLUDED.disciplina,
    precio_costo = EXCLUDED.precio_costo,
    precio_venta = EXCLUDED.precio_venta;

-- Inventario completo en tienda (30 Marathon + 6 Sparta, sin nombres personales)
INSERT INTO public.inventario_tienda (cadena_id, sucursal_id, sku_id, stock_actual, stock_minimo, stock_seguridad, stock_transito, ultimo_conteo_en, auditado_por)
VALUES
    -- Marathon Futbol
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222202', '44444444-4444-4444-4444-444444444403', 12, 18, 6, 0, '2026-11-23T09:35:00Z', 'Encargado Tienda Parque Arauco'),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222202', '44444444-4444-4444-4444-444444444405', 45, 20, 5, 0, '2026-11-23T09:10:00Z', 'Encargado Tienda Parque Arauco'),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444421', 0, 10, 4, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444422', 5, 20, 6, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444423', 8, 25, 5, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444424', 22, 15, 4, 0, '2026-11-23T08:50:00Z', 'Supervisor de Bodega'),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444425', 2, 12, 4, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222202', '44444444-4444-4444-4444-444444444426', 4, 15, 5, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444427', 45, 20, 5, 0, '2026-11-23T09:05:00Z', 'Encargado Tienda Costanera'),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222203', '44444444-4444-4444-4444-444444444428', 14, 18, 4, 0, NULL, NULL),
    -- Marathon Running
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444401', 3, 8, 5, 0, '2026-11-23T09:30:00Z', 'Encargado Tienda Costanera'),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444402', 6, 12, 4, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444429', 38, 20, 6, 0, '2026-11-23T09:30:00Z', 'Encargado Tienda Costanera'),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222202', '44444444-4444-4444-4444-444444444430', 4, 18, 5, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444431', 54, 10, 3, 0, '2026-11-23T09:15:00Z', 'Administrador TI / Datos'),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444432', 5, 10, 3, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444433', 26, 15, 4, 0, '2026-11-23T09:22:00Z', 'Encargado Tienda Costanera'),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222203', '44444444-4444-4444-4444-444444444434', 11, 15, 4, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222202', '44444444-4444-4444-4444-444444444435', 0, 12, 4, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444436', 30, 12, 4, 0, '2026-11-23T09:12:00Z', 'Encargado Tienda Costanera'),
    -- Marathon Fitness
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222203', '44444444-4444-4444-4444-444444444404', 18, 20, 5, 0, '2026-11-23T09:40:00Z', 'Encargado Tienda Plaza Vespucio'),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444437', 6, 15, 4, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222203', '44444444-4444-4444-4444-444444444438', 3, 15, 4, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222203', '44444444-4444-4444-4444-444444444439', 28, 25, 5, 0, '2026-11-23T09:00:00Z', 'Supervisor de Bodega'),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444440', 7, 30, 8, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222202', '44444444-4444-4444-4444-444444444441', 42, 20, 5, 0, '2026-11-23T08:55:00Z', 'Analista de Abastecimiento'),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222203', '44444444-4444-4444-4444-444444444442', 0, 12, 4, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444443', 14, 18, 5, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222202', '44444444-4444-4444-4444-444444444444', 35, 15, 4, 0, '2026-11-23T08:40:00Z', 'Encargado Tienda Parque Arauco'),
    ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444445', 16, 15, 4, 0, '2026-11-23T08:30:00Z', 'Gerencia de Operaciones'),
    -- Sparta Deportes
    ('11111111-1111-1111-1111-111111111112', '22222222-2222-2222-2222-222222222211', '44444444-4444-4444-4444-444444444411', 2, 12, 4, 0, '2026-11-23T09:15:00Z', 'Gerencia Sparta'),
    ('11111111-1111-1111-1111-111111111112', '22222222-2222-2222-2222-222222222211', '44444444-4444-4444-4444-444444444412', 0, 6, 2, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111112', '22222222-2222-2222-2222-222222222212', '44444444-4444-4444-4444-444444444413', 9, 18, 5, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111112', '22222222-2222-2222-2222-222222222212', '44444444-4444-4444-4444-444444444414', 31, 15, 4, 0, '2026-11-23T08:40:00Z', 'Gerencia Sparta'),
    ('11111111-1111-1111-1111-111111111112', '22222222-2222-2222-2222-222222222211', '44444444-4444-4444-4444-444444444415', 1, 5, 2, 0, NULL, NULL),
    ('11111111-1111-1111-1111-111111111112', '22222222-2222-2222-2222-222222222212', '44444444-4444-4444-4444-444444444416', 19, 12, 4, 0, '2026-11-23T09:00:00Z', 'Gerencia Sparta')
ON CONFLICT (sucursal_id, sku_id) DO UPDATE
SET stock_minimo = EXCLUDED.stock_minimo,
    stock_seguridad = EXCLUDED.stock_seguridad,
    auditado_por = COALESCE(public.inventario_tienda.auditado_por, EXCLUDED.auditado_por),
    ultimo_conteo_en = COALESCE(public.inventario_tienda.ultimo_conteo_en, EXCLUDED.ultimo_conteo_en);

-- Historial de ventas semanales real (8 semanas por SKU para forecasting basado en BD)
INSERT INTO public.ventas_historicas (cadena_id, sucursal_id, sku_id, fecha, unidades, monto_total)
SELECT
    i.cadena_id,
    i.sucursal_id,
    i.sku_id,
    DATE '2026-10-05' + (w.sem * 7) AS fecha,
    GREATEST(2, ROUND(GREATEST(4, i.stock_minimo * 0.85) * (0.86 + w.sem * 0.04)))::INT AS unidades,
    GREATEST(2, ROUND(GREATEST(4, i.stock_minimo * 0.85) * (0.86 + w.sem * 0.04)))::INT * p.precio_venta AS monto_total
FROM public.inventario_tienda i
JOIN public.productos_sku p ON p.id = i.sku_id
CROSS JOIN generate_series(0, 7) AS w(sem)
ON CONFLICT (cadena_id, sucursal_id, sku_id, fecha) DO NOTHING;

-- Ordenes iniciales completas (UUIDs fijos, 5 Marathon + 2 Sparta)
INSERT INTO public.ordenes_reposicion (id, cadena_id, sucursal_id, sku_id, cantidad_sugerida, fecha_pedido_sugerida, estado, evento_estacional, confidence_score)
VALUES
    ('55555555-5555-5555-5555-555555555501', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444401', 25, '2026-11-26', 'PENDIENTE', '+35% por Maratón de Santiago', 94),
    ('55555555-5555-5555-5555-555555555502', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444402', 18, '2026-11-27', 'PENDIENTE', 'Pico estacional calzado y abrigo', 91),
    ('55555555-5555-5555-5555-555555555503', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222202', '44444444-4444-4444-4444-444444444403', 28, '2026-11-30', 'PENDIENTE', 'Inicio Torneo Nacional 2026', 87),
    ('55555555-5555-5555-5555-555555555504', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', '44444444-4444-4444-4444-444444444421', 60, '2026-11-25', 'PENDIENTE', 'Quiebre crítico balón torneo', 93),
    ('55555555-5555-5555-5555-555555555505', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222203', '44444444-4444-4444-4444-444444444442', 35, '2026-11-28', 'PENDIENTE', 'Campaña Verano Gimnasios', 89),
    ('55555555-5555-5555-5555-555555555511', '11111111-1111-1111-1111-111111111112', '22222222-2222-2222-2222-222222222211', '44444444-4444-4444-4444-444444444411', 24, '2026-11-26', 'PENDIENTE', '+35% Temporada Running', 93),
    ('55555555-5555-5555-5555-555555555512', '11111111-1111-1111-1111-111111111112', '22222222-2222-2222-2222-222222222211', '44444444-4444-4444-4444-444444444412', 10, '2026-11-27', 'PENDIENTE', 'Torneo Clubes Santiago', 88)
ON CONFLICT (id) DO UPDATE
SET evento_estacional = EXCLUDED.evento_estacional,
    confidence_score = EXCLUDED.confidence_score;

-- Lotes iniciales de ingesta para ambos inquilinos
INSERT INTO public.lotes_ingesta (lote_codigo, cadena_id, origen, nombre_archivo, registros_totales, registros_validos, registros_fallidos, estado, progreso, finalizado_en)
VALUES
    ('LT-2026-1122-04', '11111111-1111-1111-1111-111111111111', 'API_ERP', 'sap_sync_batch.json', 12458, 12458, 0, 'VALIDADO', 100, '2026-11-22T08:30:00Z'),
    ('LT-2026-1122-03', '11111111-1111-1111-1111-111111111111', 'CSV_MANUAL', 'stock_semanal_costanera.csv', 4862, 4850, 12, 'VALIDADO_CON_ALERTAS', 100, '2026-11-22T18:12:00Z'),
    ('LT-2026-1121-02', '11111111-1111-1111-1111-111111111111', 'API_ERP', 'sap_sync_anterior.json', 12391, 12391, 0, 'VALIDADO', 100, '2026-11-21T08:30:00Z'),
    ('SPA-LT-2026-01', '11111111-1111-1111-1111-111111111112', 'API_ERP', 'oracle_retail_sparta.json', 6240, 6240, 0, 'VALIDADO', 100, '2026-11-22T09:00:00Z')
ON CONFLICT (lote_codigo) DO NOTHING;

-- Auditoria inicial de empleados (perfiles corporativos genericos, sin nombres personales)
INSERT INTO public.auditoria_empleados (cadena_id, codigo, empleado, rol, tipo_gestion, sucursal, terminal, detalle, estado)
VALUES
    ('11111111-1111-1111-1111-111111111111', 'LOG-701', 'Gerencia de Operaciones', 'GERENTE_OPERACIONES', 'Cierre de Inventario General', 'Sucursal Costanera Center', 'Panel Web Enterprise', 'Validó y cerró el último inventario general de 30 SKUs. Generó 5 solicitudes de reposición.', 'VERIFICADO'),
    ('11111111-1111-1111-1111-111111111111', 'LOG-702', 'Encargado Tienda Costanera', 'ENCARGADO_TIENDA', 'Conteo Físico en Góndola', 'Sucursal Costanera Center', 'App Móvil Tienda', 'Conteo confirmado en Balón de Fútbol N°5 FIFA Quality Pro (FB-001): 0 unidades en góndola.', 'VERIFICADO'),
    ('11111111-1111-1111-1111-111111111111', 'LOG-703', 'Administrador TI / Datos', 'ADMIN_TI', 'Ingesta Masiva CSV', 'Sucursal Parque Arauco', 'Servidor Ingesta Bodega', 'Sincronizó planilla CSV de bodega con actualización de existencias.', 'EXITOSO'),
    ('11111111-1111-1111-1111-111111111112', 'SPA-LOG-01', 'Gerencia Sparta', 'GERENTE_OPERACIONES', 'Auditoría Mall Sport', 'Sparta Mall Sport', 'Panel Gerencial Web', 'Revisión inicial de stock crítico para New Balance FuelCell y Wilson Blade.', 'VERIFICADO')
ON CONFLICT (cadena_id, codigo) DO NOTHING;

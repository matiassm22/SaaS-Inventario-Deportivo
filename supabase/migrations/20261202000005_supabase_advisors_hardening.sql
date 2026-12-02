-- ==============================================================================
-- SPORTSTOCK AI — MIGRACIÓN 05: HARDENING DE SUPABASE ADVISORS (SEGURIDAD Y RENDIMIENTO)
-- Resuelve:
--   - 5 WARN  function_search_path_mutable (SET search_path = '')
--   - 3 INFO  rls_enabled_no_policy (particiones ventas_historicas_2025/2026/default)
--   - 4 WARN  multiple_permissive_policies (separación SELECT vs INSERT/UPDATE/DELETE)
--   - 21 INFO unindexed_foreign_keys (índices B-Tree sobre todas las FKs)
--   - Optimización initplan: (SELECT public.current_cadena_id()) en políticas RLS
--   - Paridad de semilla multi-tenant (Marathon Sports Chile + Sparta Deportes)
-- ==============================================================================

-- 1. Funciones auxiliares con search_path fijo vacío (seguro ante search_path hijacking)
CREATE OR REPLACE FUNCTION public.current_cadena_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    jwt_claims JSONB;
    raw_val TEXT;
BEGIN
    raw_val := NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '');
    IF raw_val IS NOT NULL THEN
        jwt_claims := raw_val::JSONB;
        raw_val := COALESCE(
            NULLIF(jwt_claims -> 'app_metadata' ->> 'cadena_id', ''),
            NULLIF(jwt_claims ->> 'cadena_id', '')
        );
        IF raw_val IS NOT NULL THEN
            RETURN raw_val::UUID;
        END IF;
    END IF;

    RETURN COALESCE(
        NULLIF(pg_catalog.current_setting('request.jwt.claim.cadena_id', true), '')::UUID,
        NULLIF(pg_catalog.current_setting('app.current_cadena_id', true), '')::UUID
    );
EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    jwt_claims JSONB;
    raw_val TEXT;
BEGIN
    raw_val := NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '');
    IF raw_val IS NOT NULL THEN
        jwt_claims := raw_val::JSONB;
        raw_val := COALESCE(
            NULLIF(jwt_claims -> 'app_metadata' ->> 'rol', ''),
            NULLIF(jwt_claims ->> 'rol', '')
        );
        IF raw_val IS NOT NULL THEN
            RETURN raw_val;
        END IF;
    END IF;

    RETURN COALESCE(
        NULLIF(pg_catalog.current_setting('request.jwt.claim.rol', true), ''),
        NULLIF(pg_catalog.current_setting('app.current_rol', true), '')
    );
EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.current_sucursal_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    jwt_claims JSONB;
    raw_val TEXT;
BEGIN
    raw_val := NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '');
    IF raw_val IS NOT NULL THEN
        jwt_claims := raw_val::JSONB;
        raw_val := COALESCE(
            NULLIF(jwt_claims -> 'app_metadata' ->> 'sucursal_id', ''),
            NULLIF(jwt_claims ->> 'sucursal_id', '')
        );
        IF raw_val IS NOT NULL THEN
            RETURN raw_val::UUID;
        END IF;
    END IF;

    RETURN COALESCE(
        NULLIF(pg_catalog.current_setting('request.jwt.claim.sucursal_id', true), '')::UUID,
        NULLIF(pg_catalog.current_setting('app.current_sucursal_id', true), '')::UUID
    );
EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_audit_orden_resolucion()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF OLD.estado <> 'PENDIENTE' AND NEW.estado IN ('APROBADA', 'RECHAZADA') AND NEW.estado = OLD.estado THEN
        RAISE EXCEPTION 'La orden % ya fue resuelta previamente con estado %', OLD.id, OLD.estado
            USING ERRCODE = '23505';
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

-- 2. Eliminar políticas FOR ALL duplicadas sobre SELECT y aplicar initplan (SELECT fn())

-- 2.1 CADENAS
DROP POLICY IF EXISTS p_cadenas_select ON public.cadenas;
CREATE POLICY p_cadenas_select ON public.cadenas
    FOR SELECT TO authenticated
    USING (id = (SELECT public.current_cadena_id()));

-- 2.2 SUCURSALES (1 sola política por acción)
DROP POLICY IF EXISTS p_sucursales_select ON public.sucursales;
DROP POLICY IF EXISTS p_sucursales_admin ON public.sucursales;
DROP POLICY IF EXISTS p_sucursales_insert ON public.sucursales;
DROP POLICY IF EXISTS p_sucursales_update ON public.sucursales;
DROP POLICY IF EXISTS p_sucursales_delete ON public.sucursales;

CREATE POLICY p_sucursales_select ON public.sucursales
    FOR SELECT TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()));

CREATE POLICY p_sucursales_insert ON public.sucursales
    FOR INSERT TO authenticated
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES'));

CREATE POLICY p_sucursales_update ON public.sucursales
    FOR UPDATE TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES'))
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES'));

CREATE POLICY p_sucursales_delete ON public.sucursales
    FOR DELETE TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES'));

-- 2.3 USUARIOS (1 sola política por acción)
DROP POLICY IF EXISTS p_usuarios_select ON public.usuarios;
DROP POLICY IF EXISTS p_usuarios_admin ON public.usuarios;
DROP POLICY IF EXISTS p_usuarios_insert ON public.usuarios;
DROP POLICY IF EXISTS p_usuarios_update ON public.usuarios;
DROP POLICY IF EXISTS p_usuarios_delete ON public.usuarios;

CREATE POLICY p_usuarios_select ON public.usuarios
    FOR SELECT TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()));

CREATE POLICY p_usuarios_insert ON public.usuarios
    FOR INSERT TO authenticated
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) = 'ADMIN_TI');

CREATE POLICY p_usuarios_update ON public.usuarios
    FOR UPDATE TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) = 'ADMIN_TI')
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) = 'ADMIN_TI');

CREATE POLICY p_usuarios_delete ON public.usuarios
    FOR DELETE TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) = 'ADMIN_TI');

-- 2.4 PRODUCTOS_SKU (1 sola política por acción)
DROP POLICY IF EXISTS p_productos_sku_select ON public.productos_sku;
DROP POLICY IF EXISTS p_productos_sku_admin ON public.productos_sku;
DROP POLICY IF EXISTS p_productos_sku_insert ON public.productos_sku;
DROP POLICY IF EXISTS p_productos_sku_update ON public.productos_sku;
DROP POLICY IF EXISTS p_productos_sku_delete ON public.productos_sku;

CREATE POLICY p_productos_sku_select ON public.productos_sku
    FOR SELECT TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()));

CREATE POLICY p_productos_sku_insert ON public.productos_sku
    FOR INSERT TO authenticated
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES'));

CREATE POLICY p_productos_sku_update ON public.productos_sku
    FOR UPDATE TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES'))
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES'));

CREATE POLICY p_productos_sku_delete ON public.productos_sku
    FOR DELETE TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES'));

-- 2.5 PROYECCIONES_DEMANDA (1 sola política por acción)
DROP POLICY IF EXISTS p_proyecciones_select ON public.proyecciones_demanda;
DROP POLICY IF EXISTS p_proyecciones_manage ON public.proyecciones_demanda;
DROP POLICY IF EXISTS p_proyecciones_insert ON public.proyecciones_demanda;
DROP POLICY IF EXISTS p_proyecciones_update ON public.proyecciones_demanda;
DROP POLICY IF EXISTS p_proyecciones_delete ON public.proyecciones_demanda;

CREATE POLICY p_proyecciones_select ON public.proyecciones_demanda
    FOR SELECT TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()));

CREATE POLICY p_proyecciones_insert ON public.proyecciones_demanda
    FOR INSERT TO authenticated
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('GERENTE_OPERACIONES', 'ADMIN_TI'));

CREATE POLICY p_proyecciones_update ON public.proyecciones_demanda
    FOR UPDATE TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('GERENTE_OPERACIONES', 'ADMIN_TI'))
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('GERENTE_OPERACIONES', 'ADMIN_TI'));

CREATE POLICY p_proyecciones_delete ON public.proyecciones_demanda
    FOR DELETE TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('GERENTE_OPERACIONES', 'ADMIN_TI'));

-- 2.6 INVENTARIO_TIENDA, ÓRDENES, LOTES, AUDITORÍA (con initplan)
DROP POLICY IF EXISTS p_inventario_select ON public.inventario_tienda;
CREATE POLICY p_inventario_select ON public.inventario_tienda
    FOR SELECT TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()));

DROP POLICY IF EXISTS p_inventario_insert ON public.inventario_tienda;
CREATE POLICY p_inventario_insert ON public.inventario_tienda
    FOR INSERT TO authenticated
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES'));

DROP POLICY IF EXISTS p_inventario_update_tienda ON public.inventario_tienda;
CREATE POLICY p_inventario_update_tienda ON public.inventario_tienda
    FOR UPDATE TO authenticated
    USING (
        cadena_id = (SELECT public.current_cadena_id()) AND (
            (SELECT public.current_user_role()) IN ('GERENTE_OPERACIONES', 'ADMIN_TI') OR
            ((SELECT public.current_user_role()) = 'ENCARGADO_TIENDA' AND ((SELECT public.current_sucursal_id()) IS NULL OR sucursal_id = (SELECT public.current_sucursal_id())))
        )
    )
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()));

DROP POLICY IF EXISTS p_ordenes_select ON public.ordenes_reposicion;
CREATE POLICY p_ordenes_select ON public.ordenes_reposicion
    FOR SELECT TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()));

DROP POLICY IF EXISTS p_ordenes_insert ON public.ordenes_reposicion;
CREATE POLICY p_ordenes_insert ON public.ordenes_reposicion
    FOR INSERT TO authenticated
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('GERENTE_OPERACIONES', 'ENCARGADO_TIENDA'));

DROP POLICY IF EXISTS p_ordenes_gerente_update ON public.ordenes_reposicion;
CREATE POLICY p_ordenes_gerente_update ON public.ordenes_reposicion
    FOR UPDATE TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) = 'GERENTE_OPERACIONES')
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) = 'GERENTE_OPERACIONES');

DROP POLICY IF EXISTS p_lotes_ingesta_select ON public.lotes_ingesta;
CREATE POLICY p_lotes_ingesta_select ON public.lotes_ingesta
    FOR SELECT TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()));

DROP POLICY IF EXISTS p_lotes_ingesta_insert ON public.lotes_ingesta;
CREATE POLICY p_lotes_ingesta_insert ON public.lotes_ingesta
    FOR INSERT TO authenticated
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('GERENTE_OPERACIONES', 'ADMIN_TI'));

DROP POLICY IF EXISTS p_auditoria_empleados_select ON public.auditoria_empleados;
CREATE POLICY p_auditoria_empleados_select ON public.auditoria_empleados
    FOR SELECT TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()));

DROP POLICY IF EXISTS p_auditoria_empleados_insert ON public.auditoria_empleados;
CREATE POLICY p_auditoria_empleados_insert ON public.auditoria_empleados
    FOR INSERT TO authenticated
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()));

-- 3. Políticas RLS en ventas_historicas y sus 3 particiones hijas (cierra rls_enabled_no_policy)
DROP POLICY IF EXISTS p_ventas_select ON public.ventas_historicas;
CREATE POLICY p_ventas_select ON public.ventas_historicas
    FOR SELECT TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()));

DROP POLICY IF EXISTS p_ventas_insert ON public.ventas_historicas;
CREATE POLICY p_ventas_insert ON public.ventas_historicas
    FOR INSERT TO authenticated
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES', 'ENCARGADO_TIENDA'));

DROP POLICY IF EXISTS p_ventas_2025_select ON public.ventas_historicas_2025;
CREATE POLICY p_ventas_2025_select ON public.ventas_historicas_2025
    FOR SELECT TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()));

DROP POLICY IF EXISTS p_ventas_2025_insert ON public.ventas_historicas_2025;
CREATE POLICY p_ventas_2025_insert ON public.ventas_historicas_2025
    FOR INSERT TO authenticated
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES', 'ENCARGADO_TIENDA'));

DROP POLICY IF EXISTS p_ventas_2026_select ON public.ventas_historicas_2026;
CREATE POLICY p_ventas_2026_select ON public.ventas_historicas_2026
    FOR SELECT TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()));

DROP POLICY IF EXISTS p_ventas_2026_insert ON public.ventas_historicas_2026;
CREATE POLICY p_ventas_2026_insert ON public.ventas_historicas_2026
    FOR INSERT TO authenticated
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES', 'ENCARGADO_TIENDA'));

DROP POLICY IF EXISTS p_ventas_default_select ON public.ventas_historicas_default;
CREATE POLICY p_ventas_default_select ON public.ventas_historicas_default
    FOR SELECT TO authenticated
    USING (cadena_id = (SELECT public.current_cadena_id()));

DROP POLICY IF EXISTS p_ventas_default_insert ON public.ventas_historicas_default;
CREATE POLICY p_ventas_default_insert ON public.ventas_historicas_default
    FOR INSERT TO authenticated
    WITH CHECK (cadena_id = (SELECT public.current_cadena_id()) AND (SELECT public.current_user_role()) IN ('ADMIN_TI', 'GERENTE_OPERACIONES', 'ENCARGADO_TIENDA'));

-- 4. Índices de cobertura en todas las llaves foráneas (cierra 21 unindexed_foreign_keys)
CREATE INDEX IF NOT EXISTS idx_inventario_cadena_id ON public.inventario_tienda (cadena_id);
CREATE INDEX IF NOT EXISTS idx_inventario_sku_id ON public.inventario_tienda (sku_id);
CREATE INDEX IF NOT EXISTS idx_lotes_ingesta_cadena_id ON public.lotes_ingesta (cadena_id);
CREATE INDEX IF NOT EXISTS idx_lotes_ingesta_creado_por ON public.lotes_ingesta (creado_por);
CREATE INDEX IF NOT EXISTS idx_ordenes_cadena_id ON public.ordenes_reposicion (cadena_id);
CREATE INDEX IF NOT EXISTS idx_ordenes_sucursal_id ON public.ordenes_reposicion (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_ordenes_sku_id ON public.ordenes_reposicion (sku_id);
CREATE INDEX IF NOT EXISTS idx_ordenes_aprobado_por ON public.ordenes_reposicion (aprobado_por);
CREATE INDEX IF NOT EXISTS idx_proyecciones_cadena_id ON public.proyecciones_demanda (cadena_id);
CREATE INDEX IF NOT EXISTS idx_proyecciones_sucursal_id ON public.proyecciones_demanda (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_proyecciones_sku_id ON public.proyecciones_demanda (sku_id);
CREATE INDEX IF NOT EXISTS idx_usuarios_cadena_id ON public.usuarios (cadena_id);
CREATE INDEX IF NOT EXISTS idx_usuarios_sucursal_id ON public.usuarios (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_ventas_sucursal_id ON public.ventas_historicas (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_ventas_sku_id ON public.ventas_historicas (sku_id);

-- 5. Semilla idempotente del segundo inquilino (Sparta Deportes) y usuarios oficiales
INSERT INTO public.cadenas (id, nombre, rut, tier, moneda)
VALUES ('11111111-1111-1111-1111-111111111112', 'Sparta Deportes', '76.915.420-8', 'TIER_2', 'USD')
ON CONFLICT (rut) DO NOTHING;

INSERT INTO public.sucursales (id, cadena_id, codigo, nombre, direccion, comuna, lead_time_dias)
VALUES ('22222222-2222-2222-2222-222222222211', '11111111-1111-1111-1111-111111111112', 'SPA-01', 'Sparta Mall Alto Las Condes', 'Av. Kennedy 9001, Local 214', 'Las Condes', 3)
ON CONFLICT (cadena_id, codigo) DO NOTHING;

INSERT INTO public.usuarios (id, cadena_id, sucursal_id, email, nombre_completo, rol)
VALUES
    ('33333333-3333-3333-3333-333333333304', '11111111-1111-1111-1111-111111111111', NULL, 'gerente@marathonsports.cl', 'Gerencia de Operaciones', 'GERENTE_OPERACIONES'),
    ('33333333-3333-3333-3333-333333333305', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222201', 'tienda@marathonsports.cl', 'Encargado Tienda Costanera', 'ENCARGADO_TIENDA'),
    ('33333333-3333-3333-3333-333333333306', '11111111-1111-1111-1111-111111111111', NULL, 'admin@marathonsports.cl', 'Administrador TI / Datos', 'ADMIN_TI'),
    ('33333333-3333-3333-3333-333333333311', '11111111-1111-1111-1111-111111111112', NULL, 'gerente@sparta.cl', 'Gerencia Sparta', 'GERENTE_OPERACIONES')
ON CONFLICT (email) DO NOTHING;

INSERT INTO public.productos_sku (id, cadena_id, sku_codigo, nombre, disciplina, talla, precio_costo, precio_venta)
VALUES ('44444444-4444-4444-4444-444444444411', '11111111-1111-1111-1111-111111111112', 'SPA-RUN-01', 'New Balance FuelCell Rebel v4', 'RUNNING', 'Talla 43', 79000, 149990)
ON CONFLICT (cadena_id, sku_codigo) DO NOTHING;

INSERT INTO public.inventario_tienda (cadena_id, sucursal_id, sku_id, stock_actual, stock_minimo, stock_seguridad, stock_transito)
VALUES ('11111111-1111-1111-1111-111111111112', '22222222-2222-2222-2222-222222222211', '44444444-4444-4444-4444-444444444411', 4, 12, 5, 0)
ON CONFLICT (sucursal_id, sku_id) DO NOTHING;

INSERT INTO public.ordenes_reposicion (id, cadena_id, sucursal_id, sku_id, cantidad_sugerida, fecha_pedido_sugerida, estado)
VALUES ('55555555-5555-5555-5555-555555555511', '11111111-1111-1111-1111-111111111112', '22222222-2222-2222-2222-222222222211', '44444444-4444-4444-4444-444444444411', 20, '2026-12-01', 'PENDIENTE')
ON CONFLICT (id) DO NOTHING;

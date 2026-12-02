-- ==============================================================================
-- SPORTSTOCK AI — MIGRACIÓN 04: ENDURECIMIENTO RLS COMPLETO (LECTURA Y ESCRITURA),
-- AUDITORÍA DE EMPLEADOS Y RESOLUCIÓN ATÓMICA DE ÓRDENES
-- Remediación AUD-002, AUD-003, AUD-008 y AUD-R2-003
-- Idempotente: segura para aplicar sobre instancias Supabase Cloud ya activas
-- ==============================================================================

-- 1. Tabla persistente de auditoría operativa de empleados (elimina volatilidad en RAM)
CREATE TABLE IF NOT EXISTS auditoria_empleados (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    cadena_id UUID NOT NULL REFERENCES cadenas(id) ON DELETE CASCADE,
    codigo VARCHAR(40) NOT NULL,
    empleado VARCHAR(150) NOT NULL,
    rol VARCHAR(40) NOT NULL,
    tipo_gestion VARCHAR(120) NOT NULL,
    sucursal VARCHAR(150) NOT NULL DEFAULT 'Red SportStock',
    terminal VARCHAR(150) NOT NULL DEFAULT 'Panel Web Enterprise',
    detalle TEXT NOT NULL,
    estado VARCHAR(30) NOT NULL DEFAULT 'VERIFICADO'
        CHECK (estado IN ('VERIFICADO', 'EXITOSO', 'APROBADO', 'AUDITADO', 'RECHAZADO')),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auditoria_empleados_cadena_fecha
    ON auditoria_empleados (cadena_id, creado_en DESC);

ALTER TABLE auditoria_empleados ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_auditoria_empleados_select ON auditoria_empleados;
CREATE POLICY p_auditoria_empleados_select ON auditoria_empleados
    FOR SELECT TO authenticated
    USING (cadena_id = current_cadena_id());

DROP POLICY IF EXISTS p_auditoria_empleados_insert ON auditoria_empleados;
CREATE POLICY p_auditoria_empleados_insert ON auditoria_empleados
    FOR INSERT TO authenticated
    WITH CHECK (cadena_id = current_cadena_id());

-- 2. Reafirmar funciones JWT (prioriza app_metadata de Supabase Auth)
CREATE OR REPLACE FUNCTION current_cadena_id()
RETURNS UUID AS $$
DECLARE
    jwt_claims JSONB;
    raw_val TEXT;
BEGIN
    raw_val := NULLIF(current_setting('request.jwt.claims', true), '');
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
        NULLIF(current_setting('request.jwt.claim.cadena_id', true), '')::UUID,
        NULLIF(current_setting('app.current_cadena_id', true), '')::UUID
    );
EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION current_user_role()
RETURNS TEXT AS $$
DECLARE
    jwt_claims JSONB;
    raw_val TEXT;
BEGIN
    raw_val := NULLIF(current_setting('request.jwt.claims', true), '');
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
        NULLIF(current_setting('request.jwt.claim.rol', true), ''),
        NULLIF(current_setting('app.current_rol', true), '')
    );
EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION current_sucursal_id()
RETURNS UUID AS $$
DECLARE
    jwt_claims JSONB;
    raw_val TEXT;
BEGIN
    raw_val := NULLIF(current_setting('request.jwt.claims', true), '');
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
        NULLIF(current_setting('request.jwt.claim.sucursal_id', true), '')::UUID,
        NULLIF(current_setting('app.current_sucursal_id', true), '')::UUID
    );
EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE;

-- 3. Políticas completas SELECT / INSERT / UPDATE / ALL sin acceso anon ni IS NULL
DROP POLICY IF EXISTS p_cadenas_select ON cadenas;
CREATE POLICY p_cadenas_select ON cadenas
    FOR SELECT TO authenticated
    USING (id = current_cadena_id());

DROP POLICY IF EXISTS p_sucursales_select ON sucursales;
CREATE POLICY p_sucursales_select ON sucursales
    FOR SELECT TO authenticated
    USING (cadena_id = current_cadena_id());

DROP POLICY IF EXISTS p_sucursales_admin ON sucursales;
CREATE POLICY p_sucursales_admin ON sucursales
    FOR ALL TO authenticated
    USING (cadena_id = current_cadena_id() AND current_user_role() IN ('ADMIN_TI', 'GERENTE_OPERACIONES'))
    WITH CHECK (cadena_id = current_cadena_id() AND current_user_role() IN ('ADMIN_TI', 'GERENTE_OPERACIONES'));

DROP POLICY IF EXISTS p_usuarios_select ON usuarios;
CREATE POLICY p_usuarios_select ON usuarios
    FOR SELECT TO authenticated
    USING (cadena_id = current_cadena_id());

DROP POLICY IF EXISTS p_usuarios_admin ON usuarios;
CREATE POLICY p_usuarios_admin ON usuarios
    FOR ALL TO authenticated
    USING (cadena_id = current_cadena_id() AND current_user_role() = 'ADMIN_TI')
    WITH CHECK (cadena_id = current_cadena_id() AND current_user_role() = 'ADMIN_TI');

DROP POLICY IF EXISTS p_productos_sku_select ON productos_sku;
CREATE POLICY p_productos_sku_select ON productos_sku
    FOR SELECT TO authenticated
    USING (cadena_id = current_cadena_id());

DROP POLICY IF EXISTS p_productos_sku_admin ON productos_sku;
CREATE POLICY p_productos_sku_admin ON productos_sku
    FOR ALL TO authenticated
    USING (cadena_id = current_cadena_id() AND current_user_role() IN ('ADMIN_TI', 'GERENTE_OPERACIONES'))
    WITH CHECK (cadena_id = current_cadena_id() AND current_user_role() IN ('ADMIN_TI', 'GERENTE_OPERACIONES'));

DROP POLICY IF EXISTS p_inventario_select ON inventario_tienda;
CREATE POLICY p_inventario_select ON inventario_tienda
    FOR SELECT TO authenticated
    USING (cadena_id = current_cadena_id());

DROP POLICY IF EXISTS p_inventario_insert ON inventario_tienda;
CREATE POLICY p_inventario_insert ON inventario_tienda
    FOR INSERT TO authenticated
    WITH CHECK (cadena_id = current_cadena_id() AND current_user_role() IN ('ADMIN_TI', 'GERENTE_OPERACIONES'));

DROP POLICY IF EXISTS p_inventario_update_tienda ON inventario_tienda;
CREATE POLICY p_inventario_update_tienda ON inventario_tienda
    FOR UPDATE TO authenticated
    USING (
        cadena_id = current_cadena_id() AND (
            current_user_role() IN ('GERENTE_OPERACIONES', 'ADMIN_TI') OR
            (current_user_role() = 'ENCARGADO_TIENDA' AND (current_sucursal_id() IS NULL OR sucursal_id = current_sucursal_id()))
        )
    )
    WITH CHECK (cadena_id = current_cadena_id());

DROP POLICY IF EXISTS p_ventas_select ON ventas_historicas;
CREATE POLICY p_ventas_select ON ventas_historicas
    FOR SELECT TO authenticated
    USING (cadena_id = current_cadena_id());

DROP POLICY IF EXISTS p_ventas_insert ON ventas_historicas;
CREATE POLICY p_ventas_insert ON ventas_historicas
    FOR INSERT TO authenticated
    WITH CHECK (
        cadena_id = current_cadena_id() AND
        current_user_role() IN ('ADMIN_TI', 'GERENTE_OPERACIONES', 'ENCARGADO_TIENDA')
    );

DROP POLICY IF EXISTS p_proyecciones_select ON proyecciones_demanda;
CREATE POLICY p_proyecciones_select ON proyecciones_demanda
    FOR SELECT TO authenticated
    USING (cadena_id = current_cadena_id());

DROP POLICY IF EXISTS p_proyecciones_manage ON proyecciones_demanda;
CREATE POLICY p_proyecciones_manage ON proyecciones_demanda
    FOR ALL TO authenticated
    USING (cadena_id = current_cadena_id() AND current_user_role() IN ('GERENTE_OPERACIONES', 'ADMIN_TI'))
    WITH CHECK (cadena_id = current_cadena_id() AND current_user_role() IN ('GERENTE_OPERACIONES', 'ADMIN_TI'));

DROP POLICY IF EXISTS p_ordenes_select ON ordenes_reposicion;
CREATE POLICY p_ordenes_select ON ordenes_reposicion
    FOR SELECT TO authenticated
    USING (cadena_id = current_cadena_id());

DROP POLICY IF EXISTS p_ordenes_insert ON ordenes_reposicion;
CREATE POLICY p_ordenes_insert ON ordenes_reposicion
    FOR INSERT TO authenticated
    WITH CHECK (
        cadena_id = current_cadena_id() AND
        current_user_role() IN ('GERENTE_OPERACIONES', 'ENCARGADO_TIENDA')
    );

DROP POLICY IF EXISTS p_ordenes_gerente_update ON ordenes_reposicion;
CREATE POLICY p_ordenes_gerente_update ON ordenes_reposicion
    FOR UPDATE TO authenticated
    USING (cadena_id = current_cadena_id() AND current_user_role() = 'GERENTE_OPERACIONES')
    WITH CHECK (cadena_id = current_cadena_id() AND current_user_role() = 'GERENTE_OPERACIONES');

DROP POLICY IF EXISTS p_lotes_ingesta_select ON lotes_ingesta;
CREATE POLICY p_lotes_ingesta_select ON lotes_ingesta
    FOR SELECT TO authenticated
    USING (cadena_id = current_cadena_id());

DROP POLICY IF EXISTS p_lotes_ingesta_insert ON lotes_ingesta;
CREATE POLICY p_lotes_ingesta_insert ON lotes_ingesta
    FOR INSERT TO authenticated
    WITH CHECK (
        cadena_id = current_cadena_id() AND
        current_user_role() IN ('GERENTE_OPERACIONES', 'ADMIN_TI')
    );

-- 4. Trigger idempotente en ordenes_reposicion
CREATE OR REPLACE FUNCTION fn_audit_orden_resolucion()
RETURNS TRIGGER AS $$
BEGIN
    IF OLD.estado <> 'PENDIENTE' AND NEW.estado IN ('APROBADA', 'RECHAZADA') AND NEW.estado = OLD.estado THEN
        RAISE EXCEPTION 'La orden % ya fue resuelta previamente con estado %', OLD.id, OLD.estado
            USING ERRCODE = '23505';
    END IF;

    IF NEW.estado <> OLD.estado AND NEW.estado IN ('APROBADA', 'RECHAZADA') THEN
        NEW.resuelto_en = NOW();
        IF NEW.cantidad_aprobada IS NULL AND NEW.estado = 'APROBADA' THEN
            NEW.cantidad_aprobada = NEW.cantidad_sugerida;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_orden_resolucion ON ordenes_reposicion;
CREATE TRIGGER trg_audit_orden_resolucion
    BEFORE UPDATE ON ordenes_reposicion
    FOR EACH ROW
    EXECUTE FUNCTION fn_audit_orden_resolucion();

-- 5. Procedimiento atómico para resolver orden y actualizar stock_transito (idempotente)
CREATE OR REPLACE FUNCTION fn_resolver_orden_atomica(
    p_cadena_id UUID,
    p_orden_id UUID,
    p_estado VARCHAR,
    p_cantidad_aprobada INT DEFAULT NULL
)
RETURNS ordenes_reposicion AS $$
DECLARE
    v_orden ordenes_reposicion;
    v_qty INT;
BEGIN
    SELECT * INTO v_orden
    FROM ordenes_reposicion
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

    UPDATE ordenes_reposicion
    SET estado = p_estado,
        cantidad_aprobada = v_qty,
        resuelto_en = NOW()
    WHERE id = p_orden_id AND cadena_id = p_cadena_id
    RETURNING * INTO v_orden;

    IF p_estado = 'APROBADA' AND v_qty > 0 THEN
        UPDATE inventario_tienda
        SET stock_transito = stock_transito + v_qty,
            actualizado_en = NOW()
        WHERE cadena_id = p_cadena_id
          AND sucursal_id = v_orden.sucursal_id
          AND sku_id = v_orden.sku_id;
    END IF;

    RETURN v_orden;
END;
$$ LANGUAGE plpgsql;

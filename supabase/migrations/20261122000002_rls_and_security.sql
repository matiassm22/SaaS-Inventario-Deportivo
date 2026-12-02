-- ==============================================================================
-- SPORTSTOCK AI — MIGRACIÓN 02: SEGURIDAD Y POLÍTICAS ROW LEVEL SECURITY (RLS)
-- Cumplimiento de Ley N° 21.719 y Aislamiento Multi-Inquilino Estricto (Regla 1)
-- Compatible con Supabase Cloud (PostgREST JWT) y PostgreSQL 15+ estándar
-- ==============================================================================

-- 1. Habilitar RLS en todas las tablas del dominio
ALTER TABLE cadenas ENABLE ROW LEVEL SECURITY;
ALTER TABLE sucursales ENABLE ROW LEVEL SECURITY;
ALTER TABLE usuarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE productos_sku ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventario_tienda ENABLE ROW LEVEL SECURITY;
ALTER TABLE ventas_historicas ENABLE ROW LEVEL SECURITY;
ALTER TABLE proyecciones_demanda ENABLE ROW LEVEL SECURITY;
ALTER TABLE ordenes_reposicion ENABLE ROW LEVEL SECURITY;
ALTER TABLE lotes_ingesta ENABLE ROW LEVEL SECURITY;

-- 2. Funciones auxiliares de contexto JWT (sin retorno abierto ante NULL)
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

-- 3. Políticas para CADENAS (solo lectura del propio tenant autenticado)
DROP POLICY IF EXISTS p_cadenas_select ON cadenas;
CREATE POLICY p_cadenas_select ON cadenas
    FOR SELECT TO authenticated
    USING (id = current_cadena_id());

-- 4. Políticas para SUCURSALES
DROP POLICY IF EXISTS p_sucursales_select ON sucursales;
CREATE POLICY p_sucursales_select ON sucursales
    FOR SELECT TO authenticated
    USING (cadena_id = current_cadena_id());

DROP POLICY IF EXISTS p_sucursales_admin ON sucursales;
CREATE POLICY p_sucursales_admin ON sucursales
    FOR ALL TO authenticated
    USING (cadena_id = current_cadena_id() AND current_user_role() IN ('ADMIN_TI', 'GERENTE_OPERACIONES'))
    WITH CHECK (cadena_id = current_cadena_id() AND current_user_role() IN ('ADMIN_TI', 'GERENTE_OPERACIONES'));

-- 5. Políticas para USUARIOS
DROP POLICY IF EXISTS p_usuarios_select ON usuarios;
CREATE POLICY p_usuarios_select ON usuarios
    FOR SELECT TO authenticated
    USING (cadena_id = current_cadena_id());

DROP POLICY IF EXISTS p_usuarios_admin ON usuarios;
CREATE POLICY p_usuarios_admin ON usuarios
    FOR ALL TO authenticated
    USING (cadena_id = current_cadena_id() AND current_user_role() = 'ADMIN_TI')
    WITH CHECK (cadena_id = current_cadena_id() AND current_user_role() = 'ADMIN_TI');

-- 6. Políticas para PRODUCTOS_SKU (sin acceso anon ni IS NULL)
DROP POLICY IF EXISTS p_productos_sku_select ON productos_sku;
CREATE POLICY p_productos_sku_select ON productos_sku
    FOR SELECT TO authenticated
    USING (cadena_id = current_cadena_id());

DROP POLICY IF EXISTS p_productos_sku_admin ON productos_sku;
CREATE POLICY p_productos_sku_admin ON productos_sku
    FOR ALL TO authenticated
    USING (cadena_id = current_cadena_id() AND current_user_role() IN ('ADMIN_TI', 'GERENTE_OPERACIONES'))
    WITH CHECK (cadena_id = current_cadena_id() AND current_user_role() IN ('ADMIN_TI', 'GERENTE_OPERACIONES'));

-- 7. Políticas para INVENTARIO_TIENDA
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

-- 8. Políticas para VENTAS_HISTORICAS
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

-- 9. Políticas para PROYECCIONES_DEMANDA
DROP POLICY IF EXISTS p_proyecciones_select ON proyecciones_demanda;
CREATE POLICY p_proyecciones_select ON proyecciones_demanda
    FOR SELECT TO authenticated
    USING (cadena_id = current_cadena_id());

DROP POLICY IF EXISTS p_proyecciones_manage ON proyecciones_demanda;
CREATE POLICY p_proyecciones_manage ON proyecciones_demanda
    FOR ALL TO authenticated
    USING (cadena_id = current_cadena_id() AND current_user_role() IN ('GERENTE_OPERACIONES', 'ADMIN_TI'))
    WITH CHECK (cadena_id = current_cadena_id() AND current_user_role() IN ('GERENTE_OPERACIONES', 'ADMIN_TI'));

-- 10. Políticas para ÓRDENES_REPOSICIÓN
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

-- 11. Políticas para LOTES_INGESTA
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

-- 12. Trigger para auditoría automática de resolución de órdenes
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

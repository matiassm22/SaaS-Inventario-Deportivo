# Seguridad y Cumplimiento Normativo (SECURITY & COMPLIANCE)
## SportStockAI — Plataforma SaaS B2B

---

## 1. Cumplimiento Regulatorio: Ley N° 21.719 (Chile)

En conformidad con la legislación chilena sobre protección de datos personales (**Ley N° 21.719** que moderniza la **Ley N° 19.628**):

### 1.1. Principio de Minimización de Datos
- **SportStockAI solo almacena y procesa información operativa B2B** necesaria para optimizar disponibilidad y reposición de inventario.
- **No se almacenan datos personales de consumidores finales** (nombres, RUT, domicilios, teléfonos ni medios de pago).
- La tabla `ventas_historicas` registra exclusivamente: `cadena_id`, `sucursal_id`, `sku_id`, `fecha`, `unidades` y `monto_total`.

### 1.2. Roles de Tratamiento
- La cadena deportiva actúa como **Responsable del Tratamiento** y SportStockAI como **Encargado del Tratamiento**, manteniendo separación lógica y física por `cadena_id` sin cruce de información entre cadenas competidoras.

---

## 2. Matriz de Control de Acceso Basado en Roles (RBAC)

La autorización se aplica en `backend/src/routes/api.routes.ts` y `backend/src/controllers/api.controller.ts` sobre los 3 roles oficiales:

| Endpoint / Acción | `ADMIN_TI` | `GERENTE_OPERACIONES` | `ENCARGADO_TIENDA` | Sin JWT (Demo Público) |
| :--- | :---: | :---: | :---: | :---: |
| `GET` Dashboard, Inventario, Sucursales, Órdenes, Auditoría | Permitido (su cadena) | Permitido (su cadena) | Permitido (su cadena) | Solo lectura tenant demo |
| `POST /api/v1/ingesta/lote` (CSV / JSON) | Permitido | Permitido | Denegado (`403`) | Denegado (`401`) |
| `GET /api/v1/trabajos/:id/estado` | Permitido | Permitido | Denegado (`403`) | Denegado (`401`) |
| `POST /api/v1/predicciones/ejecutar` | Permitido | Permitido | Denegado (`403`) | Denegado (`401`) |
| `POST /api/v1/ordenes` (Crear orden manual) | Denegado (`403`) | Permitido | Permitido (su sucursal) | Denegado (`401`) |
| `PATCH /api/v1/ordenes/:id/estado` (Aprobar / Rechazar) | Denegado (`403`) | Permitido | Denegado (`403`) | Denegado (`401`) |
| `POST /api/v1/tienda/venta` (Descontar stock) | Permitido | Permitido | Permitido (solo su sucursal) | Denegado (`401`) |
| `PATCH /api/v1/tienda/inventario/:sku` (Conteo físico) | Denegado (`403`) | Permitido | Permitido (solo su sucursal) | Denegado (`401`) |
| `POST /api/v1/auditoria/empleados` (Registrar cierre) | Permitido | Permitido | Denegado (`403`) | Denegado (`401`) |

**Política estricta de tokens**:
- Cualquier solicitud que incluya cabecera `Authorization` con un token inválido, malformado o expirado recibe inmediatamente **`401 Unauthorized`** (nunca recurre al inquilino por defecto).
- Un usuario con rol `ENCARGADO_TIENDA` que intente modificar inventario o registrar ventas en una sucursal distinta a su `sucursal_id` asignada recibe **`403 Forbidden`**.

---

## 3. Arquitectura Multi-Inquilino y Row-Level Security (RLS)

El aislamiento opera en dos capas complementarias:
1. **Capa API (`backend`)**: el servidor utiliza la clave de servicio de Supabase (`SUPABASE_SERVICE_ROLE_KEY`) e inyecta obligatoriamente `cadena_id` tomado del JWT firmado en todas las consultas y llamadas a RPCs (`fn_registrar_venta_atomica`, `fn_ajustar_conteo_atomico`, `fn_resolver_orden_v2`).
2. **Capa PostgreSQL (Defensa en Profundidad)**:
   - El 100% de las 10 tablas base y las 5 particiones anuales de `ventas_historicas` tienen `ENABLE ROW LEVEL SECURITY`.
   - El rol `anon` tiene revocados todos los privilegios de tabla y ejecución de funciones (`0` privilegios).
   - Las políticas para `authenticated` utilizan `(SELECT public.current_cadena_id())` con patrón `initplan` y funciones con `SET search_path = ''`.
   - Las funciones transaccionales `fn_*` son ejecutables únicamente por `service_role`.

---

## 4. Controles de Seguridad de Aplicación y Transporte

1. **Autenticación y Contraseñas**:
   - Tokens JWT HS256 con claim numérico `exp` obligatorio (8 horas por defecto) y secreto `JWT_SECRET` de al menos 32 caracteres en producción (prohibidos secretos por defecto).
   - Contraseñas verificadas con `crypto.scrypt` + `crypto.timingSafeEqual` y comparación ficticia frente a correos inexistentes para mitigar enumeración por tiempo.
   - Limitador de tasa en `/api/v1/auth/login` con clave compuesta IP + correo y cabecera `Cache-Control: no-store`.
2. **Cabeceras HTTP y CSP**:
   - **Backend API**: `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Strict-Transport-Security` y `Cache-Control: no-store` en rutas `/api/v1/*`.
   - **Frontend (Render, Vercel y Nginx)**: CSP estricta unificada con fuentes autohospedadas (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self' https://sportstock-backend.onrender.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`).
3. **Resiliencia ante Inyección y Abuso**:
   - Validación estricta Zod v4 en todos los payloads y query params, límite de 1 MB JSON por defecto (10 MB en `/ingesta/lote`), límite de 25 MB / 1 archivo `.csv` / 5.000 filas en Multer 2.
   - Neutralización OWASP CSV Injection en exportaciones del frontend (`=`, `+`, `-`, `@`, `\uFF1D`).
   - CORS restringido a orígenes explícitos (`ALLOWED_ORIGINS`), rechazando comodines `*` en producción.

---

## 5. Gestión de Secretos y Variables de Entorno

- Ningún archivo `.env` ni clave de servicio se versiona en Git (`.gitignore` bloquea `.env` y `.env.*`, permitiendo únicamente `.env.example`).
- Variables críticas de producción (`backend/.env.example`):
  - `JWT_SECRET` (mínimo 32 caracteres aleatorios).
  - `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` (formato `sb_secret_*` o JWT `service_role`; claves `sb_publishable_*` o `anon` son rechazadas al iniciar).
  - `ALLOWED_ORIGINS` (orígenes autorizados del frontend).
  - `DEFAULT_CADENA_ID` (inquilino demo de solo lectura cuando no se envía `Authorization`).
- En producción se desactiva el respaldo `DEMO_PASSWORD` por entorno; las cuentas de demostración académica están claramente documentadas como entorno educativo y deben rotarse o deshabilitarse en despliegues comerciales.

---

## 6. Auditoría y Trazabilidad

- Toda resolución de orden (`APROBADA` / `RECHAZADA`) persiste `aprobado_por`, `resuelto_en`, `cantidad_aprobada` y `motivo_rechazo`, además de generar una entrada en `auditoria_empleados`.
- Toda ingesta de lote queda registrada en `lotes_ingesta` con conteo exacto de filas procesadas y rechazadas, más evento correlacionado en `auditoria_empleados`.
- Los errores internos 500 devuelven un mensaje genérico RFC 7807 con `correlation_id` para inspección en logs del servidor sin exponer detalles de implementación.

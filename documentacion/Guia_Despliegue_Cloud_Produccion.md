# Guía de Despliegue en la Nube y Operación en Producción
## SportStockAI — Plataforma SaaS B2B de Optimización de Inventario

Esta guía describe el procedimiento para desplegar y operar la plataforma completa en infraestructura cloud (Supabase Cloud, Render y Vercel) y en entornos locales con Docker Compose.

---

## Entornos Activos de Referencia

- **Backend API (Render)**: `https://sportstock-backend.onrender.com`
- **Dashboard Web Principal (Render)**: `https://sportstock-frontend.onrender.com`
- **Dashboard Web Espejo (Vercel)**: `https://sportstock-ai-drab.vercel.app`
- **Base de Datos (Supabase Cloud)**: Proyecto `sportstock-db`, región `South America (sa-east-1)`, PostgreSQL 17.

---

## 1. Configuración de Base de Datos (Supabase Cloud)

### Paso 1: Crear el Proyecto
1. Iniciar sesión en [Supabase](https://supabase.com) y crear un proyecto:
   - **Nombre del Proyecto**: `sportstock-db`
   - **Región**: `South America (sa-east-1)` (menor latencia hacia Chile).

### Paso 2: Ejecutar las 6 Migraciones en Orden
En el **SQL Editor** de Supabase (o mediante Supabase CLI / MCP), ejecutar secuencialmente los archivos en `supabase/migrations/`:

1. `20261122000001_create_schema.sql`: crea las tablas 3FN (`cadenas`, `sucursales`, `usuarios`, `productos_sku`, `inventario_tienda`, `ventas_historicas` particionada con índice BRIN, `proyecciones_demanda`, `ordenes_reposicion`, `lotes_ingesta`).
2. `20261122000002_rls_and_security.sql`: habilita RLS base, funciones de claims JWT y trigger de auditoría de órdenes.
3. `20261122000003_seed_data.sql`: carga las cadenas piloto (*Marathon Sports Chile* y *Sparta Deportes*) y sucursales iniciales.
4. `20261202000004_harden_rls_and_employee_audit.sql`: crea `auditoria_empleados`, endurece políticas RLS y agrega `fn_resolver_orden_atomica`.
5. `20261202220059_harden_functions_partitions_indexes.sql`: fija `search_path = ''`, aplica `initplan`, agrega índices en llaves foráneas y políticas en particiones de ventas.
6. `20261203000430_fuente_unica_y_endurecimiento.sql`: consolida el catálogo completo 1:1 (30 SKUs Marathon + 6 SKUs Sparta, 288 ventas históricas semanales, moneda `CLP`), agrega particiones `2027` y `2028`, revoca completamente `anon`, y crea las RPCs atómicas `fn_registrar_venta_atomica`, `fn_ajustar_conteo_atomico` y `fn_resolver_orden_v2` restringidas a `service_role`.

### Paso 3: Obtener Credenciales de Conexión
En **Project Settings > API Keys**:
- **Project URL**: `https://<tu-proyecto>.supabase.co`
- **Secret key (`sb_secret_...`)** o clave `service_role` heredada: obligatoria para `SUPABASE_SERVICE_ROLE_KEY`.
- *Importante*: Nunca configurar la clave pública (`sb_publishable_...` o `anon`) en `SUPABASE_SERVICE_ROLE_KEY`. El backend detecta claves públicas al arrancar, emite una advertencia y opera en modo `MEMORIA_DEMO` hasta recibir la clave de servicio válida.

---

## 2. Despliegue del Backend API REST (Node.js 22 + Express 4)

### Opción A: Despliegue en Render (`render.yaml`)
1. Conectar el repositorio GitHub `SaaS-Inventario-Deportivo` mediante **New > Blueprint** en [Render](https://render.com).
2. Render aplica `render.yaml` (`NODE_VERSION=22`, `npm ci`, `npm run build`, `npm start`) para `sportstock-backend` y `sportstock-frontend`.
3. Configurar en el servicio `sportstock-backend` las variables secretas:
   - `JWT_SECRET`: secreto aleatorio de al menos 32 caracteres (Render lo autogenera si no existe).
   - `SUPABASE_URL`: URL del proyecto Supabase.
   - `SUPABASE_SERVICE_ROLE_KEY`: clave secreta `sb_secret_...` (o JWT `service_role`).
   - `ALLOWED_ORIGINS`: `https://sportstock-frontend.onrender.com,https://sportstock-ai-drab.vercel.app`
   - `DEFAULT_CADENA_ID`: `11111111-1111-1111-1111-111111111111`
4. Verificar `https://sportstock-backend.onrender.com/health`: debe responder HTTP `200` con `"status": "ONLINE"` y `"persistencia": "SUPABASE_POSTGRESQL"` (cuando la clave secreta está configurada).

### Opción B: Despliegue Local con Docker Compose
```bash
git clone https://github.com/matiassm22/SaaS-Inventario-Deportivo.git
cd SaaS-Inventario-Deportivo
# Definir POSTGRES_PASSWORD y JWT_SECRET (>= 32 caracteres) en .env o entorno
docker compose up -d
```
PostgreSQL 16 ejecuta automáticamente `supabase/local/00_supabase_roles.sql` y las migraciones `01..06`, exponiendo la base en `127.0.0.1:5432`, la API en `127.0.0.1:3000` y el panel web Nginx en `127.0.0.1:8080`.

---

## 3. Despliegue del Dashboard Web (React 19 + Vite 8)

### Opción A: Render Static Site (`render.yaml`)
`render.yaml` compila `frontend/` con Node 22 (`npm ci && npm run build`), publica `dist/`, reescribe rutas SPA hacia `/index.html` y adjunta cabeceras de seguridad (CSP estricta con fuentes autohospedadas, HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` y `Permissions-Policy`).

### Opción B: Espejo en Vercel (`frontend/vercel.json`)
1. Importar el repositorio en [Vercel](https://vercel.com) con **Root Directory**: `frontend` y **Framework Preset**: `Vite`.
2. Configurar la variable `VITE_API_URL=https://sportstock-backend.onrender.com/api/v1`.
3. `frontend/vercel.json` aplica las mismas cabeceras CSP/HSTS, caché inmutable para `/assets/*` y reescritura SPA.

---

## 4. Compilación de la Aplicación Móvil (Flutter)

La configuración de URL se inyecta en tiempo de compilación en [mobile/lib/features/inventory/data/inventory_api_service.dart](../mobile/lib/features/inventory/data/inventory_api_service.dart) mediante `--dart-define=API_URL=...` (por defecto apunta a `https://sportstock-backend.onrender.com/api/v1`).

```bash
cd mobile
flutter pub get
flutter analyze --no-fatal-infos
flutter test
flutter create --platforms=android,ios --org cl.sportstock .
flutter build apk --release --dart-define=API_URL=https://sportstock-backend.onrender.com/api/v1
```

Recordar agregar `<uses-permission android:name="android.permission.CAMERA" />` en `android/app/src/main/AndroidManifest.xml` y `NSCameraUsageDescription` en `ios/Runner/Info.plist` (ver [mobile/README.md](../mobile/README.md)).

---

## 5. Protocolo de Verificación Post-Despliegue (Smoke Test)

1. **Health Check**:
   ```bash
   curl -i https://sportstock-backend.onrender.com/health
   ```
   Confirmar HTTP `200`, `"status": "ONLINE"` y el campo `"persistencia"`.
2. **Rechazo de Token Inválido**:
   ```bash
   curl -i -H "Authorization: Bearer token.invalido.test" https://sportstock-backend.onrender.com/api/v1/inventario
   ```
   Confirmar HTTP `401 Unauthorized`.
3. **Autenticación y Aislamiento Multi-Inquilino**:
   - Iniciar sesión en el panel web con `gerente@marathonsports.cl` (`Password123!`) y verificar catálogo Marathon Sports (30 SKUs, 3 sucursales).
   - Cambiar a `gerente@sparta.cl` (`Password123!`) y verificar aislamiento estricto de Sparta Deportes (6 SKUs, 2 sucursales).
4. **Ingesta CSV y Auditoría**:
   - En **Integraciones y POS**, cargar `dataset_ingesta_ejemplo.csv` y comprobar respuesta `202 Accepted` y registro en la tabla de auditoría de lotes.
5. **Cabeceras de Seguridad Web**:
   - Verificar en Render (`sportstock-frontend.onrender.com`) y Vercel (`sportstock-ai-drab.vercel.app`) la presencia de `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY` y `X-Content-Type-Options: nosniff`.

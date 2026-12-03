# Arquitectura del Sistema (ARCHITECTURE)
## SportStockAI — Plataforma SaaS B2B de Optimización de Inventario y Analítica Predictiva

---

## 1. Visión General de la Arquitectura Implementada (v1.0)

SportStockAI implementa un **Monolito Modular en TypeScript** con procesamiento asíncrono por lotes para ingestas masivas y aislamiento multi-inquilino en la capa API respaldado por **Row-Level Security (RLS)** y procedimientos atómicos en **Supabase PostgreSQL**. Esta arquitectura privilegia la simplicidad operativa y despliegue continuo de bajo costo para un equipo técnico acotado, manteniendo abierta una evolución de Fase 2 hacia workers Python/Redis cuando el volumen regional supere las 150 sucursales.

```mermaid
flowchart TD
    subgraph ClientTier["Capa de Presentación Multiplataforma"]
        WebDesk["Panel Web Gerencial\n(React 19 + Vite 8 + TypeScript + Tailwind CSS 4)"]
        MobileApp["App Móvil Tienda\n(Flutter 3.x + mobile_scanner)"]
        ERPSystem["Sistemas ERP / POS Externos\n(API REST JSON y Planillas CSV)"]
    end

    subgraph APITier["Capa de Negocio y API REST (Node.js 22 + Express 4 + TS)"]
        Router["Express Router (/api/v1/...)"]
        AuthMiddleware["Middleware Auth, RBAC y Rate Limiter\n(JWT HS256 + Tenant cadena_id)"]
        IngestService["Servicio de Ingesta Dual\n(Multer 2 + Parser RFC 4180 + Zod 4)"]
        ForecastService["Motor Predictivo Estacional\n(Suavizamiento Exponencial 2-8 sem)"]
        QueueService["Cola Asíncrona en Memoria\n(Lotes > 50 filas -> 202 + lotes_ingesta)"]
        DbService["Servicio Único de Persistencia\n(SUPABASE_POSTGRESQL o MEMORIA_DEMO)"]
    end

    subgraph DataTier["Capa de Persistencia (Supabase Cloud PostgreSQL 17)"]
        Postgres[(PostgreSQL 3FN\n10 Tablas + 5 Particiones Anuales\nRLS Activo en 100% de Relaciones)]
        RPCs["RPCs Atómicas PL/pgSQL\n(fn_registrar_venta_atomica\nfn_ajustar_conteo_atomico\nfn_resolver_orden_v2)"]
    end

    WebDesk -->|HTTPS REST + Bearer JWT| Router
    MobileApp -->|HTTPS REST + Bearer JWT| Router
    ERPSystem -->|POST /api/v1/ingesta/lote| Router

    Router --> AuthMiddleware
    AuthMiddleware --> IngestService
    AuthMiddleware --> ForecastService
    AuthMiddleware --> DbService

    IngestService -->|<= 50 filas| DbService
    IngestService -->|> 50 filas| QueueService
    QueueService --> DbService

    DbService -->|service_role + filtro cadena_id| Postgres
    DbService -->|Mutaciones transaccionales| RPCs
    RPCs --> Postgres
```

---

## 2. Definición de Capas y Responsabilidades

### 2.1. Capa de Presentación
- **Panel Web Ejecutivo (`frontend/`)**:
  - Tecnologías: React 19, Vite 8, TypeScript estricto, Tailwind CSS 4, fuentes autohospedadas (`@fontsource/inter` y `@fontsource/jetbrains-mono`), Vitest 5 y ESLint 9.
  - Despliegue: Render Static Site (`https://sportstock-frontend.onrender.com`) y espejo en Vercel (`https://sportstock-ai-drab.vercel.app`), ambos con cabeceras CSP estrictas sin dominios de fuentes externos, HSTS, `X-Frame-Options: DENY` y división de chunks con `React.lazy`.
  - Gestión de sesión: JWT almacenado en `sessionStorage` validando claim `exp`; sincronización cancelable con `AbortController` y protección contra carreras entre inquilinos.
- **Aplicación Móvil de Tienda (`mobile/`)**:
  - Tecnologías: Flutter 3.x (Dart con `strict-casts` y `strict-raw-types`), `http` con cliente inyectable para pruebas y `mobile_scanner` con manejo explícito de permisos de cámara.
  - Funcionalidades: Autenticación JWT con `GET /api/v1/auth/me`, semáforo de stock por sucursal, escaneo de códigos de barra, confirmación de conteo físico y descuento de ventas enviando `sucursal_id`.

### 2.2. Capa de Negocio y API Gateway (`backend/`)
- Tecnologías: Node.js 22 LTS, Express 4, TypeScript estricto, Zod 4, Multer 2.
- Responsabilidades:
  - Enrutamiento versionado bajo `/api/v1/` y diagnóstico en `/health` (expone modo de persistencia `SUPABASE_POSTGRESQL` o `MEMORIA_DEMO` sin filtrar detalles internos).
  - Autenticación mediante JWT HS256 (`exp` obligatorio), contraseñas verificadas con `crypto.scrypt` + `timingSafeEqual` y limitación de tasa compuesta por IP y correo.
  - En lecturas públicas sin cabecera `Authorization`, expone la vista demo del inquilino por defecto (`DEFAULT_CADENA_ID`). Si se envía un token `Bearer` inválido o expirado, responde obligatoriamente `401 Unauthorized` sin caer a ningún tenant por defecto.
  - Aislamiento por sucursal para `ENCARGADO_TIENDA`: bloquea con `403 Forbidden` mutaciones sobre sucursales distintas a la asignada en el JWT.
  - Cola asíncrona en memoria (`queue.service.ts`): ingestas superiores a 50 filas responden `202 Accepted` con `job_id`, registran el estado inicial y final en `lotes_ingesta` y permiten consulta en `GET /api/v1/trabajos/:id/estado`.

### 2.3. Motor Predictivo (`forecasting.service.ts`)
- Implementa suavizamiento exponencial simple ($\alpha = 0,35$) con factores estacionales por disciplina (`RUNNING`, `FUTBOL`, `FITNESS`, `TRAIL`, `OUTDOOR`, `OTRO`), banda de confianza y cálculo de stock de seguridad y cantidad sugerida.
- Alimentado por series semanales reales consultadas desde `ventas_historicas` (8 semanas por SKU/sucursal en Supabase).
- Verifica cumplimiento de **RNF-02**: procesa 500 SKUs en menos de 3,0 segundos (verificado en suite automatizada `security-qa.test.ts`).

### 2.4. Capa de Persistencia y Fuente Única de Verdad (`db.service.ts` + `supabase/`)
- Motor: PostgreSQL 17 en Supabase Cloud (`sa-east-1`), con compatibilidad validada en CI sobre `postgres:16-alpine` mediante `supabase/local/00_supabase_roles.sql`.
- **Decisión única de persistencia al inicio**:
  - `SUPABASE_POSTGRESQL`: se activa únicamente si `SUPABASE_URL` está definida y `SUPABASE_SERVICE_ROLE_KEY` es una clave de servicio válida (`sb_secret_*` o JWT con `role = "service_role"`). Ante cualquier fallo de red o SQL, el servicio retorna un error HTTP controlado (`4xx`/`502`) sin degradar silenciosamente a memoria.
  - `MEMORIA_DEMO`: se activa de forma explícita cuando no existen credenciales de servicio válidas (desarrollo local o entorno demo sin BD).
- **Escrituras atómicas**: las ventas en tienda (`fn_registrar_venta_atomica`), los ajustes de conteo (`fn_ajustar_conteo_atomico`) y la resolución de órdenes (`fn_resolver_orden_v2`) se ejecutan dentro de transacciones PL/pgSQL con bloqueo pesimista `FOR UPDATE`.
- **Defensa en profundidad (RLS)**: el 100% de las 10 tablas base y las 5 particiones anuales de `ventas_historicas` (`2025`, `2026`, `2027`, `2028`, `default`) tienen RLS activo, `anon` sin privilegios de lectura/escritura y funciones `fn_*` restringidas exclusivamente a `service_role`.

---

## 3. Modelo de Datos Relacional (3FN)

Tablas implementadas en `supabase/migrations/20261122000001_create_schema.sql` a `20261202000006_fuente_unica_y_endurecimiento.sql`:

| Tabla | Clave Primaria / Única | Propósito |
| :--- | :--- | :--- |
| `cadenas` | `id (UUID PK)`, `rut UNIQUE` | Inquilinos B2B (`Marathon Sports Chile`, `Sparta Deportes`), moneda `CLP` |
| `sucursales` | `id (UUID PK)`, `UNIQUE(cadena_id, codigo)` | Puntos de venta y `lead_time_dias` por sucursal |
| `usuarios` | `id (UUID PK)`, `email UNIQUE` | Perfiles RBAC (`ADMIN_TI`, `GERENTE_OPERACIONES`, `ENCARGADO_TIENDA`) |
| `productos_sku` | `id (UUID PK)`, `UNIQUE(cadena_id, sku_codigo)` | Catálogo maestro con disciplina, talla, `precio_costo` y `precio_venta` (`NUMERIC(12,2)`) |
| `inventario_tienda` | `id (UUID PK)`, `UNIQUE(sucursal_id, sku_id)` | Existencias (`stock_actual`, `stock_minimo`, `stock_seguridad`, `stock_transito`), `conteo_confirmado` y auditoría de conteo |
| `ventas_historicas` | `PRIMARY KEY(id, fecha)` | Tabla particionada por rango anual (`2025..2028` + `default`) con índice BRIN en `fecha`, sin PII |
| `proyecciones_demanda` | `id (UUID PK)` | Series proyectadas por horizonte semanal (1–8) y bandas de confianza |
| `ordenes_reposicion` | `id (UUID PK)` | Ciclo de vida (`PENDIENTE`, `APROBADA`, `RECHAZADA`, `EN_TRANSITO`, `RECIBIDA`), `aprobado_por`, `resuelto_en`, `motivo_rechazo` |
| `lotes_ingesta` | `id (UUID PK)`, `lote_codigo UNIQUE` | Trazabilidad de cargas CSV/JSON (`PENDIENTE`, `PROCESANDO`, `VALIDADO`, `VALIDADO_CON_ALERTAS`, `FALLIDO`) |
| `auditoria_empleados` | `id (UUID PK)` | Bitácora operativa de conteos, ventas, predicciones, ingestas y resoluciones de órdenes |

---

## 4. Contratos de Comunicación API REST (`/api/v1`)

| Método | Endpoint | Autenticación / Roles | Descripción |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Público | Estado del servicio, `persistencia` (`SUPABASE_POSTGRESQL` / `MEMORIA_DEMO`) y marca temporal |
| `POST` | `/api/v1/auth/login` | Público (rate limit IP+email) | Emite JWT HS256 con `Cache-Control: no-store` |
| `GET` | `/api/v1/auth/me` | JWT obligatorio | Retorna perfil, rol, `cadena_id` y `sucursal_id` del usuario autenticado |
| `GET` | `/api/v1/sucursales` | Público demo o JWT válido | Lista sucursales del inquilino activo |
| `GET` | `/api/v1/dashboard/resumen` | Público demo o JWT válido | KPIs calculados dinámicamente, curva predictiva, semáforo, insight y `persistencia` |
| `GET` | `/api/v1/inventario` | Público demo o JWT válido | Catálogo e inventario por sucursal (`?sucursal_id=...`) |
| `GET` | `/api/v1/tienda/inventario` | Público demo o JWT válido | Vista móvil de semáforo de tienda con `sucursalCodigo` y `sucursalNombre` |
| `POST` | `/api/v1/tienda/venta` | `GERENTE_OPERACIONES`, `ENCARGADO_TIENDA`, `ADMIN_TI` | Descuento atómico de venta (`fn_registrar_venta_atomica`) con validación de sucursal |
| `PATCH` | `/api/v1/tienda/inventario/:sku` | `GERENTE_OPERACIONES`, `ENCARGADO_TIENDA` | Ajuste físico atómico (`fn_ajustar_conteo_atomico`) y registro en auditoría |
| `GET` | `/api/v1/ordenes` | Público demo o JWT válido | Lista órdenes filtrables por `?estado=...` y `?sucursal_id=...` |
| `POST` | `/api/v1/ordenes` | `GERENTE_OPERACIONES`, `ENCARGADO_TIENDA` | Crea nueva orden de reposición (`PENDIENTE`) |
| `PATCH` | `/api/v1/ordenes/:id/estado` | `GERENTE_OPERACIONES` | Resuelve orden atómicamente (`fn_resolver_orden_v2`) e incrementa `stock_transito` si se aprueba |
| `POST` | `/api/v1/predicciones/ejecutar` | `GERENTE_OPERACIONES`, `ADMIN_TI` | Ejecuta motor predictivo sobre el catálogo y genera órdenes sugeridas faltantes |
| `POST` | `/api/v1/ingesta/lote` | `GERENTE_OPERACIONES`, `ADMIN_TI` | Ingesta CSV (multipart hasta 25 MB) o JSON (hasta 10 MB) con validación fila a fila vía Zod |
| `GET` | `/api/v1/trabajos/:id/estado` | `GERENTE_OPERACIONES`, `ADMIN_TI` | Consulta estado de trabajos de ingesta asíncronos filtrados por inquilino |
| `GET` | `/api/v1/integraciones/auditoria` | Público demo o JWT válido | Historial de lotes de ingesta del inquilino |
| `GET` | `/api/v1/auditoria/empleados` | Público demo o JWT válido | Bitácora operativa de gestiones del inquilino |
| `POST` | `/api/v1/auditoria/empleados` | `GERENTE_OPERACIONES`, `ADMIN_TI` | Registra cierre de auditoría tomando la identidad exclusivamente del JWT firmado |

---

## 5. Evolución de Escalamiento (Fase 2)

Cuando la adopción comercial supere las 150 sucursales concurrentes o requiera modelos ML exógenos complejos, la arquitectura contempla sin romper `/api/v1/`:
1. Extraer el motor predictivo a un worker Python (`FastAPI`, `pandas`, `statsmodels`, `lightgbm`).
2. Reemplazar `queue.service.ts` en memoria por Redis + BullMQ o `pg-boss` sobre PostgreSQL.
3. Incorporar Supabase Realtime (WebSockets sobre WAL) para notificaciones push en sala de ventas.

# SportStockAI — Plataforma SaaS B2B de Optimización de Inventario

[![Architecture](https://img.shields.io/badge/Architecture-Modular%20Monolith-blue)](./ARCHITECTURE.md)
[![Compliance](https://img.shields.io/badge/Compliance-Ley%2021.719%20Chile-green)](./SECURITY_AND_COMPLIANCE.md)
[![Rules](https://img.shields.io/badge/Rules-Project%20Invariants-orange)](./PROJECT_RULES.md)

SportStockAI es una solución SaaS B2B especializada en analítica predictiva de demanda y reposición automatizada para cadenas de retail deportivo en Chile y América Latina. Su motor algorítmico anticipa la demanda estacional con un horizonte de 2 a 8 semanas, mitigando quiebres de stock en temporadas punta y calculando puntos de reorden óptimos por sucursal.

---

## Entornos Desplegados (Producción)

| Componente | Plataforma | URL / Identificador |
| :--- | :--- | :--- |
| **Backend API REST** | Render Web Service | `https://sportstock-backend.onrender.com` (`/health`, `/api/v1`) |
| **Dashboard Web (Principal)** | Render Static Site | `https://sportstock-frontend.onrender.com` |
| **Dashboard Web (Espejo)** | Vercel | `https://sportstock-ai-drab.vercel.app` |
| **Base de Datos Cloud** | Supabase Cloud (`sa-east-1`) | Proyecto `sportstock-db` (PostgreSQL 17, 3FN + RLS) |

---

## Índice de Documentación Técnica

1. **[PROJECT_RULES.md](./PROJECT_RULES.md)**: Reglas de oro e invariantes del proyecto. Define las 8 restricciones fundamentales de desarrollo (aislamiento multi-inquilino obligatorio, desacoplamiento del cómputo pesado, latencia inferior a 3,0 s para 500 SKUs, validación estricta en ingesta, cumplimiento de la Ley N° 21.719, precisión monetaria, versionado API y commits en español).
2. **[ARCHITECTURE.md](./ARCHITECTURE.md)**: Especificación arquitectónica real implementada, capas del sistema, esquema relacional 3FN con Row-Level Security (RLS), procedimientos atómicos SQL y contratos REST `/api/v1/`.
3. **[CODING_STANDARDS.md](./CODING_STANDARDS.md)**: Convenciones de código y calidad para TypeScript estricto (Zod v4, ESLint 9, Vitest), Dart/Flutter (`analysis_options.yaml` estricto), migraciones SQL y formato RFC 7807 para errores HTTP.
4. **[SECURITY_AND_COMPLIANCE.md](./SECURITY_AND_COMPLIANCE.md)**: Políticas de seguridad, privacidad y normativa chilena (Ley N° 21.719), matriz RBAC efectiva, arquitectura multi-inquilino con RLS, cabeceras CSP/HSTS y gestión de secretos.
5. **[CONTRIBUTING.md](./CONTRIBUTING.md)**: Metodología de trabajo, roles del equipo, flujo de ramas sobre `main`, Conventional Commits en español, pipeline CI y Definition of Done (DoD).
6. **[documentacion/](./documentacion/)**: Guía de despliegue cloud, memoria técnica de cierre y propuesta arquitectónica inicial (FEP y TIS).

---

## Stack Tecnológico Oficial (Implementado v1.0)

| Componente | Tecnología | Rol Operativo |
| :--- | :--- | :--- |
| **Panel Web Ejecutivo** | React 19, Vite 8, TypeScript, Tailwind CSS 4, `@fontsource` | Dashboards gerenciales, KPIs, simulación estacional y aprobación de órdenes |
| **App Móvil de Tienda** | Flutter 3.x (Dart), `http`, `mobile_scanner` | Semáforo de stock en tiempo real, conteo físico y lectura de códigos de barra |
| **API Gateway y Negocio** | Node.js 22 LTS, Express 4, TypeScript estricto, Zod 4, Multer 2 | API RESTful `/api/v1/`, autenticación JWT HS256, RBAC y cola asíncrona por lote |
| **Motor Predictivo** | Suavizamiento exponencial con estacionalidad por disciplina | Proyección a 2–8 semanas, stock de seguridad y cálculo de reorden (< 3,0 s / 500 SKUs) |
| **Persistencia Cloud** | Supabase Cloud (PostgreSQL 17) | Esquema 3FN (10 tablas + 5 particiones anuales), RLS y RPCs atómicas |
| **Infraestructura y CI** | Docker Compose (PostgreSQL 16), Render Blueprint, Vercel, GitHub Actions | Contenedores locales, despliegue continuo y validación automatizada en 5 jobs |

---

## Cuentas de Demostración Académica

El entorno público habilita credenciales de demostración académica para evaluar el aislamiento multi-inquilino y los permisos RBAC (contraseña común: `Password123!`):

| Correo | Rol RBAC | Cadena (Tenant) | Alcance Operativo |
| :--- | :--- | :--- | :--- |
| `gerente@marathonsports.cl` | `GERENTE_OPERACIONES` | Marathon Sports Chile | Red completa, predicciones, órdenes, tienda, CSV y auditoría |
| `tienda@marathonsports.cl` | `ENCARGADO_TIENDA` | Marathon Sports Chile | Operaciones de venta, conteo y reposición en sucursal `SUC-01` |
| `admin@marathonsports.cl` | `ADMIN_TI` | Marathon Sports Chile | Ingesta CSV/JSON, consulta de trabajos y auditoría del sistema |
| `gerente@sparta.cl` | `GERENTE_OPERACIONES` | Sparta Deportes | Aislamiento completo de catálogo, órdenes y auditoría del segundo tenant |

---

## Guía de Puesta en Marcha

### Prerrequisitos
- Node.js v22 LTS o superior.
- Git.
- Docker Desktop (opcional, para PostgreSQL 16 local).
- Flutter SDK estable (opcional, para ejecutar o compilar `mobile/`).

### Configuración de la Base de Datos

#### Opción A: Supabase Cloud (Recomendada)
1. Crear un proyecto en [Supabase](https://supabase.com).
2. En el **SQL Editor**, ejecutar en orden las 6 migraciones de `supabase/migrations/`:
   - `20261122000001_create_schema.sql` (Esquema 3FN y particiones de `ventas_historicas`).
   - `20261122000002_rls_and_security.sql` (RLS inicial y trigger de auditoría).
   - `20261122000003_seed_data.sql` (Semilla base multi-inquilino).
   - `20261202000004_harden_rls_and_employee_audit.sql` (Tabla `auditoria_empleados` y resolución atómica).
   - `20261202220059_harden_functions_partitions_indexes.sql` (Índices de llaves foráneas, `search_path` seguro e `initplan`).
   - `20261203000430_fuente_unica_y_endurecimiento.sql` (Catálogo 1:1 completo de 36 SKUs, 288 ventas históricas, particiones 2027/2028, RPCs atómicas `fn_registrar_venta_atomica`, `fn_ajustar_conteo_atomico`, `fn_resolver_orden_v2` y revocación total de `anon`).
3. Configurar en `backend/.env` (usando `backend/.env.example` como base) las variables `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (clave secreta `sb_secret_*` o `service_role`) y `JWT_SECRET`.

#### Opción B: Contenedor Local (Docker Compose)
1. Definir `POSTGRES_PASSWORD` y `JWT_SECRET` en el entorno (o archivo `.env` en la raíz).
2. Ejecutar en la raíz:
```bash
docker compose up -d
```
El contenedor `postgres:16-alpine` aplica automáticamente `supabase/local/00_supabase_roles.sql` seguido de las migraciones `01..06` en el primer arranque.

### Ejecución de los Servicios

#### 1. Backend API REST (Node.js 22 + TypeScript)
```bash
cd backend
npm ci
npm run dev
```
- Servicio activo en `http://localhost:3000/api/v1` y estado en `http://localhost:3000/health`.
- El modo de persistencia se decide una sola vez al iniciar: `SUPABASE_POSTGRESQL` cuando existe `SUPABASE_URL` y una clave de servicio válida (`sb_secret_*` o JWT `service_role`), o `MEMORIA_DEMO` en caso contrario. Sin degradación silenciosa ante errores de base de datos.
- Pruebas y auditoría: `npm run lint`, `npm run build`, `npm test`, `npm audit`.

#### 2. Dashboard Web (React 19 + Vite 8 + TypeScript)
```bash
cd frontend
npm ci
npm run dev
```
- Interfaz disponible en `http://localhost:5173`.
- Verificación completa: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.

#### 3. Aplicación Móvil de Tienda (Flutter)
```bash
cd mobile
flutter pub get
flutter analyze --no-fatal-infos
flutter test
flutter create --platforms=android,ios --org cl.sportstock .
flutter run --dart-define=API_URL=https://sportstock-backend.onrender.com/api/v1
```

---

## Verificación de Ingesta y Contratos API

Se incluye `dataset_ingesta_ejemplo.csv` para comprobar validación Zod e ingesta autenticada:

```bash
# 1. Obtener JWT como Administrador TI o Gerente de Operaciones
curl -s -X POST http://localhost:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@marathonsports.cl","password":"Password123!"}'

# 2. Subir lote CSV autenticado
curl -X POST http://localhost:3000/api/v1/ingesta/lote \
  -H "Authorization: Bearer <TOKEN_JWT>" \
  -F "archivo=@dataset_ingesta_ejemplo.csv"
```

---

## Equipo de Desarrollo

- **Irían López**: Líder de Proyecto / Arquitectura de Software
- **Matías Muñoz**: Backend API y Motor Predictivo
- **Gonzalo Rivera / Renato Núñez**: Persistencia de Datos y Supabase RLS
- **Jorge Hormazábal**: Frontend Web y Aplicación Móvil Flutter
- **Joyce Honores**: Aseguramiento de Calidad (QA) y UX en Tienda

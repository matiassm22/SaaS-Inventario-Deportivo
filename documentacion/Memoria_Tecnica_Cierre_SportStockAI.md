# Memoria Técnica de Cierre y Arquitectura de Software
## Proyecto: SportStockAI — Plataforma SaaS B2B de Optimización de Inventario y Analítica Predictiva

> **Autores del Proyecto**: Irían López, Matías Muñoz, Gonzalo Rivera / Renato Núñez, Jorge Hormazábal, Joyce Honores  
> **Institución**: Universidad San Sebastián (Santiago, Chile)  
> **Asignaturas**: *Formulación y Evaluación de Proyectos (FEP)* y *Taller de Ingeniería de Software (TIS)*  
> **Fecha de Emisión**: Diciembre 2026 — Versión Consolidada 1.1  
> **Estado**: Proyecto Consolidado, Auditado y Desplegado en Producción Cloud  

---

## 1. Resumen Ejecutivo y Ficha Técnica

SportStockAI es una solución tecnológica integral concebida para resolver una ineficiencia estructural crítica del retail deportivo en Chile y América Latina: la pérdida de hasta un 12% en ventas estacionales por quiebres de stock en temporadas punta (Maratón de Santiago, Torneo Nacional de Fútbol, campañas escolares y outdoor) y la inmovilización de capital de trabajo por compras desalineadas con la demanda real.

La plataforma implementa un modelo **SaaS B2B Multi-Inquilino** estructurado sobre un monolito modular en TypeScript con persistencia relacional 3FN en Supabase Cloud, una interfaz gerencial reactiva en React 19 y una aplicación móvil en Flutter con lectura de códigos de barras para operación en sala de ventas.

### Ficha Técnica del Sistema (Implementación Real v1.1)

| Dimensión | Especificación Técnica |
| :--- | :--- |
| **Nombre Comercial** | SportStockAI |
| **Modelo de Negocio** | SaaS B2B por suscripción mensual recurrente (Tier 1: 150 USD/sucursal/mes; Tier 2: 1.200 USD/cadena/mes) |
| **Monorepo y Organización** | `/frontend`, `/backend`, `/mobile`, `/supabase`, `/documentacion` |
| **Frontend Web** | React 19, TypeScript estricto, Vite 8, Tailwind CSS 4, `@fontsource` (fuentes autohospedadas), Vitest 5, ESLint 9 |
| **Backend API Gateway** | Node.js 22 LTS, Express 4, TypeScript estricto, Zod 4, Multer 2, JWT HS256, `crypto.scrypt` |
| **Motor Predictivo** | Suavizamiento exponencial ($\alpha = 0,35$) con factores estacionales por disciplina sobre series reales de `ventas_historicas` |
| **Capa de Persistencia** | PostgreSQL 17 en Supabase Cloud (`sa-east-1`), esquema 3FN (10 tablas + 5 particiones anuales), RLS en 100% de relaciones y 3 RPCs atómicas |
| **Aplicación Móvil** | Flutter 3.x, Dart (`strict-casts`, `strict-raw-types`), `http`, `mobile_scanner` |
| **Despliegue Cloud** | Render (`sportstock-backend`, `sportstock-frontend`), Vercel espejo (`sportstock-ai-drab.vercel.app`), Supabase Cloud |
| **Cumplimiento Normativo** | Ley N° 21.719 de Chile (sin PII de consumidores finales), RFC 7807 (Errores HTTP), CSP estricta |
| **Control de Versiones y CI** | GitHub Actions con 5 jobs automatizados (Frontend, Backend, SQL Postgres 16, Flutter Android APK, Docker) |

---

## 2. Arquitectura de Software Final Implementada

```mermaid
flowchart TD
    subgraph Clients["Capa de Presentación Multiplataforma"]
        WebDash["Panel Web Gerencial\n(React 19 + TypeScript + Vite 8)\nRender Static + Vercel"]
        MobileApp["App Móvil Tienda\n(Flutter 3.x + mobile_scanner)\nAndroid / iOS"]
        ERP["Sistemas ERP / POS\n(API REST JSON y Planillas CSV)"]
    end

    subgraph Gateway["Capa de Negocio y API REST (Node.js 22 + Express 4 + TS)"]
        Router["Express Router (/api/v1/...)"]
        AuthMid["Middleware Auth, RBAC y Rate Limiter\n(JWT HS256 + cadena_id + sucursal_id)"]
        IngestSvc["Servicio de Ingesta Dual\n(Multer 2 + RFC 4180 + Zod 4)"]
        QueueSvc["Cola Asíncrona en Memoria\n(Lotes > 50 filas -> 202 + lotes_ingesta)"]
        DbSvc["Servicio Único de Persistencia\n(SUPABASE_POSTGRESQL o MEMORIA_DEMO)"]
    end

    subgraph Data["Capa de Almacenamiento y Seguridad (Supabase Cloud)"]
        PostgresDB[("PostgreSQL 17 (3FN)\nRLS Activo en 15 Tablas/Particiones\nÍndices BRIN y B-Tree en FKs")]
        RPCs["RPCs Atómicas PL/pgSQL\n(Venta, Conteo Físico, Resolución Orden)"]
    end

    WebDash -->|HTTPS REST + Bearer JWT| Router
    MobileApp -->|HTTPS REST + Bearer JWT| Router
    ERP -->|POST /api/v1/ingesta/lote| Router

    Router --> AuthMid
    AuthMid --> IngestSvc
    AuthMid --> QueueSvc
    AuthMid --> DbSvc

    DbSvc --> PostgresDB
    DbSvc --> RPCs
    RPCs --> PostgresDB
```

---

## 3. Matriz de Cumplimiento de Invariantes y Reglas Maestras

El desarrollo se rigió por las 8 reglas maestras de [PROJECT_RULES.md](../PROJECT_RULES.md):

| Regla | Invariante | Implementación Técnica Verificada | Estado |
| :--- | :--- | :--- | :--- |
| **Regla 1** | Aislamiento Multi-Inquilino Estricto | Todas las tablas contienen `cadena_id`. [auth.middleware.ts](../backend/src/middlewares/auth.middleware.ts) extrae `cadena_id` del JWT firmado y responde `401` ante tokens inválidos. RLS habilitado en el 100% de tablas y particiones con `anon` revocado. | **Cumplida** |
| **Regla 2** | Desacoplamiento de Cargas Pesadas | [queue.service.ts](../backend/src/services/queue.service.ts) despacha lotes superiores a 50 registros con respuesta inmediata `202 Accepted`, seguimiento en `/api/v1/trabajos/:id/estado` y persistencia en `lotes_ingesta`. | **Cumplida** |
| **Regla 3** | Umbral Predictivo RNF-02 (< 3,0 s / 500 SKUs) | [forecasting.service.ts](../backend/src/services/forecasting.service.ts) calcula 500 SKUs en milisegundos con verificación continua en la suite QA (`security-qa.test.ts`), consultando series agregadas con índice BRIN. | **Cumplida** |
| **Regla 4** | Ingesta Dual con Validación Zod | Esquemas Zod v4 en [backend/src/types/index.ts](../backend/src/types/index.ts) y parser RFC 4180 en [ingestion.service.ts](../backend/src/services/ingestion.service.ts). Las filas válidas se procesan y las erróneas se reportan por número de línea. | **Cumplida** |
| **Regla 5** | Cumplimiento Ley N° 21.719 | Cero datos personales de compradores finales. `ventas_historicas` almacena únicamente sucursal, SKU, fecha, unidades y monto agregado. | **Cumplida** |
| **Regla 6** | Precisión Numérica y Divisas | Columnas monetarias en `NUMERIC(12, 2)` en PostgreSQL, catálogo operativo en `CLP` y tarifas SaaS de referencia en `USD`. | **Cumplida** |
| **Regla 7** | Versionado de Contratos API | 100% de los endpoints bajo prefijo `/api/v1/` con respuestas consistentes y formato de errores RFC 7807. | **Cumplida** |
| **Regla 8** | Trazabilidad en Español | Historial de commits y documentación redactados en español técnico, sin emojis. | **Cumplida** |

---

## 4. Matriz de Requerimientos Funcionales y No Funcionales

### Requerimientos Funcionales (RF)
- **RF-01 (Cálculo de Demanda Predictiva)**: Proyección estacional de 2 a 8 semanas por disciplina deportiva (`RUNNING`, `FUTBOL`, `FITNESS`, `TRAIL`, `OUTDOOR`, `OTRO`).
- **RF-02 (Reposición Sugerida)**:
  $$\text{Cantidad Sugerida} = \max\left(0, \text{Demanda en Lead Time} + \text{Stock de Seguridad} - \text{Stock Actual} - \text{Stock en Tránsito}\right)$$
- **RF-03 (Flujo Transaccional de Órdenes)**: Aprobación o rechazo en [frontend/src/App.tsx](../frontend/src/App.tsx) mediante `PATCH /api/v1/ordenes/:id/estado` y RPC atómica `fn_resolver_orden_v2`, sumando el stock aprobado a `stock_transito`.
- **RF-04 (Operación de Tienda Física)**: Aplicación móvil Flutter (`mobile/`) con semáforo de criticidad (`critical`, `warning`, `optimal`, `overstock`), escáner de códigos de barra (`mobile_scanner`), confirmación de conteo físico y descuento de venta por sucursal.
- **RF-05 (Auditoría Operativa y de Ingesta)**: Trazabilidad persistente de lotes en `lotes_ingesta` y de acciones operativas en `auditoria_empleados`, con exportación CSV sanitizada contra inyección de fórmulas.

### Requerimientos No Funcionales (RNF)
- **RNF-01 (Seguridad y RBAC)**: 3 perfiles oficiales:
  - `GERENTE_OPERACIONES`: vista consolidada de su cadena, motor predictivo, creación y aprobación/rechazo de órdenes, operaciones de tienda, ingesta y auditoría.
  - `ENCARGADO_TIENDA`: consulta de alertas, registro de ventas, confirmación de conteo físico y solicitudes de reposición acotadas a su sucursal (`403` ante cruce de sucursal).
  - `ADMIN_TI`: ingesta masiva CSV/JSON, seguimiento de trabajos, motor predictivo y auditoría del sistema.
- **RNF-02 (Rendimiento y Fuente Única de Verdad)**: Persistencia definida explícitamente al inicio (`SUPABASE_POSTGRESQL` o `MEMORIA_DEMO`) sin mezcla silenciosa de estados, y cálculo de 500 SKUs bajo 3,0 s.
- **RNF-03 (Calidad, Accesibilidad y Mantenibilidad)**: Tipado estricto en TypeScript y Dart, pruebas automatizadas en los 3 módulos y modales accesibles con manejo de teclado.

---

## 5. Diseño Relacional 3FN Implementado

Esquema definido en `supabase/migrations/20261122000001_create_schema.sql` hasta `20261203000430_fuente_unica_y_endurecimiento.sql`:

```text
+-----------------------------------------------------------------------------------+
|                                     cadenas                                       |
| (id UUID PK, nombre VARCHAR, rut VARCHAR UNIQUE, tier VARCHAR, moneda VARCHAR)    |
+-----------------------------------------------------------------------------------+
       | 1:N                                                | 1:N
       v                                                    v
+-----------------------------------+        +--------------------------------------+
|             sucursales            |        |             productos_sku            |
| (id, cadena_id FK, codigo, nombre,|        | (id, cadena_id FK, sku_codigo,       |
|  direccion, ciudad, lead_time)    |        |  nombre, disciplina, precios)        |
+-----------------------------------+        +--------------------------------------+
       |                                                    |
       +-------------------------+  +-----------------------+
                                 |  |
                                 v  v
+-----------------------------------------------------------------------------------+
|                                 inventario_tienda                                 |
| (id, cadena_id FK, sucursal_id FK, sku_id FK, stock_actual, stock_minimo,         |
|  stock_seguridad, stock_transito, conteo_confirmado, auditado_por, fecha_conteo)  |
+-----------------------------------------------------------------------------------+
       |                                      |
       v                                      v
+-----------------------------------+  +--------------------------------------------+
|         ordenes_reposicion        |  |   ventas_historicas (Particionada/Año)     |
| (id, cadena_id, sucursal_id,      |  | (id, fecha PK, cadena_id, sucursal_id,     |
|  sku_id, cantidad_sugerida,       |  |  sku_id, unidades, monto_total)            |
|  cantidad_aprobada, estado,       |  +--------------------------------------------+
|  aprobado_por, resuelto_en)       |
+-----------------------------------+
Tablas complementarias: usuarios, proyecciones_demanda, lotes_ingesta, auditoria_empleados
```

---

## 6. Evidencia de Calidad, Pruebas y CI/CD

1. **Backend (`backend/`)**:
   - `npm run lint` (`tsc --noEmit`): 0 errores.
   - `npm run build`: 0 errores.
   - `npm test` ([backend/src/tests/security-qa.test.ts](../backend/src/tests/security-qa.test.ts)): 40 pruebas unitarias, seguridad HTTP/RBAC, multi-tenancy, ingesta CSV/JSON, sanitización, concurrencia y benchmark RNF-02 de 500 SKUs.
   - `npm audit`: 0 vulnerabilidades.
2. **Frontend (`frontend/`)**:
   - `npm run typecheck`, `npm run lint` (ESLint 9), `npm test` ([frontend/src/utils/utils.test.ts](../frontend/src/utils/utils.test.ts) en Vitest 5), `npm run build` (chunks lazy + fuentes autohospedadas) y `npm audit`: 0 errores y 0 vulnerabilidades.
3. **Aplicación Móvil (`mobile/`)**:
   - `flutter analyze --no-fatal-infos`, `flutter test` ([mobile/test/store_item_test.dart](../mobile/test/store_item_test.dart) con `MockClient`) y compilación APK debug en CI.
4. **Base de Datos y Seguridad Cloud (`supabase/`)**:
   - Validación en Supabase Cloud (`sportstock-db`) con **0 hallazgos** en Security Advisors y validación automatizada en PostgreSQL 16 dentro de [.github/workflows/ci.yml](../.github/workflows/ci.yml).

---

## 7. Conclusión del Proyecto

SportStockAI cumple satisfactoriamente la totalidad de los objetivos técnicos, normativos y de calidad comprometidos para *Formulación y Evaluación de Proyectos* y *Taller de Ingeniería de Software*, entregando una plataforma desplegada en nube, verificada por integración continua y alineada con la Ley N° 21.719.

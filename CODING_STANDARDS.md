# Estándares y Convenciones de Código (CODING STANDARDS)
## SportStockAI — Plataforma SaaS B2B

---

## 1. Convenciones Generales del Repositorio

- **Idioma del Código**:
  - Identificadores de código (variables, funciones, clases, tipos, rutas internas): **Inglés** (con campos de dominio SQL y contratos REST en español consistente con el modelo de negocio chileno).
  - Documentación técnica, comentarios de negocio, commits y mensajes orientados al usuario: **Español**, sin emojis.
- **Control de Formato y Análisis Estático**:
  - **Frontend**: `tsc --noEmit` (TypeScript estricto), ESLint 9 (`frontend/eslint.config.js`), Vitest 5 (`npm test`).
  - **Backend**: `tsc --noEmit` (`npm run lint`), compilación estricta (`npm run build`), suite QA (`npm test`) y `npm audit --omit=dev`.
  - **Aplicación Móvil**: `flutter analyze --no-fatal-infos` con `mobile/analysis_options.yaml` (`strict-casts: true`, `strict-raw-types: true`) y `flutter test`.
  - Ningún código con errores de análisis estático o pruebas fallidas se integra en `main`.

---

## 2. Estándares TypeScript / Node.js (Backend y Web)

### 2.1. Tipado Estricto
- Evitar `any`; utilizar `unknown` para datos no confiables (payloads HTTP, filas CSV, respuestas de API) y validarlos con esquemas **Zod v4** o *type guards* explícitos.
- Declarar tipos de retorno explícitos en servicios y funciones de dominio.
- Nunca almacenar secretos por defecto en código productivo ni aceptar tokens JWT sin validación de firma y expiración (`exp`).

```typescript
import { z } from 'zod';

export const StoreSaleSchema = z.object({
  sku_codigo: z.string().trim().min(1).max(100),
  unidades: z.number().int().positive().max(1_000_000),
  sucursal_id: z.string().trim().min(1).max(100).optional(),
});

export type StoreSaleInput = z.infer<typeof StoreSaleSchema>;
```

### 2.2. Validación de Entradas y Control de Recursos
- Validar `req.body`, `req.query` y archivos cargados (límite de tamaño, extensión `.csv`, cantidad máxima de filas) antes de invocar la capa de persistencia.
- Aplicar cabeceras de seguridad (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cache-Control: no-store` en respuestas sensibles).
- Sanitizar celdas CSV salientes contra inyección de fórmulas (OWASP CSV Injection: prefijos `=`, `+`, `-`, `@`, `\uFF1D`).

---

## 3. Estándares React 19 y Accesibilidad Web (Frontend)

- Mantener componentes de layout (`Layout.tsx`), modales accesibles (`Modals.tsx` + `useDialogA11y.ts` con foco atrapado y tecla Escape) y utilidades puras (`utils/jwt.ts`, `utils/csv.ts`, `utils/mappers.ts`) desacoplados de `App.tsx`.
- Usar claves compuestas (`sucursal_id:sku_id`) en listas de inventario multi-sucursal.
- Cargar páginas bajo demanda con `React.lazy` y `<Suspense>`.
- Cancelar solicitudes en curso con `AbortController` al desmontar componentes o cambiar de inquilino.
- Mantener fuentes autohospedadas (`@fontsource/inter`, `@fontsource/jetbrains-mono`) para permitir una política CSP sin dependencias externas.

---

## 4. Estándares Flutter / Dart (App Móvil de Tienda)

- Separar capas en `core/`, `features/inventory/data/`, `domain/models/` y `presentation/screens/`.
- Evitar importaciones circulares (control de tema aislado en `core/theme/theme_controller.dart`).
- Inyectar `http.Client` en `InventoryApiService` para permitir pruebas unitarias deterministas con `MockClient`.
- Nunca ocultar errores HTTP `401`, `403` o `5xx` ni sobreescribir silenciosamente inventario real con datos ficticios; mostrar estado explícito y revertir cambios optimistas si la API rechaza la operación.
- Manejar permisos de cámara denegados en `BarcodeScannerScreen` mediante `errorBuilder`.

---

## 5. Estándares SQL y Migraciones (PostgreSQL / Supabase)

1. **Nomenclatura**: Tablas, columnas, índices, triggers y funciones siempre en minúsculas y `snake_case`.
2. **Llaves Primarias**: Identificadores `UUID` (`uuid_generate_v4()` / `gen_random_uuid()`).
3. **Migraciones Versionadas e Idempotentes**: Todo cambio reside en `supabase/migrations/<timestamp>_<descripcion>.sql` y debe poder ejecutarse limpiamente tanto en Supabase Cloud como en PostgreSQL 16 estándar (precedido por `supabase/local/00_supabase_roles.sql`).
4. **Seguridad SQL**:
   - `ENABLE ROW LEVEL SECURITY` obligatorio en el 100% de las tablas y particiones hijas.
   - `SET search_path = ''` obligatorio en toda función y trigger PL/pgSQL.
   - Revocar privilegios a `anon` y restringir ejecución de RPCs `fn_*` únicamente a `service_role`.
   - Crear índices B-Tree sobre todas las llaves foráneas y BRIN sobre series temporales (`ventas_historicas.fecha`).

---

## 6. Formato Estandarizado de Errores (RFC 7807)

Las respuestas de error HTTP 4xx y 5xx siguen el formato **RFC 7807 Problem Details** (incluyendo `correlation_id` en errores 500 sin exponer trazas ni secretos):

```json
{
  "type": "https://api.sportstock.ai/errors/insufficient-stock",
  "title": "Stock Insuficiente para Venta",
  "status": 422,
  "detail": "El SKU RUN-001 en sucursal Costanera posee 2 unidades y se intentó descontar 5.",
  "instance": "/api/v1/tienda/venta"
}
```

---

## 7. Referencia de Escalamiento Futuro (Worker Python — Fase 2)

Si en Fase 2 comercial se incorpora un worker predictivo independiente en Python 3.11+, deberá seguir tipado estricto (`typing`), modelos **Pydantic v2**, formato con Ruff/Black y pruebas unitarias con `pytest`.

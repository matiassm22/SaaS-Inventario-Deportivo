# Reglas Maestras e Invariantes del Proyecto (PROJECT RULES)
## SportStockAI — Plataforma SaaS B2B de Optimización de Inventario y Analítica Predictiva

> **Vigencia**: Diciembre 2026 — Versión 1.1  
> **Ámbito de Aplicación**: Todo el código fuente, migraciones de base de datos, APIs, modelos predictivos e interfaces del repositorio.  
> **Audiencia**: Equipo de Ingeniería de Software (Irían López, Matías Muñoz, Renato Núñez, Gonzalo Rivera, Jorge Hormazábal, Joyce Honores).

---

## 1. Declaración de Invariantes (Reglas de Oro Inquebrantables)

Cualquier cambio de código, PR o propuesta de arquitectura que viole una de estas **8 reglas** será rechazado automáticamente en revisión.

### REGLA 1: Aislamiento Multi-Inquilino Estricto (*Tenant Isolation*)
* **Invariante**: Ningún usuario de una cadena deportiva cliente (ej. *Sparta Deportes*) puede bajo ninguna circunstancia leer, alterar, inferir o eliminar datos de otra cadena (ej. *Marathon Sports Chile*).
* **Implementación obligatoria**:
  1. Todas las tablas de dominio incluyen `cadena_id UUID NOT NULL REFERENCES cadenas(id)`.
  2. El 100% de las tablas y particiones en PostgreSQL mantienen `ROW LEVEL SECURITY (RLS)` habilitado, con acceso `anon` completamente revocado.
  3. Toda consulta y RPC ejecutada por el backend con `service_role` filtra obligatoriamente por el `cadena_id` extraído del JWT firmado (nunca desde parámetros del cliente). Si se recibe un token `Bearer` inválido o expirado, se responde `401 Unauthorized`.

### REGLA 2: Desacoplamiento de Cargas Pesadas (Cero Bloqueos al Event Loop)
* **Invariante**: El hilo principal de la API REST (Node.js) no debe quedar bloqueado por ingestas masivas de archivos CSV/JSON.
* **Implementación obligatoria**:
  1. Toda ingesta de lotes que supere los **50 registros** responde inmediatamente `202 Accepted` con un `job_id` rastreable en `GET /api/v1/trabajos/:id/estado` y persiste su estado en `lotes_ingesta`.
  2. El procesamiento se ejecuta de forma desacoplada mediante `queue.service.ts` en lotes de 100 filas (y escalable a Redis + BullMQ / worker Python en Fase 2 comercial).

### REGLA 3: Umbral de Rendimiento Predictivo (RNF-02)
* **Invariante**: El tiempo de procesamiento y emisión de pronósticos para un lote de **500 SKUs** no debe superar los **3,0 segundos**.
* **Implementación obligatoria**:
  1. Los datos históricos para el motor predictivo se consultan de forma agrupada por ventana temporal (con índice BRIN en `ventas_historicas.fecha`).
  2. Prohibido ejecutar consultas N+1 por SKU dentro de bucles de predicción.

### REGLA 4: Resiliencia en Ingesta Dual y Validación de Entrada
* **Invariante**: El sistema acepta datos tanto vía API REST (JSON) como mediante planillas CSV, pero **ningún registro entra a la base de datos sin validación de esquema**.
* **Implementación obligatoria**:
  1. Toda entrada externa (body, query params y filas CSV) se valida estrictamente contra esquemas **Zod v4** (`backend/src/types/index.ts`).
  2. Si un archivo CSV contiene filas erróneas, el proceso no aborta en silencio: persiste las filas válidas y retorna el detalle de cada fila rechazada con su número de línea y causa.

### REGLA 5: Privacidad y Cumplimiento de la Ley N° 21.719 (Chile)
* **Invariante**: SportStockAI es una solución de optimización de inventario B2B; **no es un CRM de consumidores finales**.
* **Implementación obligatoria**:
  1. Queda estrictamente prohibido persistir datos personales de compradores finales (nombres, RUT, tarjetas de crédito, teléfonos o correos).
  2. La tabla `ventas_historicas` solo registra `cadena_id`, `sucursal_id`, `sku_id`, `fecha`, `unidades` y `monto_total`.
  3. Toda comunicación en producción utiliza HTTPS con HSTS y cabeceras CSP estrictas.

### REGLA 6: Precisión Numérica y Manejo de Divisas
* **Invariante**: Prohibido usar tipos de punto flotante binario (`float`, `double`, `real`) en base de datos para precios, costos o montos.
* **Implementación obligatoria**:
  1. En PostgreSQL se utiliza `NUMERIC(12, 2)` para precios y montos (`precio_costo`, `precio_venta`, `monto_total`) y enteros (`INT`) para unidades.
  2. Los catálogos operativos en Chile operan en `CLP` (pesos chilenos), mientras que los planes SaaS de referencia se expresan en USD (Tier 1: 150 USD/sucursal/mes; Tier 2: 1.200 USD/cadena/mes).

### REGLA 7: Versionado e Inmutabilidad de Contratos API
* **Invariante**: Ningún cambio en el backend puede romper el funcionamiento de las aplicaciones móviles ya desplegadas.
* **Implementación obligatoria**:
  1. Todos los endpoints REST operativos utilizan el prefijo `/api/v1/`.
  2. Cualquier cambio incompatible con la firma vigente debe publicarse bajo `/api/v2/`, manteniendo retrocompatibilidad durante al menos un ciclo semestral.

### REGLA 8: Mensajes de Commit y Trazabilidad en Español Estricto
* **Invariante**: Todo mensaje de commit en Git se redacta en **español**, con tono técnico y libre de emojis.
* **Implementación obligatoria**:
  1. Evitar descripciones en inglés o spanglish en el historial del repositorio.
  2. Mantener mensajes claros que describan el alcance técnico del cambio.

---

## 2. Reglas de Negocio Específicas de Retail Deportivo

1. **Horizonte de Proyección**: El motor predictivo calcula demanda estacional en un rango validado de **2 a 8 semanas** calendario.
2. **Disciplinas Deportivas Soportadas**: Todo SKU pertenece a una disciplina válida (`FUTBOL`, `RUNNING`, `FITNESS`, `TRAIL`, `OUTDOOR`, `OTRO`).
3. **Fórmula de Reposición Sugerida**:
   $$\text{Cantidad Sugerida} = \max\left(0, \text{Demanda Proyectada (Lead Time)} + \text{Stock de Seguridad} - \text{Stock Actual} - \text{Stock en Tránsito}\right)$$
4. **Ciclo de Vida de Órdenes**:
   $$\text{PENDIENTE} \xrightarrow{\text{Aprobación Gerencial}} \text{APROBADA} \quad \text{o} \quad \text{RECHAZADA}$$
   *Toda resolución se ejecuta de forma atómica (`fn_resolver_orden_v2`) registrando `aprobado_por`, `resuelto_en`, `cantidad_aprobada` y `motivo_rechazo` cuando corresponde.*

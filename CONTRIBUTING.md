# Guía de Contribución y Flujo de Trabajo (CONTRIBUTING)
## SportStockAI — Plataforma SaaS B2B

---

## 1. Asignación de Roles y Responsabilidades del Equipo

El equipo opera bajo una metodología ágil adaptada a la estructura de desarrollo documentada:

- **Irían López**: Líder de Proyecto / Arquitectura de Software / Coordinación de Entregas.
- **Matías Muñoz**: Backend API (Node.js/TypeScript) / Algoritmos y Motor Predictivo.
- **Gonzalo Rivera / Renato Núñez**: Modelado de Datos / Supabase PostgreSQL / RLS y Optimización de Consultas.
- **Jorge Hormazábal**: Frontend Web Gerencial (React) / Aplicación Móvil en Flutter.
- **Joyce Honores**: QA / Pruebas de Integración y Criterios de Aceptación / UX en Tienda.

---

## 2. Flujo de Trabajo en Git (Trunk-Based sobre `main`)

```text
main (Rama principal protegida y desplegada en Render / Vercel)
  ▲
  ├── feat/ingesta-csv-parser
  ├── feat/dashboard-kpis
  ├── feat/rls-sucursales
  └── fix/tiempo-respuesta-500-skus
```

### Reglas de Ramas:
1. **`main`**: Rama única de producción e integración continua. Cada push o Pull Request dispara los 5 jobs de `.github/workflows/ci.yml` y despliega automáticamente en Render y Vercel cuando las verificaciones pasan.
2. **`feat/<nombre-funcionalidad>`**: Nuevas características o pantallas.
3. **`fix/<descripcion-error>`**: Corrección de defectos detectados en auditoría o QA.
4. **`chore/<tarea-tecnica>`**: Configuración, migraciones, CI o actualización de dependencias.

---

## 3. Convención de Commits (Conventional Commits en Español)

Todos los mensajes de commit deben redactarse **estrictamente en español**, sin emojis, siguiendo *Conventional Commits*:

```text
<tipo>(<alcance opcional>): <descripción imperativa en español>
```

### Tipos Permitidos:
- `feat`: Nueva funcionalidad (ej. `feat(ingesta): agregar deteccion automatica de delimitador csv`).
- `fix`: Corrección de un defecto (ej. `fix(stock): prevenir stock negativo en endpoint de tienda`).
- `docs`: Documentación técnica y guías.
- `style`: Ajustes visuales o de formato sin cambio de lógica.
- `refactor`: Reorganización de código sin alterar comportamiento externo.
- `test`: Incorporación o ampliación de pruebas unitarias e integración.
- `perf`: Mejoras de rendimiento o consultas SQL.
- `ci` / `chore`: Pipeline CI, Docker, configuración y mantenimiento.

---

## 4. Pipeline de Integración Continua y Revisión

Todo cambio integrado en `main` debe superar los 5 jobs obligatorios de `.github/workflows/ci.yml`:
1. **Frontend Web**: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` y `npm audit --omit=dev --audit-level=high`.
2. **Backend API**: `npm run lint`, `npm run build`, `npm test` (40 pruebas unitarias, seguridad QA y RNF-02) y `npm audit --omit=dev --audit-level=high`.
3. **Migraciones SQL (PostgreSQL 16)**: aplicación completa de `00_supabase_roles.sql` y migraciones `01..06`, verificando RLS en el 100% de las tablas/particiones, `0` privilegios de `anon` y catálogo completo.
4. **App Móvil Flutter**: `flutter analyze --no-fatal-infos`, `flutter test` y compilación de APK debug Android.
5. **Imágenes Docker**: compilación limpia de `backend/Dockerfile` y `frontend/Dockerfile`.

### Plantilla de Pull Request:
```markdown
### Tipo de cambio
- [ ] Nueva funcionalidad (`feat`)
- [ ] Corrección de defecto (`fix`)
- [ ] Mejora de rendimiento (`perf`)
- [ ] Migración SQL / Seguridad (`chore` / `fix`)

### Descripción
(Resumen conciso del problema y la solución aplicada.)

### Verificación
- [ ] Frontend (`typecheck`, `lint`, `test`, `build`) aprobado.
- [ ] Backend (`lint`, `build`, `test`) aprobado.
- [ ] Migraciones SQL verificadas con RLS activo.
- [ ] Sin datos personales ni secretos incluidos en el diff.
```

---

## 5. Definición de Terminado (Definition of Done - DoD)

Una tarea se considera **terminada** únicamente cuando:
1. Cumple las convenciones de `CODING_STANDARDS.md` y las 8 invariantes de `PROJECT_RULES.md`.
2. Cuenta con pruebas automatizadas verificables en backend, frontend o móvil según corresponda.
3. El aislamiento multi-inquilino (Marathon Sports vs. Sparta Deportes) y permisos RBAC han sido validados.
4. Los 5 jobs del pipeline CI pasan en estado verde sobre la rama `main`.

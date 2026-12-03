import type {
  Branch,
  CatalogProduct,
  ReplenishmentOrder,
  EmployeeAuditLog,
  TeamMember,
  BatchAuditRow,
} from '../types/inventory'

export const BRANCHES: Branch[] = [
  { id: 'SUC-01', codigo: 'SUC-01', nombre: 'Sucursal Costanera Center', ciudad: 'Santiago', lead_time_dias: 2 },
  { id: 'SUC-02', codigo: 'SUC-02', nombre: 'Sucursal Parque Arauco', ciudad: 'Santiago', lead_time_dias: 3 },
  { id: 'SUC-03', codigo: 'SUC-03', nombre: 'Sucursal Plaza Vespucio', ciudad: 'Santiago', lead_time_dias: 4 },
]

export const INITIAL_CATALOG: CatalogProduct[] = [
  // Futbol (10 SKUs)
  { sku_id: 'FUT-023', nombre: 'Balón Torneo Pro Match N°5', tipo: 'Accesorios', disciplina: 'FUTBOL', precio: 29990, stock_actual: 12, stock_minimo: 18, stock_seguridad: 6, ventas_semanales_base: 15, sucursal_id: 'SUC-02', conteo_confirmado: true, fecha_conteo: '23 Nov, 09:35', auditado_por: 'Encargado Tienda Parque Arauco', canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FUT-104', nombre: 'Camiseta Local Oficial 2026', tipo: 'Ropa', disciplina: 'FUTBOL', precio: 54990, stock_actual: 45, stock_minimo: 20, stock_seguridad: 5, ventas_semanales_base: 22, sucursal_id: 'SUC-02', conteo_confirmado: true, fecha_conteo: '23 Nov, 09:10', auditado_por: 'Encargado Tienda Parque Arauco', canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FB-001', nombre: 'Balón de Fútbol N°5 FIFA Quality Pro', tipo: 'Accesorios', disciplina: 'FUTBOL', precio: 29990, stock_actual: 0, stock_minimo: 10, stock_seguridad: 4, ventas_semanales_base: 15, sucursal_id: 'SUC-01', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FB-002', nombre: 'Zapatilla Fútbol Sala Predator Edge', tipo: 'Calzado', disciplina: 'FUTBOL', precio: 69990, stock_actual: 5, stock_minimo: 20, stock_seguridad: 6, ventas_semanales_base: 14, sucursal_id: 'SUC-01', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FB-003', nombre: 'Canillera Pro Fibra de Carbono con Tobillera', tipo: 'Accesorios', disciplina: 'FUTBOL', precio: 14990, stock_actual: 8, stock_minimo: 25, stock_seguridad: 5, ventas_semanales_base: 11, sucursal_id: 'SUC-01', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FB-004', nombre: 'Short Deportivo Fútbol Dri-FIT Pro L', tipo: 'Ropa', disciplina: 'FUTBOL', precio: 19990, stock_actual: 22, stock_minimo: 15, stock_seguridad: 4, ventas_semanales_base: 10, sucursal_id: 'SUC-01', conteo_confirmado: true, fecha_conteo: '23 Nov, 08:50', auditado_por: 'Supervisor de Bodega', canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FB-006', nombre: 'Guantes de Arquero Uhlsport Soft Grip', tipo: 'Accesorios', disciplina: 'FUTBOL', precio: 32990, stock_actual: 2, stock_minimo: 12, stock_seguridad: 4, ventas_semanales_base: 7, sucursal_id: 'SUC-01', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FB-007', nombre: 'Zapatos de Fútbol Terreno Firme Mercurial FG', tipo: 'Calzado', disciplina: 'FUTBOL', precio: 89990, stock_actual: 4, stock_minimo: 15, stock_seguridad: 5, ventas_semanales_base: 12, sucursal_id: 'SUC-02', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FB-008', nombre: 'Medias Técnicas de Fútbol Antideslizantes', tipo: 'Ropa', disciplina: 'FUTBOL', precio: 7990, stock_actual: 45, stock_minimo: 20, stock_seguridad: 5, ventas_semanales_base: 25, sucursal_id: 'SUC-01', conteo_confirmado: true, fecha_conteo: '23 Nov, 09:05', auditado_por: 'Encargado Tienda Costanera', canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FB-009', nombre: 'Cortavientos de Entrenamiento Fútbol Shield', tipo: 'Ropa', disciplina: 'FUTBOL', precio: 36990, stock_actual: 14, stock_minimo: 18, stock_seguridad: 4, ventas_semanales_base: 8, sucursal_id: 'SUC-03', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },

  // Running (10 SKUs)
  { sku_id: 'RUN-001', nombre: 'Nike Vaporfly 3 (Talla 42)', tipo: 'Calzado', disciplina: 'RUNNING', precio: 189990, stock_actual: 3, stock_minimo: 8, stock_seguridad: 5, ventas_semanales_base: 20, sucursal_id: 'SUC-01', conteo_confirmado: true, fecha_conteo: '23 Nov, 09:30', auditado_por: 'Encargado Tienda Costanera', canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'RUN-008', nombre: 'Cortaviento Trail Shield', tipo: 'Ropa', disciplina: 'RUNNING', precio: 49990, stock_actual: 6, stock_minimo: 12, stock_seguridad: 4, ventas_semanales_base: 14, sucursal_id: 'SUC-01', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'RN-011', nombre: 'Zapatilla Running Pro Flyknit', tipo: 'Calzado', disciplina: 'RUNNING', precio: 89990, stock_actual: 38, stock_minimo: 20, stock_seguridad: 6, ventas_semanales_base: 18, sucursal_id: 'SUC-01', conteo_confirmado: true, fecha_conteo: '23 Nov, 09:30', auditado_por: 'Encargado Tienda Costanera', canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'RN-012', nombre: 'Zapatilla Running Asics Gel-Nimbus 25', tipo: 'Calzado', disciplina: 'RUNNING', precio: 129990, stock_actual: 4, stock_minimo: 18, stock_seguridad: 5, ventas_semanales_base: 9, sucursal_id: 'SUC-02', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'RN-013', nombre: 'Mochila Técnica Trail Running 30 L', tipo: 'Accesorios', disciplina: 'RUNNING', precio: 34990, stock_actual: 54, stock_minimo: 10, stock_seguridad: 3, ventas_semanales_base: 6, sucursal_id: 'SUC-01', conteo_confirmado: true, fecha_conteo: '23 Nov, 09:15', auditado_por: 'Administrador TI / Datos', canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'RN-015', nombre: 'Reloj Deportivo GPS Pulsómetro Pro', tipo: 'Accesorios', disciplina: 'RUNNING', precio: 179990, stock_actual: 5, stock_minimo: 10, stock_seguridad: 3, ventas_semanales_base: 5, sucursal_id: 'SUC-01', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'RN-016', nombre: 'Polera Técnica Transpirable Running Breeze', tipo: 'Ropa', disciplina: 'RUNNING', precio: 18990, stock_actual: 26, stock_minimo: 15, stock_seguridad: 4, ventas_semanales_base: 14, sucursal_id: 'SUC-01', conteo_confirmado: true, fecha_conteo: '23 Nov, 09:22', auditado_por: 'Encargado Tienda Costanera', canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'RN-017', nombre: 'Calzas Compresión Running Pro', tipo: 'Ropa', disciplina: 'RUNNING', precio: 27990, stock_actual: 11, stock_minimo: 15, stock_seguridad: 4, ventas_semanales_base: 10, sucursal_id: 'SUC-03', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'RN-018', nombre: 'Zapatilla Trail Running All-Terrain Grip', tipo: 'Calzado', disciplina: 'RUNNING', precio: 94990, stock_actual: 0, stock_minimo: 12, stock_seguridad: 4, ventas_semanales_base: 7, sucursal_id: 'SUC-02', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'RN-019', nombre: 'Cinturón de Hidratación con Caramañola', tipo: 'Accesorios', disciplina: 'RUNNING', precio: 15990, stock_actual: 30, stock_minimo: 12, stock_seguridad: 4, ventas_semanales_base: 11, sucursal_id: 'SUC-01', conteo_confirmado: true, fecha_conteo: '23 Nov, 09:12', auditado_por: 'Encargado Tienda Costanera', canal_ingesta: 'Datos de ejemplo' },

  // Fitness (10 SKUs)
  { sku_id: 'FIT-012', nombre: 'Polera Compresión Dry-Fit', tipo: 'Ropa', disciplina: 'FITNESS', precio: 24990, stock_actual: 18, stock_minimo: 20, stock_seguridad: 5, ventas_semanales_base: 12, sucursal_id: 'SUC-03', conteo_confirmado: true, fecha_conteo: '23 Nov, 09:40', auditado_por: 'Encargado Tienda Plaza Vespucio', canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FT-021', nombre: 'Polera Térmica Compression M', tipo: 'Ropa', disciplina: 'FITNESS', precio: 24990, stock_actual: 6, stock_minimo: 15, stock_seguridad: 4, ventas_semanales_base: 12, sucursal_id: 'SUC-01', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FT-022', nombre: 'Mancuerna Hexagonal Engomada 10kg Par', tipo: 'Accesorios', disciplina: 'FITNESS', precio: 34990, stock_actual: 3, stock_minimo: 15, stock_seguridad: 4, ventas_semanales_base: 7, sucursal_id: 'SUC-03', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FT-023', nombre: 'Colchoneta Yoga Mat Antideslizante 6mm', tipo: 'Accesorios', disciplina: 'FITNESS', precio: 16990, stock_actual: 28, stock_minimo: 25, stock_seguridad: 5, ventas_semanales_base: 14, sucursal_id: 'SUC-03', conteo_confirmado: true, fecha_conteo: '23 Nov, 09:00', auditado_por: 'Supervisor de Bodega', canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FT-024', nombre: 'Proteína Whey Isolate 2kg Chocolate', tipo: 'Accesorios', disciplina: 'FITNESS', precio: 45990, stock_actual: 7, stock_minimo: 30, stock_seguridad: 8, ventas_semanales_base: 16, sucursal_id: 'SUC-01', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FT-025', nombre: 'Set Bandas Elásticas de Resistencia x5', tipo: 'Accesorios', disciplina: 'FITNESS', precio: 12990, stock_actual: 42, stock_minimo: 20, stock_seguridad: 5, ventas_semanales_base: 15, sucursal_id: 'SUC-02', conteo_confirmado: true, fecha_conteo: '23 Nov, 08:55', auditado_por: 'Analista de Abastecimiento', canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FT-026', nombre: 'Kettlebell Ruso Hierro Fundido 16kg', tipo: 'Accesorios', disciplina: 'FITNESS', precio: 29990, stock_actual: 0, stock_minimo: 12, stock_seguridad: 4, ventas_semanales_base: 6, sucursal_id: 'SUC-03', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FT-027', nombre: 'Zapatilla Training Crossfit Metcon Pro', tipo: 'Calzado', disciplina: 'FITNESS', precio: 84990, stock_actual: 14, stock_minimo: 18, stock_seguridad: 5, ventas_semanales_base: 11, sucursal_id: 'SUC-01', conteo_confirmado: false, canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FT-028', nombre: 'Cuerda de Saltar Alta Velocidad Speed Rope', tipo: 'Accesorios', disciplina: 'FITNESS', precio: 9990, stock_actual: 35, stock_minimo: 15, stock_seguridad: 4, ventas_semanales_base: 13, sucursal_id: 'SUC-02', conteo_confirmado: true, fecha_conteo: '23 Nov, 08:40', auditado_por: 'Encargado Tienda Parque Arauco', canal_ingesta: 'Datos de ejemplo' },
  { sku_id: 'FT-029', nombre: 'Top Deportivo Soporte Alto Fitness Mujer', tipo: 'Ropa', disciplina: 'FITNESS', precio: 22990, stock_actual: 16, stock_minimo: 15, stock_seguridad: 4, ventas_semanales_base: 10, sucursal_id: 'SUC-01', conteo_confirmado: true, fecha_conteo: '23 Nov, 08:30', auditado_por: 'Gerencia de Operaciones', canal_ingesta: 'Datos de ejemplo' },
]

export const INITIAL_ORDERS: ReplenishmentOrder[] = [
  { id: '55555555-5555-5555-5555-555555555501', sku_id: 'RUN-001', nombre: 'Nike Vaporfly 3 (Talla 42)', tipo: 'Calzado', disciplina: 'RUNNING', sucursal_id: 'SUC-01', sucursal_nombre: 'Sucursal Costanera Center', stock_actual: 3, stock_minimo: 8, stock_seguridad: 5, demanda_esperada: 28, cantidad_sugerida: 25, fecha_pedido: '2026-11-26', estado: 'PENDIENTE', lead_time: 2, confidence_score: 94, evento_estacional: '+35% por Maratón de Santiago' },
  { id: '55555555-5555-5555-5555-555555555502', sku_id: 'RUN-008', nombre: 'Cortaviento Trail Shield', tipo: 'Ropa', disciplina: 'RUNNING', sucursal_id: 'SUC-01', sucursal_nombre: 'Sucursal Costanera Center', stock_actual: 6, stock_minimo: 12, stock_seguridad: 4, demanda_esperada: 20, cantidad_sugerida: 18, fecha_pedido: '2026-11-27', estado: 'PENDIENTE', lead_time: 2, confidence_score: 91, evento_estacional: 'Pico estacional calzado y abrigo' },
  { id: '55555555-5555-5555-5555-555555555503', sku_id: 'FUT-023', nombre: 'Balón Torneo Pro Match N°5', tipo: 'Accesorios', disciplina: 'FUTBOL', sucursal_id: 'SUC-02', sucursal_nombre: 'Sucursal Parque Arauco', stock_actual: 12, stock_minimo: 18, stock_seguridad: 6, demanda_esperada: 34, cantidad_sugerida: 28, fecha_pedido: '2026-11-30', estado: 'PENDIENTE', lead_time: 3, confidence_score: 87, evento_estacional: 'Inicio Torneo Nacional 2026' },
  { id: '55555555-5555-5555-5555-555555555504', sku_id: 'FB-001', nombre: 'Balón de Fútbol N°5 FIFA Quality Pro', tipo: 'Accesorios', disciplina: 'FUTBOL', sucursal_id: 'SUC-01', sucursal_nombre: 'Sucursal Costanera Center', stock_actual: 0, stock_minimo: 10, stock_seguridad: 4, demanda_esperada: 56, cantidad_sugerida: 60, fecha_pedido: '2026-11-25', estado: 'PENDIENTE', lead_time: 2, confidence_score: 93, evento_estacional: 'Quiebre crítico balón torneo' },
  { id: '55555555-5555-5555-5555-555555555505', sku_id: 'FT-026', nombre: 'Kettlebell Ruso Hierro Fundido 16kg', tipo: 'Accesorios', disciplina: 'FITNESS', sucursal_id: 'SUC-03', sucursal_nombre: 'Sucursal Plaza Vespucio', stock_actual: 0, stock_minimo: 12, stock_seguridad: 4, demanda_esperada: 31, cantidad_sugerida: 35, fecha_pedido: '2026-11-28', estado: 'PENDIENTE', lead_time: 4, confidence_score: 89, evento_estacional: 'Campaña Verano Gimnasios' },
]

export const TEAM_MEMBERS: TeamMember[] = [
  { nombre: 'Gerencia de Operaciones', rol: 'Gerente de Operaciones', avatar: 'GO', color: 'from-blue-600 to-sky-500', sucursal: 'Casa Matriz', estado: 'Activo', ultima_gestion: 'Cierre de Inventario General', fecha_gestion: '23/11/2026 09:42:15' },
  { nombre: 'Encargado Tienda Costanera', rol: 'Encargado de Tienda', avatar: 'EC', color: 'from-emerald-600 to-teal-500', sucursal: 'Sucursal Costanera Center', estado: 'En turno', ultima_gestion: 'Conteo físico en góndola', fecha_gestion: '23/11/2026 09:35:20' },
  { nombre: 'Administrador TI / Datos', rol: 'Administrador TI', avatar: 'AT', color: 'from-purple-600 to-indigo-500', sucursal: 'Central de Datos', estado: 'Activo', ultima_gestion: 'Ingesta masiva CSV existencias', fecha_gestion: '23/11/2026 09:12:45' },
  { nombre: 'Analista de Abastecimiento', rol: 'Abastecimiento', avatar: 'AA', color: 'from-amber-600 to-orange-500', sucursal: 'Sucursal Parque Arauco', estado: 'Activo', ultima_gestion: 'Revisión de reposición prioritaria', fecha_gestion: '23/11/2026 08:45:00' },
  { nombre: 'Supervisor de Bodega', rol: 'Supervisión Logística', avatar: 'SB', color: 'from-rose-600 to-pink-500', sucursal: 'Centro de Distribución', estado: 'En turno', ultima_gestion: 'Recepción y estiba de reposición', fecha_gestion: '23/11/2026 08:15:30' },
]

export const INITIAL_EMPLOYEE_AUDIT_LOGS: EmployeeAuditLog[] = [
  { id: 'LOG-701', timestamp: '23/11/2026 09:42:15', relativo: 'Datos de ejemplo', empleado: 'Gerencia de Operaciones', rol: 'GERENTE_OPERACIONES', avatar: 'GO', color: 'from-blue-600 to-sky-500', tipo_gestion: 'Cierre de Inventario General', sucursal: 'Sucursal Costanera Center', terminal: 'Panel Web Enterprise', detalle: 'Validó y cerró el último inventario general de 30 SKUs. Generó 5 solicitudes de reposición.', estado: 'VERIFICADO' },
  { id: 'LOG-702', timestamp: '23/11/2026 09:35:20', relativo: 'Datos de ejemplo', empleado: 'Encargado Tienda Costanera', rol: 'ENCARGADO_TIENDA', avatar: 'EC', color: 'from-emerald-600 to-teal-500', tipo_gestion: 'Conteo Físico en Góndola', sucursal: 'Sucursal Costanera Center', terminal: 'App Móvil Tienda', detalle: 'Conteo confirmado en Balón de Fútbol N°5 FIFA Quality Pro (FB-001): 0 unidades en góndola.', estado: 'VERIFICADO' },
  { id: 'LOG-703', timestamp: '23/11/2026 09:30:10', relativo: 'Datos de ejemplo', empleado: 'Administrador TI / Datos', rol: 'ADMIN_TI', avatar: 'AT', color: 'from-purple-600 to-indigo-500', tipo_gestion: 'Ingesta Masiva CSV', sucursal: 'Sucursal Parque Arauco', terminal: 'Servidor Ingesta Bodega', detalle: 'Sincronizó planilla CSV de bodega con actualización de existencias.', estado: 'EXITOSO' },
]

export const INITIAL_BATCH_ROWS: BatchAuditRow[] = [
  { id: 'LT-2026-1122-04', date: '22/11/2026 08:30', source: 'SAP Business One', records: '12.458', status: 'Validado', tone: 'success' },
  { id: 'LT-2026-1122-03', date: '22/11/2026 18:12', source: 'stock_semanal_costanera.csv', records: '4.862', status: 'Validado con alertas', tone: 'warning' },
  { id: 'LT-2026-1121-02', date: '21/11/2026 08:30', source: 'SAP Business One', records: '12.391', status: 'Validado', tone: 'success' },
]

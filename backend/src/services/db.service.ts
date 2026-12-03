import crypto from 'node:crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { config, isValidSupabaseServiceKey } from '../config/env.js';
import {
  AuditLotRow,
  BranchSummary,
  Disciplina,
  EmployeeAuditEntry,
  HttpError,
  IngestionRow,
  PersistenceMode,
  ProductCategory,
  ReplenishmentOrder,
  StoreInventory,
} from '../types/index.js';

export const MARATHON_CADENA_ID = '11111111-1111-1111-1111-111111111111';
export const SPARTA_CADENA_ID = '11111111-1111-1111-1111-111111111112';

const MAX_MEMORY_AUDITS = 500;
const MAX_MEMORY_LOTS = 200;
const BATCH_CHUNK_SIZE = 100;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface BranchInfo {
  id: string;
  cadena_id: string;
  codigo: string;
  nombre: string;
  lead_time_dias: number;
}

export interface PersistedJobSnapshot {
  id: string;
  cadena_id: string;
  tipo: 'INGESTA_MASIVA';
  estado: 'PENDIENTE' | 'EN_PROCESO' | 'COMPLETADO' | 'PARCIAL' | 'FALLIDO';
  progreso: number;
  totalRegistros: number;
  registrosProcesados: number;
  creadoEn: string;
  finalizadoEn?: string;
  error?: string;
}

function inferCategory(nombre: string): ProductCategory {
  const lower = nombre.toLowerCase();
  if (
    lower.includes('zapat') ||
    lower.includes('vaporfly') ||
    lower.includes('mercurial') ||
    lower.includes('metcon') ||
    lower.includes('nimbus') ||
    lower.includes('flyknit')
  ) {
    return 'Calzado';
  }
  if (
    lower.includes('polera') ||
    lower.includes('camiseta') ||
    lower.includes('short') ||
    lower.includes('cortaviento') ||
    lower.includes('calza') ||
    lower.includes('medias') ||
    lower.includes('top')
  ) {
    return 'Ropa';
  }
  return 'Accesorios';
}

function computeAlertLevel(
  stockActual: number,
  stockMinimo: number,
  stockSeguridad: number
): 'CRITICO' | 'PREVENTIVO' | 'OPTIMO' | 'SOBRESTOCK' {
  if (stockActual === 0 || stockActual <= Math.ceil(stockMinimo * 0.5)) return 'CRITICO';
  if (stockActual <= stockMinimo || stockActual <= stockMinimo + Math.floor(stockSeguridad * 0.3)) {
    return 'PREVENTIVO';
  }
  if (stockMinimo > 0 && stockActual > stockMinimo * 2.5) return 'SOBRESTOCK';
  return 'OPTIMO';
}

// Alineado 1:1 con migraciones 03..06 de Supabase PostgreSQL
const BRANCHES_SEED: BranchInfo[] = [
  { id: '22222222-2222-2222-2222-222222222201', cadena_id: MARATHON_CADENA_ID, codigo: 'SUC-01', nombre: 'Sucursal Costanera Center', lead_time_dias: 2 },
  { id: '22222222-2222-2222-2222-222222222202', cadena_id: MARATHON_CADENA_ID, codigo: 'SUC-02', nombre: 'Sucursal Parque Arauco', lead_time_dias: 3 },
  { id: '22222222-2222-2222-2222-222222222203', cadena_id: MARATHON_CADENA_ID, codigo: 'SUC-03', nombre: 'Sucursal Plaza Vespucio', lead_time_dias: 4 },
  { id: '22222222-2222-2222-2222-222222222211', cadena_id: SPARTA_CADENA_ID, codigo: 'SPA-01', nombre: 'Sparta Mall Sport', lead_time_dias: 2 },
  { id: '22222222-2222-2222-2222-222222222212', cadena_id: SPARTA_CADENA_ID, codigo: 'SPA-02', nombre: 'Sparta Alto Las Condes', lead_time_dias: 3 },
];

function makeInv(
  cadenaId: string,
  sucCodigo: string,
  skuId: string,
  skuCodigo: string,
  nombre: string,
  tipo: ProductCategory,
  disciplina: Disciplina,
  precio: number,
  stockActual: number,
  stockMinimo: number,
  stockSeguridad: number,
  ventasSem: number,
  confirmado = false,
  auditadoPor?: string,
  fechaConteo?: string
): StoreInventory {
  const branch =
    BRANCHES_SEED.find((b) => b.cadena_id === cadenaId && b.codigo === sucCodigo) ||
    BRANCHES_SEED.find((b) => b.cadena_id === cadenaId) ||
    BRANCHES_SEED[0];

  return {
    id: `inv-${cadenaId.slice(-4)}-${branch.codigo}-${skuCodigo}`,
    cadena_id: cadenaId,
    sucursal_id: branch.id,
    sucursal_codigo: branch.codigo,
    sucursal_nombre: branch.nombre,
    sku_id: skuId,
    sku_codigo: skuCodigo,
    nombre,
    tipo,
    disciplina,
    precio,
    stock_actual: stockActual,
    stock_minimo: stockMinimo,
    stock_seguridad: stockSeguridad,
    stock_transito: 0,
    ventas_semanales_base: ventasSem,
    estado_alerta: computeAlertLevel(stockActual, stockMinimo, stockSeguridad),
    lead_time_dias: branch.lead_time_dias,
    conteo_confirmado: confirmado,
    auditado_por: auditadoPor,
    fecha_conteo: fechaConteo,
    canal_ingesta: 'Modo Demostración',
  };
}

function createInitialMemoryState() {
  return {
    branches: [...BRANCHES_SEED],
    inventory: [
      // === MARATHON SPORTS CHILE (30 SKUs: 10 Futbol, 10 Running, 10 Fitness) ===
      makeInv(MARATHON_CADENA_ID, 'SUC-02', '44444444-4444-4444-4444-444444444403', 'FUT-023', 'Balón Torneo Pro Match N°5', 'Accesorios', 'FUTBOL', 29990, 12, 18, 6, 15, true, 'Encargado Tienda Parque Arauco', '23 Nov, 09:35'),
      makeInv(MARATHON_CADENA_ID, 'SUC-02', '44444444-4444-4444-4444-444444444405', 'FUT-104', 'Camiseta Local Oficial 2026', 'Ropa', 'FUTBOL', 54990, 45, 20, 5, 22, true, 'Encargado Tienda Parque Arauco', '23 Nov, 09:10'),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444421', 'FB-001', 'Balón de Fútbol N°5 FIFA Quality Pro', 'Accesorios', 'FUTBOL', 29990, 0, 10, 4, 15, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444422', 'FB-002', 'Zapatilla Fútbol Sala Predator Edge', 'Calzado', 'FUTBOL', 69990, 5, 20, 6, 14, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444423', 'FB-003', 'Canillera Pro Fibra de Carbono con Tobillera', 'Accesorios', 'FUTBOL', 14990, 8, 25, 5, 11, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444424', 'FB-004', 'Short Deportivo Fútbol Dri-FIT Pro L', 'Ropa', 'FUTBOL', 19990, 22, 15, 4, 10, true, 'Supervisor de Bodega', '23 Nov, 08:50'),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444425', 'FB-006', 'Guantes de Arquero Uhlsport Soft Grip', 'Accesorios', 'FUTBOL', 32990, 2, 12, 4, 7, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-02', '44444444-4444-4444-4444-444444444426', 'FB-007', 'Zapatos de Fútbol Terreno Firme Mercurial FG', 'Calzado', 'FUTBOL', 89990, 4, 15, 5, 12, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444427', 'FB-008', 'Medias Técnicas de Fútbol Antideslizantes', 'Ropa', 'FUTBOL', 7990, 45, 20, 5, 25, true, 'Encargado Tienda Costanera', '23 Nov, 09:05'),
      makeInv(MARATHON_CADENA_ID, 'SUC-03', '44444444-4444-4444-4444-444444444428', 'FB-009', 'Cortavientos de Entrenamiento Fútbol Shield', 'Ropa', 'FUTBOL', 36990, 14, 18, 4, 8, false),

      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444401', 'RUN-001', 'Nike Vaporfly 3 (Talla 42)', 'Calzado', 'RUNNING', 189990, 3, 8, 5, 20, true, 'Encargado Tienda Costanera', '23 Nov, 09:30'),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444402', 'RUN-008', 'Cortaviento Trail Shield', 'Ropa', 'RUNNING', 49990, 6, 12, 4, 14, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444429', 'RN-011', 'Zapatilla Running Pro Flyknit', 'Calzado', 'RUNNING', 89990, 38, 20, 6, 18, true, 'Encargado Tienda Costanera', '23 Nov, 09:30'),
      makeInv(MARATHON_CADENA_ID, 'SUC-02', '44444444-4444-4444-4444-444444444430', 'RN-012', 'Zapatilla Running Asics Gel-Nimbus 25', 'Calzado', 'RUNNING', 129990, 4, 18, 5, 9, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444431', 'RN-013', 'Mochila Técnica Trail Running 30 L', 'Accesorios', 'RUNNING', 34990, 54, 10, 3, 6, true, 'Administrador TI / Datos', '23 Nov, 09:15'),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444432', 'RN-015', 'Reloj Deportivo GPS Pulsómetro Pro', 'Accesorios', 'RUNNING', 179990, 5, 10, 3, 5, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444433', 'RN-016', 'Polera Técnica Transpirable Running Breeze', 'Ropa', 'RUNNING', 18990, 26, 15, 4, 14, true, 'Encargado Tienda Costanera', '23 Nov, 09:22'),
      makeInv(MARATHON_CADENA_ID, 'SUC-03', '44444444-4444-4444-4444-444444444434', 'RN-017', 'Calzas Compresión Running Pro', 'Ropa', 'RUNNING', 27990, 11, 15, 4, 10, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-02', '44444444-4444-4444-4444-444444444435', 'RN-018', 'Zapatilla Trail Running All-Terrain Grip', 'Calzado', 'RUNNING', 94990, 0, 12, 4, 7, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444436', 'RN-019', 'Cinturón de Hidratación con Caramañola', 'Accesorios', 'RUNNING', 15990, 30, 12, 4, 11, true, 'Encargado Tienda Costanera', '23 Nov, 09:12'),

      makeInv(MARATHON_CADENA_ID, 'SUC-03', '44444444-4444-4444-4444-444444444404', 'FIT-012', 'Polera Compresión Dry-Fit', 'Ropa', 'FITNESS', 24990, 18, 20, 5, 12, true, 'Encargado Tienda Plaza Vespucio', '23 Nov, 09:40'),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444437', 'FT-021', 'Polera Térmica Compression M', 'Ropa', 'FITNESS', 24990, 6, 15, 4, 12, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-03', '44444444-4444-4444-4444-444444444438', 'FT-022', 'Mancuerna Hexagonal Engomada 10kg Par', 'Accesorios', 'FITNESS', 34990, 3, 15, 4, 7, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-03', '44444444-4444-4444-4444-444444444439', 'FT-023', 'Colchoneta Yoga Mat Antideslizante 6mm', 'Accesorios', 'FITNESS', 16990, 28, 25, 5, 14, true, 'Supervisor de Bodega', '23 Nov, 09:00'),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444440', 'FT-024', 'Proteína Whey Isolate 2kg Chocolate', 'Accesorios', 'FITNESS', 45990, 7, 30, 8, 16, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-02', '44444444-4444-4444-4444-444444444441', 'FT-025', 'Set Bandas Elásticas de Resistencia x5', 'Accesorios', 'FITNESS', 12990, 42, 20, 5, 15, true, 'Analista de Abastecimiento', '23 Nov, 08:55'),
      makeInv(MARATHON_CADENA_ID, 'SUC-03', '44444444-4444-4444-4444-444444444442', 'FT-026', 'Kettlebell Ruso Hierro Fundido 16kg', 'Accesorios', 'FITNESS', 29990, 0, 12, 4, 6, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444443', 'FT-027', 'Zapatilla Training Crossfit Metcon Pro', 'Calzado', 'FITNESS', 84990, 14, 18, 5, 11, false),
      makeInv(MARATHON_CADENA_ID, 'SUC-02', '44444444-4444-4444-4444-444444444444', 'FT-028', 'Cuerda de Saltar Alta Velocidad Speed Rope', 'Accesorios', 'FITNESS', 9990, 35, 15, 4, 13, true, 'Encargado Tienda Parque Arauco', '23 Nov, 08:40'),
      makeInv(MARATHON_CADENA_ID, 'SUC-01', '44444444-4444-4444-4444-444444444445', 'FT-029', 'Top Deportivo Soporte Alto Fitness Mujer', 'Ropa', 'FITNESS', 22990, 16, 15, 4, 10, true, 'Gerencia de Operaciones', '23 Nov, 08:30'),

      // === SPARTA DEPORTES (6 SKUs — paridad 1:1 con migracion 06) ===
      makeInv(SPARTA_CADENA_ID, 'SPA-01', '44444444-4444-4444-4444-444444444411', 'SPA-001', 'Zapatilla New Balance FuelCell Rebel v4', 'Calzado', 'RUNNING', 139990, 2, 12, 4, 16, true, 'Gerencia Sparta', '23 Nov, 09:15'),
      makeInv(SPARTA_CADENA_ID, 'SPA-01', '44444444-4444-4444-4444-444444444412', 'SPA-002', 'Raqueta Tenis Wilson Blade 98', 'Accesorios', 'FITNESS', 219990, 0, 6, 2, 5, false),
      makeInv(SPARTA_CADENA_ID, 'SPA-02', '44444444-4444-4444-4444-444444444413', 'SPA-003', 'Balón Fútbol Puma Orbita LaLiga', 'Accesorios', 'FUTBOL', 34990, 9, 18, 5, 12, false),
      makeInv(SPARTA_CADENA_ID, 'SPA-02', '44444444-4444-4444-4444-444444444414', 'SPA-004', 'Polera Técnica Sparta Pro Run', 'Ropa', 'RUNNING', 22990, 31, 15, 4, 11, true, 'Gerencia Sparta', '23 Nov, 08:40'),
      makeInv(SPARTA_CADENA_ID, 'SPA-01', '44444444-4444-4444-4444-444444444415', 'SPA-005', 'Bicicleta Estática Spinning Pro S2', 'Accesorios', 'FITNESS', 349990, 1, 5, 2, 3, false),
      makeInv(SPARTA_CADENA_ID, 'SPA-02', '44444444-4444-4444-4444-444444444416', 'SPA-006', 'Zapatilla Trail Hoka Speedgoat 6', 'Calzado', 'RUNNING', 164990, 19, 12, 4, 10, true, 'Gerencia Sparta', '23 Nov, 09:00'),
    ],
    orders: [
      {
        id: '55555555-5555-5555-5555-555555555501',
        cadena_id: MARATHON_CADENA_ID,
        sucursal_id: '22222222-2222-2222-2222-222222222201',
        sucursal_codigo: 'SUC-01',
        sucursal_nombre: 'Sucursal Costanera Center',
        sku_id: '44444444-4444-4444-4444-444444444401',
        sku_codigo: 'RUN-001',
        nombre_producto: 'Nike Vaporfly 3 (Talla 42)',
        tipo: 'Calzado',
        disciplina: 'RUNNING',
        stock_actual: 3,
        stock_minimo: 8,
        cantidad_sugerida: 25,
        fecha_pedido_sugerida: '2026-11-26',
        estado: 'PENDIENTE',
        lead_time_dias: 2,
        confidence_score: 94,
        evento_estacional: '+35% por Maratón de Santiago',
        formula_desglose: { demanda_esperada: 28, stock_seguridad: 5, stock_actual: 3, stock_transito: 0 },
      },
      {
        id: '55555555-5555-5555-5555-555555555502',
        cadena_id: MARATHON_CADENA_ID,
        sucursal_id: '22222222-2222-2222-2222-222222222201',
        sucursal_codigo: 'SUC-01',
        sucursal_nombre: 'Sucursal Costanera Center',
        sku_id: '44444444-4444-4444-4444-444444444402',
        sku_codigo: 'RUN-008',
        nombre_producto: 'Cortaviento Trail Shield',
        tipo: 'Ropa',
        disciplina: 'RUNNING',
        stock_actual: 6,
        stock_minimo: 12,
        cantidad_sugerida: 18,
        fecha_pedido_sugerida: '2026-11-27',
        estado: 'PENDIENTE',
        lead_time_dias: 2,
        confidence_score: 91,
        evento_estacional: 'Pico estacional calzado y abrigo',
        formula_desglose: { demanda_esperada: 20, stock_seguridad: 4, stock_actual: 6, stock_transito: 0 },
      },
      {
        id: '55555555-5555-5555-5555-555555555503',
        cadena_id: MARATHON_CADENA_ID,
        sucursal_id: '22222222-2222-2222-2222-222222222202',
        sucursal_codigo: 'SUC-02',
        sucursal_nombre: 'Sucursal Parque Arauco',
        sku_id: '44444444-4444-4444-4444-444444444403',
        sku_codigo: 'FUT-023',
        nombre_producto: 'Balón Torneo Pro Match N°5',
        tipo: 'Accesorios',
        disciplina: 'FUTBOL',
        stock_actual: 12,
        stock_minimo: 18,
        cantidad_sugerida: 28,
        fecha_pedido_sugerida: '2026-11-30',
        estado: 'PENDIENTE',
        lead_time_dias: 3,
        confidence_score: 87,
        evento_estacional: 'Inicio Torneo Nacional 2026',
        formula_desglose: { demanda_esperada: 34, stock_seguridad: 6, stock_actual: 12, stock_transito: 0 },
      },
      {
        id: '55555555-5555-5555-5555-555555555504',
        cadena_id: MARATHON_CADENA_ID,
        sucursal_id: '22222222-2222-2222-2222-222222222201',
        sucursal_codigo: 'SUC-01',
        sucursal_nombre: 'Sucursal Costanera Center',
        sku_id: '44444444-4444-4444-4444-444444444421',
        sku_codigo: 'FB-001',
        nombre_producto: 'Balón de Fútbol N°5 FIFA Quality Pro',
        tipo: 'Accesorios',
        disciplina: 'FUTBOL',
        stock_actual: 0,
        stock_minimo: 10,
        cantidad_sugerida: 60,
        fecha_pedido_sugerida: '2026-11-25',
        estado: 'PENDIENTE',
        lead_time_dias: 2,
        confidence_score: 93,
        evento_estacional: 'Quiebre crítico balón torneo',
        formula_desglose: { demanda_esperada: 56, stock_seguridad: 4, stock_actual: 0, stock_transito: 0 },
      },
      {
        id: '55555555-5555-5555-5555-555555555505',
        cadena_id: MARATHON_CADENA_ID,
        sucursal_id: '22222222-2222-2222-2222-222222222203',
        sucursal_codigo: 'SUC-03',
        sucursal_nombre: 'Sucursal Plaza Vespucio',
        sku_id: '44444444-4444-4444-4444-444444444442',
        sku_codigo: 'FT-026',
        nombre_producto: 'Kettlebell Ruso Hierro Fundido 16kg',
        tipo: 'Accesorios',
        disciplina: 'FITNESS',
        stock_actual: 0,
        stock_minimo: 12,
        cantidad_sugerida: 35,
        fecha_pedido_sugerida: '2026-11-28',
        estado: 'PENDIENTE',
        lead_time_dias: 4,
        confidence_score: 89,
        evento_estacional: 'Campaña Verano Gimnasios',
        formula_desglose: { demanda_esperada: 31, stock_seguridad: 4, stock_actual: 0, stock_transito: 0 },
      },
      {
        id: '55555555-5555-5555-5555-555555555511',
        cadena_id: SPARTA_CADENA_ID,
        sucursal_id: '22222222-2222-2222-2222-222222222211',
        sucursal_codigo: 'SPA-01',
        sucursal_nombre: 'Sparta Mall Sport',
        sku_id: '44444444-4444-4444-4444-444444444411',
        sku_codigo: 'SPA-001',
        nombre_producto: 'Zapatilla New Balance FuelCell Rebel v4',
        tipo: 'Calzado',
        disciplina: 'RUNNING',
        stock_actual: 2,
        stock_minimo: 12,
        cantidad_sugerida: 24,
        fecha_pedido_sugerida: '2026-11-26',
        estado: 'PENDIENTE',
        lead_time_dias: 2,
        confidence_score: 93,
        evento_estacional: '+35% Temporada Running',
        formula_desglose: { demanda_esperada: 22, stock_seguridad: 4, stock_actual: 2, stock_transito: 0 },
      },
      {
        id: '55555555-5555-5555-5555-555555555512',
        cadena_id: SPARTA_CADENA_ID,
        sucursal_id: '22222222-2222-2222-2222-222222222211',
        sucursal_codigo: 'SPA-01',
        sucursal_nombre: 'Sparta Mall Sport',
        sku_id: '44444444-4444-4444-4444-444444444412',
        sku_codigo: 'SPA-002',
        nombre_producto: 'Raqueta Tenis Wilson Blade 98',
        tipo: 'Accesorios',
        disciplina: 'FITNESS',
        stock_actual: 0,
        stock_minimo: 6,
        cantidad_sugerida: 10,
        fecha_pedido_sugerida: '2026-11-27',
        estado: 'PENDIENTE',
        lead_time_dias: 2,
        confidence_score: 88,
        evento_estacional: 'Torneo Clubes Santiago',
        formula_desglose: { demanda_esperada: 8, stock_seguridad: 2, stock_actual: 0, stock_transito: 0 },
      },
    ] as ReplenishmentOrder[],
    auditLots: [
      { id: 'LT-2026-1122-04', cadena_id: MARATHON_CADENA_ID, date: '22/11/2026 08:30', source: 'SAP Business One', records: '12.458', status: 'Validado', tone: 'success' },
      { id: 'LT-2026-1122-03', cadena_id: MARATHON_CADENA_ID, date: '22/11/2026 18:12', source: 'stock_semanal_costanera.csv', records: '4.862', status: 'Validado con alertas', tone: 'warning' },
      { id: 'LT-2026-1121-02', cadena_id: MARATHON_CADENA_ID, date: '21/11/2026 08:30', source: 'SAP Business One', records: '12.391', status: 'Validado', tone: 'success' },
      { id: 'SPA-LT-2026-01', cadena_id: SPARTA_CADENA_ID, date: '22/11/2026 09:00', source: 'Oracle Retail Sparta', records: '6.240', status: 'Validado', tone: 'success' },
    ] as AuditLotRow[],
    employeeAudits: [
      {
        id: 'LOG-701',
        cadena_id: MARATHON_CADENA_ID,
        timestamp: '23/11/2026 09:42:15',
        relativo: 'Sincronizado',
        empleado: 'Gerencia de Operaciones',
        rol: 'GERENTE_OPERACIONES',
        avatar: 'GO',
        color: 'from-blue-600 to-sky-500',
        tipo_gestion: 'Cierre de Inventario General',
        sucursal: 'Sucursal Costanera Center',
        terminal: 'Panel Web Enterprise',
        detalle: 'Validó y cerró el último inventario general de 30 SKUs. Generó 5 solicitudes de reposición.',
        estado: 'VERIFICADO',
      },
      {
        id: 'LOG-702',
        cadena_id: MARATHON_CADENA_ID,
        timestamp: '23/11/2026 09:35:20',
        relativo: 'Sincronizado',
        empleado: 'Encargado Tienda Costanera',
        rol: 'ENCARGADO_TIENDA',
        avatar: 'ET',
        color: 'from-emerald-600 to-teal-500',
        tipo_gestion: 'Conteo Físico en Góndola',
        sucursal: 'Sucursal Costanera Center',
        terminal: 'App Móvil Tienda',
        detalle: 'Conteo confirmado en Balón de Fútbol N°5 FIFA Quality Pro (FB-001): 0 unidades en góndola.',
        estado: 'VERIFICADO',
      },
      {
        id: 'LOG-703',
        cadena_id: MARATHON_CADENA_ID,
        timestamp: '23/11/2026 09:30:10',
        relativo: 'Sincronizado',
        empleado: 'Administrador TI / Datos',
        rol: 'ADMIN_TI',
        avatar: 'AT',
        color: 'from-purple-600 to-indigo-500',
        tipo_gestion: 'Ingesta Masiva CSV',
        sucursal: 'Sucursal Parque Arauco',
        terminal: 'Servidor Ingesta Bodega',
        detalle: 'Sincronizó planilla CSV de bodega con actualización de existencias.',
        estado: 'EXITOSO',
      },
      {
        id: 'SPA-LOG-01',
        cadena_id: SPARTA_CADENA_ID,
        timestamp: '23/11/2026 09:15:00',
        relativo: 'Sincronizado',
        empleado: 'Gerencia Sparta',
        rol: 'GERENTE_OPERACIONES',
        avatar: 'GS',
        color: 'from-emerald-600 to-teal-500',
        tipo_gestion: 'Auditoría Mall Sport',
        sucursal: 'Sparta Mall Sport',
        terminal: 'Panel Gerencial Web',
        detalle: 'Revisión inicial de stock crítico para New Balance FuelCell y Wilson Blade.',
        estado: 'VERIFICADO',
      },
    ] as EmployeeAuditEntry[],
  };
}

interface SupabaseSkuJoin {
  sku_codigo?: string;
  nombre?: string;
  disciplina?: string;
  precio_venta?: number | string;
}

interface SupabaseBranchJoin {
  codigo?: string;
  nombre?: string;
  lead_time_dias?: number | string;
}

interface SupabaseInventoryRow {
  id: string;
  cadena_id: string;
  sucursal_id: string;
  sku_id: string;
  stock_actual?: number | string | null;
  stock_minimo?: number | string | null;
  stock_seguridad?: number | string | null;
  stock_transito?: number | string | null;
  ultimo_conteo_en?: string | null;
  auditado_por?: string | null;
  productos_sku?: SupabaseSkuJoin | SupabaseSkuJoin[] | null;
  sucursales?: SupabaseBranchJoin | SupabaseBranchJoin[] | null;
}

interface SupabaseOrderRow {
  id: string;
  cadena_id: string;
  sucursal_id: string;
  sku_id: string;
  cantidad_sugerida?: number | string | null;
  cantidad_aprobada?: number | string | null;
  fecha_pedido_sugerida: string;
  estado: ReplenishmentOrder['estado'];
  evento_estacional?: string | null;
  confidence_score?: number | string | null;
  motivo_rechazo?: string | null;
  productos_sku?: SupabaseSkuJoin | SupabaseSkuJoin[] | null;
  sucursales?: SupabaseBranchJoin | SupabaseBranchJoin[] | null;
}

interface SupabaseAuditLotRow {
  lote_codigo: string;
  cadena_id: string;
  origen: string;
  nombre_archivo?: string | null;
  registros_totales?: number | string | null;
  registros_validos?: number | string | null;
  registros_fallidos?: number | string | null;
  estado: string;
  progreso?: number | string | null;
  creado_en: string;
  finalizado_en?: string | null;
}

interface PostgrestLikeError {
  code?: string;
  message?: string;
  details?: string;
}

function mapSupabaseRpcError(err: PostgrestLikeError, fallbackMessage: string): HttpError {
  const code = err.code || '';
  const msg = err.message || fallbackMessage;
  if (code === 'P0002') return new HttpError(404, msg);
  if (code === '23505') return new HttpError(409, msg);
  if (code === '22003') return new HttpError(422, msg);
  if (code === '22023' || code === '22P02') return new HttpError(400, msg);
  return new HttpError(502, `${fallbackMessage}: ${msg}`);
}

/**
 * Servicio unificado de base de datos Multi-Inquilino.
 * El modo de persistencia se decide UNA VEZ al arrancar:
 * - SUPABASE_POSTGRESQL: solo si SUPABASE_URL y una clave de servicio valida estan configuradas.
 * - MEMORIA_DEMO: almacenamiento reactivo en memoria aislado por cadena_id (pruebas o entorno sin clave secreta).
 * En modo SUPABASE_POSTGRESQL, la BD es la unica fuente de verdad (sin mezcla ni fallback silencioso).
 */
class DatabaseService {
  private supabase: SupabaseClient | null = null;
  private mode: PersistenceMode = 'MEMORIA_DEMO';
  private memory = createInitialMemoryState();

  constructor() {
    const isTest = process.env.NODE_ENV === 'test';
    const hasUrl = config.supabase.url.length > 0;
    const hasValidServiceKey = isValidSupabaseServiceKey(config.supabase.serviceRoleKey);

    if (!isTest && hasUrl && hasValidServiceKey) {
      this.supabase = createClient(config.supabase.url, config.supabase.serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
          fetch: (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
            fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(8000) }),
        },
      });
      this.mode = 'SUPABASE_POSTGRESQL';
      console.log('[Database] Modo SUPABASE_POSTGRESQL activo (fuente unica de verdad).');
    } else {
      this.mode = 'MEMORIA_DEMO';
      if (!isTest && hasUrl && !hasValidServiceKey) {
        console.warn(
          '[Database] SUPABASE_SERVICE_ROLE_KEY no es una clave secreta valida (se detecto clave publica o ausente). Operando en modo MEMORIA_DEMO.'
        );
      } else {
        console.log('[Database] Modo MEMORIA_DEMO activo (almacenamiento aislado en memoria).');
      }
    }
  }

  public isSupabaseActive(): boolean {
    return this.mode === 'SUPABASE_POSTGRESQL' && this.supabase !== null;
  }

  public getPersistenceMode(): PersistenceMode {
    return this.mode;
  }

  public resetMemoryForTests(): void {
    if (process.env.NODE_ENV === 'test') {
      this.memory = createInitialMemoryState();
    }
  }

  private matchesBranch(
    item: { sucursal_id: string; sucursal_codigo: string },
    branchFilter?: string
  ): boolean {
    if (!branchFilter || branchFilter.toUpperCase() === 'TODAS') return true;
    return (
      item.sucursal_id === branchFilter ||
      item.sucursal_codigo.toUpperCase() === branchFilter.toUpperCase()
    );
  }

  private mapSupabaseInventoryRow(
    row: SupabaseInventoryRow,
    weeklyAvgMap?: Map<string, number>
  ): StoreInventory {
    const prod = Array.isArray(row.productos_sku) ? row.productos_sku[0] : row.productos_sku;
    const suc = Array.isArray(row.sucursales) ? row.sucursales[0] : row.sucursales;
    const nombre = prod?.nombre || 'SKU sin nombre';
    const stockActual = Number(row.stock_actual ?? 0);
    const stockMinimo = Number(row.stock_minimo ?? 5);
    const stockSeguridad = Number(row.stock_seguridad ?? 3);
    const avgFromSales = weeklyAvgMap?.get(`${row.sucursal_id}:${row.sku_id}`);

    return {
      id: row.id,
      cadena_id: row.cadena_id,
      sucursal_id: row.sucursal_id,
      sucursal_codigo: suc?.codigo || 'SUC-01',
      sucursal_nombre: suc?.nombre || 'Sucursal',
      sku_id: row.sku_id,
      sku_codigo: prod?.sku_codigo || row.sku_id,
      nombre,
      tipo: inferCategory(nombre),
      disciplina: (prod?.disciplina || 'OTRO') as Disciplina,
      precio: Number(prod?.precio_venta ?? 0),
      stock_actual: stockActual,
      stock_minimo: stockMinimo,
      stock_seguridad: stockSeguridad,
      stock_transito: Number(row.stock_transito ?? 0),
      ventas_semanales_base: avgFromSales ?? Math.max(4, Math.round(stockMinimo * 0.75)),
      estado_alerta: computeAlertLevel(stockActual, stockMinimo, stockSeguridad),
      lead_time_dias: Number(suc?.lead_time_dias ?? 3),
      conteo_confirmado: Boolean(row.ultimo_conteo_en),
      fecha_conteo: row.ultimo_conteo_en
        ? new Date(row.ultimo_conteo_en).toLocaleString('es-CL')
        : undefined,
      auditado_por: row.auditado_por || undefined,
      canal_ingesta: 'Supabase PostgreSQL',
    };
  }

  public async getBranches(cadenaId: string): Promise<BranchSummary[]> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('sucursales')
        .select('id, codigo, nombre, lead_time_dias')
        .eq('cadena_id', cadenaId)
        .order('codigo', { ascending: true });

      if (error) {
        throw new HttpError(502, `Error consultando sucursales en Supabase: ${error.message}`);
      }
      return (data || []).map((row) => ({
        id: String(row.id),
        codigo: String(row.codigo),
        nombre: String(row.nombre),
        lead_time_dias: Number(row.lead_time_dias ?? 3),
      }));
    }

    return this.memory.branches
      .filter((b) => b.cadena_id === cadenaId)
      .map(({ id, codigo, nombre, lead_time_dias }) => ({ id, codigo, nombre, lead_time_dias }));
  }

  private async resolveSupabaseBranch(
    cadenaId: string,
    branchRef?: string
  ): Promise<BranchSummary | null> {
    if (!this.supabase) return null;
    const branches = await this.getBranches(cadenaId);
    if (branches.length === 0) return null;
    if (!branchRef || branchRef.toUpperCase() === 'TODAS') {
      return branches[0];
    }
    const found = branches.find(
      (b) => b.id === branchRef || b.codigo.toUpperCase() === branchRef.toUpperCase()
    );
    return found || null;
  }

  /**
   * Obtiene series semanales reales desde ventas_historicas (clave `${sucursal_id}:${sku_id}`).
   */
  public async getWeeklySalesSeries(
    cadenaId: string,
    sucursalFilter?: string
  ): Promise<Map<string, number[]>> {
    const result = new Map<string, number[]>();

    if (this.supabase) {
      let query = this.supabase
        .from('ventas_historicas')
        .select('sucursal_id, sku_id, fecha, unidades')
        .eq('cadena_id', cadenaId)
        .order('fecha', { ascending: true })
        .limit(2500);

      if (sucursalFilter && sucursalFilter.toUpperCase() !== 'TODAS') {
        const branch = await this.resolveSupabaseBranch(cadenaId, sucursalFilter);
        if (!branch) return result;
        query = query.eq('sucursal_id', branch.id);
      }

      const { data, error } = await query;
      if (error) {
        throw new HttpError(502, `Error consultando ventas históricas en Supabase: ${error.message}`);
      }

      // Agrupar por semana ISO (inicio lunes) para cada (sucursal_id, sku_id)
      const grouped = new Map<string, Map<string, number>>();
      for (const row of data || []) {
        const key = `${String(row.sucursal_id)}:${String(row.sku_id)}`;
        const dt = new Date(`${String(row.fecha)}T00:00:00Z`);
        const day = dt.getUTCDay() || 7;
        dt.setUTCDate(dt.getUTCDate() - (day - 1));
        const weekKey = dt.toISOString().slice(0, 10);
        if (!grouped.has(key)) grouped.set(key, new Map());
        const weekMap = grouped.get(key)!;
        weekMap.set(weekKey, (weekMap.get(weekKey) ?? 0) + Number(row.unidades ?? 0));
      }

      for (const [key, weekMap] of grouped.entries()) {
        const sortedWeeks = Array.from(weekMap.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .slice(-8)
          .map(([, units]) => units);
        if (sortedWeeks.length > 0) {
          result.set(key, sortedWeeks);
        }
      }
      return result;
    }

    // Modo MEMORIA_DEMO: construir serie determinista coherente desde ventas_semanales_base
    const items = this.memory.inventory.filter(
      (x) => x.cadena_id === cadenaId && this.matchesBranch(x, sucursalFilter)
    );
    for (const item of items) {
      const base = Math.max(2, item.ventas_semanales_base);
      const series = [0.86, 0.9, 0.94, 0.98, 1.02, 1.06, 1.1, 1.14].map((m) =>
        Math.max(1, Math.round(base * m))
      );
      result.set(`${item.sucursal_id}:${item.sku_id}`, series);
    }
    return result;
  }

  public async getInventory(cadenaId: string, sucursalFilter?: string): Promise<StoreInventory[]> {
    if (this.supabase) {
      let query = this.supabase
        .from('inventario_tienda')
        .select(
          'id, cadena_id, sucursal_id, sku_id, stock_actual, stock_minimo, stock_seguridad, stock_transito, ultimo_conteo_en, auditado_por, productos_sku(sku_codigo, nombre, disciplina, precio_venta), sucursales(codigo, nombre, lead_time_dias)'
        )
        .eq('cadena_id', cadenaId);

      if (sucursalFilter && sucursalFilter.toUpperCase() !== 'TODAS') {
        const branch = await this.resolveSupabaseBranch(cadenaId, sucursalFilter);
        if (!branch) return [];
        query = query.eq('sucursal_id', branch.id);
      }

      const [{ data, error }, salesMap] = await Promise.all([
        query,
        this.getWeeklySalesSeries(cadenaId, sucursalFilter),
      ]);

      if (error) {
        throw new HttpError(502, `Error consultando inventario en Supabase: ${error.message}`);
      }

      const avgMap = new Map<string, number>();
      for (const [k, series] of salesMap.entries()) {
        const avg = Math.round(series.reduce((a, b) => a + b, 0) / series.length);
        avgMap.set(k, Math.max(1, avg));
      }

      const rows = (data || []) as unknown as SupabaseInventoryRow[];
      return rows.map((row) => this.mapSupabaseInventoryRow(row, avgMap));
    }

    return this.memory.inventory.filter(
      (x) => x.cadena_id === cadenaId && this.matchesBranch(x, sucursalFilter)
    );
  }

  public async getStoreInventory(cadenaId: string, sucursalId?: string) {
    const items = await this.getInventory(cadenaId, sucursalId);
    return items.map((x) => ({
      sku: x.sku_codigo,
      sucursalCodigo: x.sucursal_codigo,
      sucursalNombre: x.sucursal_nombre,
      title: x.nombre,
      variant: `${x.disciplina} · Reposición ${x.lead_time_dias}d`,
      stockActual: x.stock_actual,
      stockMinimo: x.stock_minimo,
      etaReposicion: `En ${x.lead_time_dias} días hábiles`,
      level:
        x.estado_alerta === 'CRITICO'
          ? 'critical'
          : x.estado_alerta === 'PREVENTIVO'
          ? 'warning'
          : x.estado_alerta === 'SOBRESTOCK'
          ? 'overstock'
          : 'optimal',
      isCounted: x.conteo_confirmado,
    }));
  }

  private async findSupabaseInventoryTarget(
    cadenaId: string,
    skuCodigo: string,
    sucursalRef?: string
  ): Promise<{ sucursalId: string; skuId: string; precioVenta: number; sucursalNombre: string; nombre: string }> {
    if (!this.supabase) {
      throw new HttpError(500, 'Cliente Supabase no inicializado.');
    }

    const { data: prod, error: prodErr } = await this.supabase
      .from('productos_sku')
      .select('id, nombre, precio_venta')
      .eq('cadena_id', cadenaId)
      .eq('sku_codigo', skuCodigo.toUpperCase())
      .maybeSingle();

    if (prodErr) {
      throw new HttpError(502, `Error buscando SKU en Supabase: ${prodErr.message}`);
    }
    if (!prod?.id) {
      throw new HttpError(404, `SKU ${skuCodigo} no encontrado en el inventario de esta cadena.`);
    }

    if (sucursalRef && sucursalRef.toUpperCase() !== 'TODAS') {
      const branch = await this.resolveSupabaseBranch(cadenaId, sucursalRef);
      if (!branch) {
        throw new HttpError(404, `Sucursal ${sucursalRef} no encontrada en esta cadena.`);
      }
      return {
        sucursalId: branch.id,
        skuId: String(prod.id),
        precioVenta: Number(prod.precio_venta ?? 0),
        sucursalNombre: branch.nombre,
        nombre: String(prod.nombre),
      };
    }

    const { data: invRow, error: invErr } = await this.supabase
      .from('inventario_tienda')
      .select('sucursal_id, sucursales(nombre)')
      .eq('cadena_id', cadenaId)
      .eq('sku_id', prod.id)
      .limit(1)
      .maybeSingle();

    if (invErr) {
      throw new HttpError(502, `Error resolviendo sucursal del SKU en Supabase: ${invErr.message}`);
    }
    if (!invRow?.sucursal_id) {
      throw new HttpError(404, `SKU ${skuCodigo} no tiene registro de inventario en esta cadena.`);
    }

    const sucJoin = Array.isArray(invRow.sucursales) ? invRow.sucursales[0] : invRow.sucursales;
    return {
      sucursalId: String(invRow.sucursal_id),
      skuId: String(prod.id),
      precioVenta: Number(prod.precio_venta ?? 0),
      sucursalNombre: (sucJoin as SupabaseBranchJoin | null)?.nombre || 'Sucursal',
      nombre: String(prod.nombre),
    };
  }

  public async updateStock(
    cadenaId: string,
    skuCodigo: string,
    unitsToDeduct: number,
    sucursalId?: string
  ): Promise<StoreInventory> {
    if (this.supabase) {
      const target = await this.findSupabaseInventoryTarget(cadenaId, skuCodigo, sucursalId);

      const { error: rpcError } = await this.supabase.rpc('fn_registrar_venta_atomica', {
        p_cadena_id: cadenaId,
        p_sucursal_id: target.sucursalId,
        p_sku_id: target.skuId,
        p_unidades: unitsToDeduct,
        p_precio_unitario: target.precioVenta,
      });

      if (rpcError) {
        throw mapSupabaseRpcError(rpcError, 'Error registrando venta en Supabase');
      }

      const { data: fresh, error: freshErr } = await this.supabase
        .from('inventario_tienda')
        .select(
          'id, cadena_id, sucursal_id, sku_id, stock_actual, stock_minimo, stock_seguridad, stock_transito, ultimo_conteo_en, auditado_por, productos_sku(sku_codigo, nombre, disciplina, precio_venta), sucursales(codigo, nombre, lead_time_dias)'
        )
        .eq('cadena_id', cadenaId)
        .eq('sucursal_id', target.sucursalId)
        .eq('sku_id', target.skuId)
        .single();

      if (freshErr || !fresh) {
        throw new HttpError(502, 'Error recuperando inventario actualizado tras la venta.');
      }

      return this.mapSupabaseInventoryRow(fresh as unknown as SupabaseInventoryRow);
    }

    const item = this.memory.inventory.find(
      (x) =>
        x.cadena_id === cadenaId &&
        x.sku_codigo.toUpperCase() === skuCodigo.toUpperCase() &&
        this.matchesBranch(x, sucursalId)
    );

    if (!item) {
      throw new HttpError(404, `SKU ${skuCodigo} no encontrado en el inventario de esta cadena.`);
    }

    if (item.stock_actual < unitsToDeduct) {
      throw new HttpError(
        422,
        `Stock insuficiente: disponible ${item.stock_actual}, solicitado ${unitsToDeduct}.`
      );
    }

    item.stock_actual -= unitsToDeduct;
    item.estado_alerta = computeAlertLevel(item.stock_actual, item.stock_minimo, item.stock_seguridad);
    return item;
  }

  public async adjustStockCount(
    cadenaId: string,
    skuCodigo: string,
    newStock: number,
    sucursalId?: string,
    actorName = 'Encargado de Tienda',
    actorRole = 'ENCARGADO_TIENDA',
    observacion?: string
  ): Promise<StoreInventory> {
    if (this.supabase) {
      const target = await this.findSupabaseInventoryTarget(cadenaId, skuCodigo, sucursalId);

      const { error: rpcError } = await this.supabase.rpc('fn_ajustar_conteo_atomico', {
        p_cadena_id: cadenaId,
        p_sucursal_id: target.sucursalId,
        p_sku_id: target.skuId,
        p_nuevo_stock: Math.max(0, newStock),
        p_auditado_por: actorName,
      });

      if (rpcError) {
        throw mapSupabaseRpcError(rpcError, 'Error ajustando conteo físico en Supabase');
      }

      const { data: fresh, error: freshErr } = await this.supabase
        .from('inventario_tienda')
        .select(
          'id, cadena_id, sucursal_id, sku_id, stock_actual, stock_minimo, stock_seguridad, stock_transito, ultimo_conteo_en, auditado_por, productos_sku(sku_codigo, nombre, disciplina, precio_venta), sucursales(codigo, nombre, lead_time_dias)'
        )
        .eq('cadena_id', cadenaId)
        .eq('sucursal_id', target.sucursalId)
        .eq('sku_id', target.skuId)
        .single();

      if (freshErr || !fresh) {
        throw new HttpError(502, 'Error recuperando inventario actualizado tras conteo físico.');
      }

      const mapped = this.mapSupabaseInventoryRow(fresh as unknown as SupabaseInventoryRow);
      await this.addEmployeeAuditLog(cadenaId, {
        empleado: actorName,
        rol: actorRole,
        tipo_gestion: 'Ajuste Físico en Góndola',
        sucursal: mapped.sucursal_nombre,
        terminal: 'App Móvil Tienda',
        detalle: `Conteo físico confirmado en ${mapped.nombre} (${mapped.sku_codigo}): ${mapped.stock_actual} unidades.${observacion ? ` Obs: ${observacion}` : ''}`,
        estado: 'VERIFICADO',
      });
      return mapped;
    }

    const item = this.memory.inventory.find(
      (x) =>
        x.cadena_id === cadenaId &&
        x.sku_codigo.toUpperCase() === skuCodigo.toUpperCase() &&
        this.matchesBranch(x, sucursalId)
    );

    if (!item) {
      throw new HttpError(404, `SKU ${skuCodigo} no encontrado en esta cadena.`);
    }

    item.stock_actual = Math.max(0, newStock);
    item.conteo_confirmado = true;
    item.auditado_por = actorName;
    item.fecha_conteo = `Hoy, ${new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}`;
    item.estado_alerta = computeAlertLevel(item.stock_actual, item.stock_minimo, item.stock_seguridad);

    await this.addEmployeeAuditLog(cadenaId, {
      empleado: actorName,
      rol: actorRole,
      tipo_gestion: 'Ajuste Físico en Góndola',
      sucursal: item.sucursal_nombre,
      terminal: 'App Móvil Tienda',
      detalle: `Conteo físico confirmado en ${item.nombre} (${item.sku_codigo}): ${item.stock_actual} unidades.${observacion ? ` Obs: ${observacion}` : ''}`,
      estado: 'VERIFICADO',
    });

    return item;
  }

  public async getOrders(
    cadenaId: string,
    estado?: string,
    sucursalFilter?: string
  ): Promise<ReplenishmentOrder[]> {
    if (this.supabase) {
      let query = this.supabase
        .from('ordenes_reposicion')
        .select(
          'id, cadena_id, sucursal_id, sku_id, cantidad_sugerida, cantidad_aprobada, fecha_pedido_sugerida, estado, evento_estacional, confidence_score, motivo_rechazo, productos_sku(sku_codigo, nombre, disciplina), sucursales(codigo, nombre, lead_time_dias)'
        )
        .eq('cadena_id', cadenaId)
        .order('creado_en', { ascending: false });

      if (estado) {
        query = query.eq('estado', estado);
      }

      if (sucursalFilter && sucursalFilter.toUpperCase() !== 'TODAS') {
        const branch = await this.resolveSupabaseBranch(cadenaId, sucursalFilter);
        if (!branch) return [];
        query = query.eq('sucursal_id', branch.id);
      }

      const [{ data, error }, invList] = await Promise.all([
        query,
        this.getInventory(cadenaId, sucursalFilter),
      ]);

      if (error) {
        throw new HttpError(502, `Error consultando órdenes en Supabase: ${error.message}`);
      }

      const invByKey = new Map<string, StoreInventory>();
      for (const inv of invList) {
        invByKey.set(`${inv.sucursal_id}:${inv.sku_id}`, inv);
      }

      const rows = (data || []) as unknown as SupabaseOrderRow[];
      return rows.map((row) => {
        const prod = Array.isArray(row.productos_sku) ? row.productos_sku[0] : row.productos_sku;
        const suc = Array.isArray(row.sucursales) ? row.sucursales[0] : row.sucursales;
        const invMatch = invByKey.get(`${row.sucursal_id}:${row.sku_id}`);
        const skuCode = prod?.sku_codigo || invMatch?.sku_codigo || row.sku_id;
        const nombre = prod?.nombre || invMatch?.nombre || 'Producto';
        const qty = Number(row.cantidad_sugerida ?? 0);
        const stockActual = invMatch?.stock_actual ?? 0;
        const stockMinimo = invMatch?.stock_minimo ?? 10;
        const stockSeguridad = invMatch?.stock_seguridad ?? 4;
        const stockTransito = invMatch?.stock_transito ?? 0;

        return {
          id: row.id,
          cadena_id: row.cadena_id,
          sucursal_id: row.sucursal_id,
          sucursal_codigo: suc?.codigo || invMatch?.sucursal_codigo || 'SUC-01',
          sucursal_nombre: suc?.nombre || invMatch?.sucursal_nombre || 'Sucursal',
          sku_id: row.sku_id,
          sku_codigo: skuCode,
          nombre_producto: nombre,
          tipo: inferCategory(nombre),
          disciplina: (prod?.disciplina || invMatch?.disciplina || 'OTRO') as Disciplina,
          stock_actual: stockActual,
          stock_minimo: stockMinimo,
          cantidad_sugerida: qty,
          cantidad_aprobada:
            row.cantidad_aprobada !== null && row.cantidad_aprobada !== undefined
              ? Number(row.cantidad_aprobada)
              : undefined,
          fecha_pedido_sugerida: row.fecha_pedido_sugerida,
          estado: row.estado,
          lead_time_dias: Number(suc?.lead_time_dias ?? invMatch?.lead_time_dias ?? 3),
          confidence_score: Number(row.confidence_score ?? 92),
          evento_estacional: row.evento_estacional || 'Reposición predictiva',
          motivo_rechazo: row.motivo_rechazo || undefined,
          formula_desglose: {
            demanda_esperada: Math.max(qty, stockActual + qty - stockSeguridad),
            stock_seguridad: stockSeguridad,
            stock_actual: stockActual,
            stock_transito: stockTransito,
          },
        };
      });
    }

    return this.memory.orders.filter(
      (x) =>
        x.cadena_id === cadenaId &&
        (!estado || x.estado === estado) &&
        this.matchesBranch(x, sucursalFilter)
    );
  }

  public async createOrder(
    cadenaId: string,
    params: {
      skuCodigo: string;
      sucursalId?: string;
      cantidadSugerida: number;
      eventoEstacional?: string;
      demandaEsperada?: number;
      confidenceScore?: number;
    }
  ): Promise<ReplenishmentOrder> {
    if (this.supabase) {
      const target = await this.findSupabaseInventoryTarget(
        cadenaId,
        params.skuCodigo,
        params.sucursalId
      );

      // Deduplicacion en BD por (cadena_id, sucursal_id, sku_id, estado=PENDIENTE)
      const { data: existingRows, error: checkErr } = await this.supabase
        .from('ordenes_reposicion')
        .select('id')
        .eq('cadena_id', cadenaId)
        .eq('sucursal_id', target.sucursalId)
        .eq('sku_id', target.skuId)
        .eq('estado', 'PENDIENTE')
        .limit(1);

      if (checkErr) {
        throw new HttpError(502, `Error verificando órdenes pendientes: ${checkErr.message}`);
      }

      if (existingRows && existingRows.length > 0) {
        const orders = await this.getOrders(cadenaId, 'PENDIENTE', target.sucursalId);
        const match = orders.find((o) => o.id === existingRows[0].id);
        if (match) return match;
      }

      const branches = await this.getBranches(cadenaId);
      const branch = branches.find((b) => b.id === target.sucursalId);
      const leadTime = branch?.lead_time_dias ?? 3;
      const fechaPedido = new Date(Date.now() + leadTime * 86400000).toISOString().split('T')[0];
      const orderId = crypto.randomUUID();

      const { error: insertErr } = await this.supabase.from('ordenes_reposicion').insert({
        id: orderId,
        cadena_id: cadenaId,
        sucursal_id: target.sucursalId,
        sku_id: target.skuId,
        cantidad_sugerida: params.cantidadSugerida,
        fecha_pedido_sugerida: fechaPedido,
        estado: 'PENDIENTE',
        evento_estacional: params.eventoEstacional || 'Reposición predictiva',
        confidence_score: params.confidenceScore ?? 91,
      });

      if (insertErr) {
        throw mapSupabaseRpcError(insertErr, 'Error creando orden en Supabase');
      }

      const orders = await this.getOrders(cadenaId, 'PENDIENTE', target.sucursalId);
      const created = orders.find((o) => o.id === orderId);
      if (!created) {
        throw new HttpError(502, 'La orden se insertó pero no pudo ser recuperada desde Supabase.');
      }
      return created;
    }

    const inv = this.memory.inventory.find(
      (x) =>
        x.cadena_id === cadenaId &&
        x.sku_codigo.toUpperCase() === params.skuCodigo.toUpperCase() &&
        this.matchesBranch(x, params.sucursalId)
    );

    if (!inv) {
      throw new HttpError(404, `SKU ${params.skuCodigo} no encontrado en el inventario de esta cadena.`);
    }

    const existing = this.memory.orders.find(
      (o) =>
        o.cadena_id === cadenaId &&
        o.sucursal_id === inv.sucursal_id &&
        o.sku_codigo.toUpperCase() === inv.sku_codigo.toUpperCase() &&
        o.estado === 'PENDIENTE'
    );
    if (existing) return existing;

    const fechaPedido = new Date(Date.now() + inv.lead_time_dias * 86400000)
      .toISOString()
      .split('T')[0];

    const newOrder: ReplenishmentOrder = {
      id: crypto.randomUUID(),
      cadena_id: cadenaId,
      sucursal_id: inv.sucursal_id,
      sucursal_codigo: inv.sucursal_codigo,
      sucursal_nombre: inv.sucursal_nombre,
      sku_id: inv.sku_id,
      sku_codigo: inv.sku_codigo,
      nombre_producto: inv.nombre,
      tipo: inv.tipo,
      disciplina: inv.disciplina,
      stock_actual: inv.stock_actual,
      stock_minimo: inv.stock_minimo,
      cantidad_sugerida: params.cantidadSugerida,
      fecha_pedido_sugerida: fechaPedido,
      estado: 'PENDIENTE',
      lead_time_dias: inv.lead_time_dias,
      confidence_score: params.confidenceScore ?? 91,
      evento_estacional: params.eventoEstacional || 'Reposición predictiva',
      formula_desglose: {
        demanda_esperada: params.demandaEsperada ?? params.cantidadSugerida,
        stock_seguridad: inv.stock_seguridad,
        stock_actual: inv.stock_actual,
        stock_transito: inv.stock_transito,
      },
    };

    this.memory.orders.unshift(newOrder);
    return newOrder;
  }

  public async resolveOrder(
    cadenaId: string,
    orderId: string,
    status: 'APROBADA' | 'RECHAZADA',
    approvedQty?: number,
    approverName = 'Gerencia de Operaciones',
    approverEmail?: string,
    approverRole = 'GERENTE_OPERACIONES',
    motivoRechazo?: string
  ): Promise<ReplenishmentOrder> {
    if (this.supabase) {
      if (!UUID_REGEX.test(orderId)) {
        throw new HttpError(404, `Orden ${orderId} no encontrada para esta cadena.`);
      }

      const { error: rpcError } = await this.supabase.rpc('fn_resolver_orden_v2', {
        p_cadena_id: cadenaId,
        p_orden_id: orderId,
        p_estado: status,
        p_cantidad_aprobada: status === 'APROBADA' ? approvedQty ?? null : null,
        p_aprobado_por_email: approverEmail ?? null,
        p_motivo_rechazo: status === 'RECHAZADA' ? motivoRechazo ?? null : null,
      });

      if (rpcError) {
        throw mapSupabaseRpcError(rpcError, 'Error resolviendo orden en Supabase');
      }

      const orders = await this.getOrders(cadenaId);
      const updated = orders.find((o) => o.id === orderId);
      if (!updated) {
        throw new HttpError(404, `Orden ${orderId} no encontrada tras actualización.`);
      }

      await this.addEmployeeAuditLog(cadenaId, {
        empleado: approverName,
        rol: approverRole,
        tipo_gestion: status === 'APROBADA' ? 'Aprobación de Orden' : 'Rechazo de Orden',
        sucursal: updated.sucursal_nombre,
        terminal: 'Panel Gerencial Web',
        detalle: `${status === 'APROBADA' ? 'Aprobó' : 'Rechazó'} orden ${updated.id} (${updated.sku_codigo} · ${updated.cantidad_aprobada ?? updated.cantidad_sugerida} u.).${motivoRechazo ? ` Motivo: ${motivoRechazo}` : ''}`,
        estado: status === 'APROBADA' ? 'APROBADO' : 'RECHAZADO',
      });

      return updated;
    }

    const order = this.memory.orders.find(
      (x) => x.cadena_id === cadenaId && x.id === orderId
    );
    if (!order) {
      throw new HttpError(404, `Orden ${orderId} no encontrada para esta cadena.`);
    }

    if (order.estado !== 'PENDIENTE') {
      throw new HttpError(
        409,
        `La orden ${order.id} ya fue resuelta previamente con estado ${order.estado}.`
      );
    }

    order.estado = status;
    if (status === 'APROBADA') {
      order.cantidad_aprobada = approvedQty ?? order.cantidad_sugerida;
      const inv = this.memory.inventory.find(
        (x) =>
          x.cadena_id === cadenaId &&
          x.sucursal_id === order.sucursal_id &&
          x.sku_codigo === order.sku_codigo
      );
      if (inv) inv.stock_transito += order.cantidad_aprobada;
    } else if (motivoRechazo) {
      order.motivo_rechazo = motivoRechazo;
    }

    await this.addEmployeeAuditLog(cadenaId, {
      empleado: approverName,
      rol: approverRole,
      tipo_gestion: status === 'APROBADA' ? 'Aprobación de Orden' : 'Rechazo de Orden',
      sucursal: order.sucursal_nombre,
      terminal: 'Panel Gerencial Web',
      detalle: `${status === 'APROBADA' ? 'Aprobó' : 'Rechazó'} orden ${order.id} (${order.sku_codigo} · ${order.cantidad_aprobada ?? order.cantidad_sugerida} u.).${motivoRechazo ? ` Motivo: ${motivoRechazo}` : ''}`,
      estado: status === 'APROBADA' ? 'APROBADO' : 'RECHAZADO',
    });

    return order;
  }

  public async getAuditLots(cadenaId: string): Promise<AuditLotRow[]> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('lotes_ingesta')
        .select(
          'lote_codigo, cadena_id, origen, nombre_archivo, registros_totales, registros_fallidos, estado, creado_en'
        )
        .eq('cadena_id', cadenaId)
        .order('creado_en', { ascending: false })
        .limit(30);

      if (error) {
        throw new HttpError(502, `Error consultando auditoría de lotes en Supabase: ${error.message}`);
      }

      const rows = (data || []) as unknown as SupabaseAuditLotRow[];
      return rows.map((row) => ({
        id: row.lote_codigo,
        cadena_id: row.cadena_id,
        date: new Date(row.creado_en).toLocaleString('es-CL'),
        source: row.nombre_archivo || row.origen || 'Lote de ingesta',
        records: Number(row.registros_totales ?? 0).toLocaleString('es-CL'),
        status:
          row.estado === 'VALIDADO_CON_ALERTAS'
            ? 'Validado con alertas'
            : row.estado === 'FALLIDO'
            ? 'Fallido'
            : row.estado === 'PROCESANDO'
            ? 'Procesando'
            : 'Validado',
        tone:
          row.estado === 'FALLIDO'
            ? 'critical'
            : Number(row.registros_fallidos ?? 0) > 0 || row.estado === 'VALIDADO_CON_ALERTAS'
            ? 'warning'
            : 'success',
      }));
    }

    return this.memory.auditLots.filter((l) => l.cadena_id === cadenaId);
  }

  public async registerPendingIngestionLot(
    cadenaId: string,
    lotCode: string,
    source: string,
    totalRows: number
  ): Promise<void> {
    if (!this.supabase) return;
    const { error } = await this.supabase.from('lotes_ingesta').upsert(
      {
        cadena_id: cadenaId,
        lote_codigo: lotCode,
        origen: source.toLowerCase().includes('api') ? 'API_ERP' : 'CSV_MANUAL',
        nombre_archivo: source,
        registros_totales: totalRows,
        registros_validos: 0,
        registros_fallidos: 0,
        estado: 'PROCESANDO',
        progreso: 10,
      },
      { onConflict: 'lote_codigo' }
    );
    if (error) {
      throw new HttpError(502, `Error registrando lote en proceso en Supabase: ${error.message}`);
    }
  }

  public async getPersistedJobStatus(
    jobId: string,
    cadenaId: string
  ): Promise<PersistedJobSnapshot | null> {
    if (!this.supabase) return null;
    const { data, error } = await this.supabase
      .from('lotes_ingesta')
      .select(
        'lote_codigo, cadena_id, registros_totales, registros_validos, registros_fallidos, estado, progreso, creado_en, finalizado_en'
      )
      .eq('lote_codigo', jobId)
      .eq('cadena_id', cadenaId)
      .maybeSingle();

    if (error) {
      throw new HttpError(502, `Error consultando estado del trabajo en Supabase: ${error.message}`);
    }
    if (!data) return null;

    const estadoMap: Record<string, PersistedJobSnapshot['estado']> = {
      PROCESANDO: 'EN_PROCESO',
      VALIDADO: 'COMPLETADO',
      VALIDADO_CON_ALERTAS: 'PARCIAL',
      FALLIDO: 'FALLIDO',
    };

    return {
      id: String(data.lote_codigo),
      cadena_id: String(data.cadena_id),
      tipo: 'INGESTA_MASIVA',
      estado: estadoMap[String(data.estado)] || 'COMPLETADO',
      progreso: Number(data.progreso ?? (data.estado === 'PROCESANDO' ? 50 : 100)),
      totalRegistros: Number(data.registros_totales ?? 0),
      registrosProcesados: Number(data.registros_validos ?? 0),
      creadoEn: String(data.creado_en),
      finalizadoEn: data.finalizado_en ? String(data.finalizado_en) : undefined,
    };
  }

  public async saveIngestionBatch(
    cadenaId: string,
    lotCode: string,
    source: string,
    rows: IngestionRow[],
    errors: { row: number; error: string }[] = []
  ): Promise<{ processed: number; failed: number; estado: 'VALIDADO' | 'VALIDADO_CON_ALERTAS' | 'FALLIDO' }> {
    if (this.supabase) {
      const branches = await this.getBranches(cadenaId);
      const branchByCode = new Map(branches.map((b) => [b.codigo.toUpperCase(), b]));
      const persistenceErrors = [...errors];
      let persistedCount = 0;

      // Procesar TODOS los registros por bloques de 100 (sin truncar a 50)
      for (let offset = 0; offset < rows.length; offset += BATCH_CHUNK_SIZE) {
        const chunk = rows.slice(offset, offset + BATCH_CHUNK_SIZE);

        // Deduplicar SKUs dentro del bloque para upsert limpio
        const uniqueSkuMap = new Map<string, IngestionRow>();
        for (const r of chunk) {
          uniqueSkuMap.set(r.sku_codigo.toUpperCase(), r);
        }

        const skuPayloads = Array.from(uniqueSkuMap.values()).map((r) => ({
          cadena_id: cadenaId,
          sku_codigo: r.sku_codigo.toUpperCase(),
          nombre: r.nombre,
          disciplina: r.disciplina,
          talla: r.talla || 'Única',
          precio_venta: r.precio_unitario || 0,
        }));

        const { data: upsertedSkus, error: skuErr } = await this.supabase
          .from('productos_sku')
          .upsert(skuPayloads, { onConflict: 'cadena_id,sku_codigo' })
          .select('id, sku_codigo');

        if (skuErr) {
          throw new HttpError(502, `Error persistiendo catálogo de SKUs en Supabase: ${skuErr.message}`);
        }

        const skuIdByCode = new Map(
          (upsertedSkus || []).map((s) => [String(s.sku_codigo).toUpperCase(), String(s.id)])
        );

        const invMap = new Map<string, Record<string, unknown>>();
        const salesMap = new Map<string, Record<string, unknown>>();
        const nowIso = new Date().toISOString();

        for (let i = 0; i < chunk.length; i++) {
          const r = chunk[i];
          const skuCode = r.sku_codigo.toUpperCase();
          const skuId = skuIdByCode.get(skuCode);
          const branch = branchByCode.get(r.sucursal_codigo.toUpperCase());

          if (!skuId || !branch) {
            persistenceErrors.push({
              row: offset + i + 1,
              error: !branch
                ? `Sucursal '${r.sucursal_codigo}' no existe en la cadena.`
                : `No se pudo resolver SKU '${skuCode}'.`,
            });
            continue;
          }

          const invKey = `${branch.id}:${skuId}`;
          invMap.set(invKey, {
            cadena_id: cadenaId,
            sucursal_id: branch.id,
            sku_id: skuId,
            stock_actual: r.stock_actual,
            stock_minimo: r.stock_minimo,
            stock_seguridad: Math.max(3, Math.round(r.stock_minimo * 0.3)),
            actualizado_en: nowIso,
          });

          if (r.unidades_vendidas > 0) {
            const saleKey = `${branch.id}:${skuId}:${r.fecha}`;
            salesMap.set(saleKey, {
              cadena_id: cadenaId,
              sucursal_id: branch.id,
              sku_id: skuId,
              fecha: r.fecha,
              unidades: r.unidades_vendidas,
              monto_total: Math.max(0, r.unidades_vendidas * (r.precio_unitario || 0)),
            });
          }

          persistedCount += 1;
        }

        const invPayloads = Array.from(invMap.values());
        if (invPayloads.length > 0) {
          const { error: invErr } = await this.supabase
            .from('inventario_tienda')
            .upsert(invPayloads, { onConflict: 'sucursal_id,sku_id' });
          if (invErr) {
            throw new HttpError(502, `Error persistiendo inventario en Supabase: ${invErr.message}`);
          }
        }

        const salesPayloads = Array.from(salesMap.values());
        if (salesPayloads.length > 0) {
          const { error: salesErr } = await this.supabase
            .from('ventas_historicas')
            .upsert(salesPayloads, { onConflict: 'cadena_id,sucursal_id,sku_id,fecha' });
          if (salesErr) {
            throw new HttpError(502, `Error persistiendo ventas históricas en Supabase: ${salesErr.message}`);
          }
        }
      }

      const finalEstado: 'VALIDADO' | 'VALIDADO_CON_ALERTAS' | 'FALLIDO' =
        persistedCount === 0 && persistenceErrors.length > 0
          ? 'FALLIDO'
          : persistenceErrors.length > 0
          ? 'VALIDADO_CON_ALERTAS'
          : 'VALIDADO';

      const { error: lotErr } = await this.supabase.from('lotes_ingesta').upsert(
        {
          cadena_id: cadenaId,
          lote_codigo: lotCode,
          origen: source.toLowerCase().includes('api') ? 'API_ERP' : 'CSV_MANUAL',
          nombre_archivo: source,
          registros_totales: rows.length + errors.length,
          registros_validos: persistedCount,
          registros_fallidos: persistenceErrors.length,
          estado: finalEstado,
          progreso: 100,
          finalizado_en: new Date().toISOString(),
          detalles_error: persistenceErrors.length > 0 ? persistenceErrors.slice(0, 100) : null,
        },
        { onConflict: 'lote_codigo' }
      );

      if (lotErr) {
        throw new HttpError(502, `Error guardando auditoría del lote en Supabase: ${lotErr.message}`);
      }

      return { processed: persistedCount, failed: persistenceErrors.length, estado: finalEstado };
    }

    // Modo MEMORIA_DEMO
    let persistedCount = 0;
    const persistenceErrors = [...errors];

    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      const branch = this.memory.branches.find(
        (b) =>
          b.cadena_id === cadenaId &&
          b.codigo.toUpperCase() === row.sucursal_codigo.toUpperCase()
      );
      if (!branch) {
        persistenceErrors.push({
          row: idx + 1,
          error: `Sucursal '${row.sucursal_codigo}' no existe en la cadena.`,
        });
        continue;
      }

      const existing = this.memory.inventory.find(
        (x) =>
          x.cadena_id === cadenaId &&
          x.sucursal_id === branch.id &&
          x.sku_codigo.toUpperCase() === row.sku_codigo.toUpperCase()
      );

      if (existing) {
        existing.stock_actual = row.stock_actual;
        existing.stock_minimo = row.stock_minimo;
        if (row.precio_unitario > 0) existing.precio = row.precio_unitario;
        existing.canal_ingesta = source;
        existing.estado_alerta = computeAlertLevel(
          existing.stock_actual,
          existing.stock_minimo,
          existing.stock_seguridad
        );
      } else {
        const created = makeInv(
          cadenaId,
          branch.codigo,
          crypto.randomUUID(),
          row.sku_codigo.toUpperCase(),
          row.nombre,
          inferCategory(row.nombre),
          row.disciplina,
          row.precio_unitario,
          row.stock_actual,
          row.stock_minimo,
          Math.max(3, Math.round(row.stock_minimo * 0.3)),
          Math.max(4, row.unidades_vendidas),
          false
        );
        created.canal_ingesta = source;
        this.memory.inventory.unshift(created);
      }
      persistedCount += 1;
    }

    const finalEstado: 'VALIDADO' | 'VALIDADO_CON_ALERTAS' | 'FALLIDO' =
      persistedCount === 0 && persistenceErrors.length > 0
        ? 'FALLIDO'
        : persistenceErrors.length > 0
        ? 'VALIDADO_CON_ALERTAS'
        : 'VALIDADO';

    this.memory.auditLots.unshift({
      id: lotCode,
      cadena_id: cadenaId,
      date: new Date().toLocaleString('es-CL'),
      source,
      records: persistedCount.toLocaleString('es-CL'),
      status:
        finalEstado === 'FALLIDO'
          ? 'Fallido'
          : finalEstado === 'VALIDADO_CON_ALERTAS'
          ? `Validado con ${persistenceErrors.length} alertas`
          : 'Validado',
      tone: finalEstado === 'FALLIDO' ? 'critical' : finalEstado === 'VALIDADO_CON_ALERTAS' ? 'warning' : 'success',
    });
    if (this.memory.auditLots.length > MAX_MEMORY_LOTS) {
      this.memory.auditLots.length = MAX_MEMORY_LOTS;
    }

    return { processed: persistedCount, failed: persistenceErrors.length, estado: finalEstado };
  }

  public async getEmployeeAuditLogs(cadenaId: string): Promise<EmployeeAuditEntry[]> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('auditoria_empleados')
        .select(
          'codigo, cadena_id, empleado, rol, tipo_gestion, sucursal, terminal, detalle, estado, creado_en'
        )
        .eq('cadena_id', cadenaId)
        .order('creado_en', { ascending: false })
        .limit(50);

      if (error) {
        throw new HttpError(502, `Error consultando auditoría de empleados en Supabase: ${error.message}`);
      }

      return (data || []).map((row) => {
        const emp = String(row.empleado || 'Usuario');
        const initials = emp
          .split(' ')
          .map((n) => n[0] || '')
          .join('')
          .slice(0, 2)
          .toUpperCase();
        const dt = new Date(String(row.creado_en));
        return {
          id: String(row.codigo),
          cadena_id: String(row.cadena_id),
          timestamp: `${dt.toLocaleDateString('es-CL')} ${dt.toLocaleTimeString('es-CL')}`,
          relativo: 'Sincronizado BD',
          empleado: emp,
          rol: String(row.rol || 'GERENTE_OPERACIONES'),
          avatar: initials || 'US',
          color: 'from-emerald-600 to-teal-500',
          tipo_gestion: String(row.tipo_gestion || 'Gestión Operativa'),
          sucursal: String(row.sucursal || 'Red SportStock'),
          terminal: String(row.terminal || 'Panel Web Enterprise'),
          detalle: String(row.detalle || ''),
          estado: (row.estado as EmployeeAuditEntry['estado']) || 'VERIFICADO',
        };
      });
    }

    return this.memory.employeeAudits.filter((l) => l.cadena_id === cadenaId);
  }

  public async addEmployeeAuditLog(
    cadenaId: string,
    entry: {
      empleado: string;
      rol: string;
      tipo_gestion: string;
      sucursal: string;
      terminal: string;
      detalle: string;
      estado: EmployeeAuditEntry['estado'];
    }
  ): Promise<EmployeeAuditEntry> {
    const initials = entry.empleado
      .split(' ')
      .map((n) => n[0] || '')
      .join('')
      .slice(0, 2)
      .toUpperCase();
    const now = new Date();
    const code = `LOG-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const created: EmployeeAuditEntry = {
      id: code,
      cadena_id: cadenaId,
      timestamp: `${now.toLocaleDateString('es-CL')} ${now.toLocaleTimeString('es-CL')}`,
      relativo: 'Recién',
      empleado: entry.empleado,
      rol: entry.rol,
      avatar: initials || 'US',
      color: 'from-emerald-600 to-teal-500',
      tipo_gestion: entry.tipo_gestion,
      sucursal: entry.sucursal,
      terminal: entry.terminal,
      detalle: entry.detalle,
      estado: entry.estado,
    };

    if (this.supabase) {
      const { error } = await this.supabase.from('auditoria_empleados').insert({
        cadena_id: cadenaId,
        codigo: created.id,
        empleado: created.empleado,
        rol: created.rol,
        tipo_gestion: created.tipo_gestion,
        sucursal: created.sucursal,
        terminal: created.terminal,
        detalle: created.detalle,
        estado: created.estado,
      });

      if (error) {
        throw new HttpError(502, `Error persistiendo auditoría en Supabase: ${error.message}`);
      }
      return created;
    }

    this.memory.employeeAudits.unshift(created);
    if (this.memory.employeeAudits.length > MAX_MEMORY_AUDITS) {
      this.memory.employeeAudits.length = MAX_MEMORY_AUDITS;
    }
    return created;
  }
}

export const db = new DatabaseService();

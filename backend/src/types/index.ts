import { z } from 'zod';

export const MAX_INT32 = 2_147_483_647;
export const MAX_OPERATIONAL_QTY = 1_000_000;
export const MAX_UNIT_PRICE = 100_000_000;

export class HttpError extends Error {
  public readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
  }
}

export function getErrorMessage(err: unknown, fallback = 'Error interno del servidor'): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return fallback;
}

export function formatZodIssues(error: z.ZodError): Array<{ campo: string; mensaje: string }> {
  return error.issues.map((issue) => ({
    campo: issue.path.join('.') || 'body',
    mensaje: issue.message,
  }));
}

export type Disciplina = 'FUTBOL' | 'RUNNING' | 'FITNESS' | 'TRAIL' | 'OUTDOOR' | 'OTRO';
export type ProductCategory = 'Calzado' | 'Ropa' | 'Accesorios';
export type EstadoOrden = 'PENDIENTE' | 'APROBADA' | 'RECHAZADA' | 'EN_TRANSITO' | 'RECIBIDA';
export type UserRole = 'GERENTE_OPERACIONES' | 'ENCARGADO_TIENDA' | 'ADMIN_TI';
export type PersistenceMode = 'SUPABASE_POSTGRESQL' | 'MEMORIA_DEMO';

export interface AuthUser {
  id: string;
  email: string;
  nombre: string;
  rol: UserRole;
  cadena_id: string;
  cadena_nombre: string;
  sucursal_id?: string;
}

export interface BranchSummary {
  id: string;
  codigo: string;
  nombre: string;
  lead_time_dias: number;
}

export const LoginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(6).max(128),
});

export const InventoryQuerySchema = z.object({
  sucursal_id: z.string().trim().min(1).max(64).optional(),
});

export const OrderQuerySchema = z.object({
  estado: z.enum(['PENDIENTE', 'APROBADA', 'RECHAZADA', 'EN_TRANSITO', 'RECIBIDA']).optional(),
  sucursal_id: z.string().trim().min(1).max(64).optional(),
});

// 1. Esquema de Ingesta por Fila (CSV o JSON)
export const IngestionRowSchema = z.object({
  sku_codigo: z.string().trim().min(2).max(64),
  nombre: z.string().trim().min(2).max(200),
  disciplina: z.enum(['FUTBOL', 'RUNNING', 'FITNESS', 'TRAIL', 'OUTDOOR', 'OTRO']),
  talla: z.string().trim().max(20).optional().default('Única'),
  sucursal_codigo: z.string().trim().min(2).max(50),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato fecha debe ser AAAA-MM-DD'),
  unidades_vendidas: z.coerce.number().int().min(0).max(MAX_OPERATIONAL_QTY),
  stock_actual: z.coerce.number().int().min(0).max(MAX_OPERATIONAL_QTY),
  stock_minimo: z.coerce.number().int().min(0).max(MAX_OPERATIONAL_QTY).default(5),
  precio_unitario: z.coerce.number().min(0).max(MAX_UNIT_PRICE).default(0),
});

export type IngestionRow = z.infer<typeof IngestionRowSchema>;

// 2. Esquema de Aprobacion / Rechazo de Orden
export const OrderStatusUpdateSchema = z.object({
  estado: z.enum(['APROBADA', 'RECHAZADA']),
  cantidad_aprobada: z.number().int().min(1).max(MAX_OPERATIONAL_QTY).optional(),
  motivo_rechazo: z.string().trim().max(500).optional(),
});

// 3. Esquema de Creacion de Orden de Reposicion
export const CreateOrderSchema = z.object({
  sku_codigo: z.string().trim().min(2).max(64),
  sucursal_id: z.string().trim().min(1).max(64).optional(),
  cantidad_sugerida: z.number().int().min(1).max(MAX_OPERATIONAL_QTY),
  evento_estacional: z.string().trim().max(150).optional().default('Reposición prioritaria'),
});

// 4. Esquema de Venta en Tienda
export const StoreSaleSchema = z.object({
  sku_codigo: z.string().trim().min(2).max(64),
  sucursal_id: z.string().trim().min(1).max(64).optional(),
  unidades: z
    .number()
    .int()
    .min(1, 'Las unidades vendidas deben ser mayores a 0')
    .max(MAX_OPERATIONAL_QTY),
});

// 5. Esquema de Ajuste Fisico de Conteo en Gondola
export const StoreCountAdjustSchema = z.object({
  stock_actual: z.number().int().min(0).max(MAX_OPERATIONAL_QTY),
  sucursal_id: z.string().trim().min(1).max(64).optional(),
  observacion: z.string().trim().max(250).optional(),
});

// 6. Esquema de Ejecucion Predictiva por Lote
export const RunForecastSchema = z.object({
  horizonte_semanas: z.number().int().min(2).max(8).optional().default(4),
  factores_estacionales: z
    .object({
      FUTBOL: z.number().min(0.5).max(3).optional(),
      RUNNING: z.number().min(0.5).max(3).optional(),
      FITNESS: z.number().min(0.5).max(3).optional(),
      TRAIL: z.number().min(0.5).max(3).optional(),
      OUTDOOR: z.number().min(0.5).max(3).optional(),
      OTRO: z.number().min(0.5).max(3).optional(),
    })
    .optional(),
});

// 7. Esquema de Auditoria de Empleados
export const EmployeeAuditSchema = z.object({
  tipo_gestion: z.string().trim().min(2).max(120),
  detalle: z.string().trim().min(2).max(1000),
  sucursal: z.string().trim().min(1).max(150).optional().default('Red SportStock'),
  terminal: z.string().trim().min(1).max(150).optional().default('Panel Web Enterprise'),
  estado: z
    .enum(['VERIFICADO', 'EXITOSO', 'APROBADO', 'AUDITADO', 'RECHAZADO'])
    .optional()
    .default('VERIFICADO'),
});

// 8. Entidades del Dominio
export interface StoreInventory {
  id: string;
  cadena_id: string;
  sucursal_id: string;
  sucursal_codigo: string;
  sucursal_nombre: string;
  sku_id: string;
  sku_codigo: string;
  nombre: string;
  tipo: ProductCategory;
  disciplina: Disciplina;
  precio: number;
  stock_actual: number;
  stock_minimo: number;
  stock_seguridad: number;
  stock_transito: number;
  ventas_semanales_base: number;
  estado_alerta: 'CRITICO' | 'PREVENTIVO' | 'OPTIMO' | 'SOBRESTOCK';
  lead_time_dias: number;
  conteo_confirmado: boolean;
  fecha_conteo?: string;
  auditado_por?: string;
  canal_ingesta?: string;
}

export interface ReplenishmentOrder {
  id: string;
  cadena_id: string;
  sucursal_id: string;
  sucursal_codigo: string;
  sucursal_nombre: string;
  sku_id: string;
  sku_codigo: string;
  nombre_producto: string;
  tipo: ProductCategory;
  disciplina: Disciplina;
  stock_actual: number;
  stock_minimo: number;
  cantidad_sugerida: number;
  cantidad_aprobada?: number;
  fecha_pedido_sugerida: string;
  estado: EstadoOrden;
  lead_time_dias: number;
  confidence_score: number;
  evento_estacional: string;
  motivo_rechazo?: string;
  formula_desglose: {
    demanda_esperada: number;
    stock_seguridad: number;
    stock_actual: number;
    stock_transito: number;
  };
}

export interface EmployeeAuditEntry {
  id: string;
  cadena_id: string;
  timestamp: string;
  relativo: string;
  empleado: string;
  rol: string;
  avatar: string;
  color: string;
  tipo_gestion: string;
  sucursal: string;
  terminal: string;
  detalle: string;
  estado: 'VERIFICADO' | 'EXITOSO' | 'APROBADO' | 'AUDITADO' | 'RECHAZADO';
}

export interface AuditLotRow {
  id: string;
  cadena_id: string;
  date: string;
  source: string;
  records: string;
  status: string;
  tone: 'success' | 'warning' | 'critical';
}

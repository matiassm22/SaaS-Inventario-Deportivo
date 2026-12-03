import type {
  BatchAuditRow,
  Branch,
  CatalogProduct,
  Disciplina,
  EmployeeAuditLog,
  ProductCategory,
  ReplenishmentOrder,
} from '../types/inventory'

export function productKey(item: Pick<CatalogProduct, 'sucursal_id' | 'sku_id'>): string {
  return `${item.sucursal_id}:${item.sku_id}`
}

export function formatRoleLabel(rol: string | undefined): string {
  switch (rol) {
    case 'GERENTE_OPERACIONES':
      return 'Gerente de Operaciones'
    case 'ENCARGADO_TIENDA':
      return 'Encargado de Tienda'
    case 'ADMIN_TI':
      return 'Administrador TI'
    default:
      return rol || 'Modo consulta'
  }
}

function asString(val: unknown, fallback = ''): string {
  if (typeof val === 'string') return val
  if (typeof val === 'number') return String(val)
  return fallback
}

function asNumber(val: unknown, fallback = 0): number {
  const n = Number(val)
  return Number.isFinite(n) ? n : fallback
}

function normalizeDiscipline(val: unknown): Disciplina {
  const s = asString(val).toUpperCase()
  if (s === 'FUTBOL' || s === 'RUNNING' || s === 'FITNESS' || s === 'TRAIL' || s === 'OUTDOOR' || s === 'OTRO') {
    return s
  }
  return 'OTRO'
}

function normalizeCategory(val: unknown): ProductCategory {
  if (val === 'Calzado' || val === 'Ropa' || val === 'Accesorios') return val
  return 'Accesorios'
}

export function mapApiBranch(raw: Record<string, unknown>): Branch {
  const codigo = asString(raw.codigo, asString(raw.id, 'SUC-01'))
  return {
    id: codigo,
    codigo,
    nombre: asString(raw.nombre, `Sucursal ${codigo}`),
    ciudad: asString(raw.ciudad, 'Santiago'),
    lead_time_dias: Math.max(1, asNumber(raw.lead_time_dias, 3)),
  }
}

export function mapApiProduct(raw: Record<string, unknown>): CatalogProduct {
  const skuId = asString(raw.sku_codigo, asString(raw.sku_id, 'SKU-000'))
  return {
    sku_id: skuId,
    nombre: asString(raw.nombre, skuId),
    tipo: normalizeCategory(raw.tipo),
    disciplina: normalizeDiscipline(raw.disciplina),
    precio: Math.max(0, asNumber(raw.precio, 0)),
    stock_actual: Math.max(0, asNumber(raw.stock_actual, 0)),
    stock_minimo: Math.max(0, asNumber(raw.stock_minimo, 10)),
    stock_seguridad: Math.max(0, asNumber(raw.stock_seguridad, 4)),
    ventas_semanales_base: Math.max(1, asNumber(raw.ventas_semanales_base, 10)),
    sucursal_id: asString(raw.sucursal_codigo, asString(raw.sucursal_id, 'SUC-01')),
    sucursal_nombre: asString(raw.sucursal_nombre, ''),
    conteo_confirmado: Boolean(raw.conteo_confirmado),
    fecha_conteo: typeof raw.fecha_conteo === 'string' ? raw.fecha_conteo : undefined,
    auditado_por: typeof raw.auditado_por === 'string' ? raw.auditado_por : undefined,
    canal_ingesta: asString(raw.canal_ingesta, 'API REST'),
  }
}

export function mapApiOrder(raw: Record<string, unknown>): ReplenishmentOrder {
  const formula = (raw.formula_desglose && typeof raw.formula_desglose === 'object'
    ? raw.formula_desglose
    : {}) as Record<string, unknown>
  const estadoRaw = asString(raw.estado, 'PENDIENTE')
  const estado = estadoRaw === 'APROBADA' || estadoRaw === 'RECHAZADA' ? estadoRaw : 'PENDIENTE'
  const skuId = asString(raw.sku_codigo, asString(raw.sku_id, 'SKU'))

  return {
    id: asString(raw.id, ''),
    sku_id: skuId,
    nombre: asString(raw.nombre_producto, asString(raw.nombre, skuId)),
    tipo: normalizeCategory(raw.tipo),
    disciplina: normalizeDiscipline(raw.disciplina),
    sucursal_id: asString(raw.sucursal_codigo, asString(raw.sucursal_id, 'SUC-01')),
    sucursal_nombre: asString(raw.sucursal_nombre, 'Sucursal'),
    stock_actual: Math.max(0, asNumber(raw.stock_actual ?? formula.stock_actual, 0)),
    stock_minimo: Math.max(0, asNumber(raw.stock_minimo, 10)),
    stock_seguridad: Math.max(0, asNumber(formula.stock_seguridad, 4)),
    demanda_esperada: Math.max(0, asNumber(formula.demanda_esperada ?? raw.cantidad_sugerida, 0)),
    cantidad_sugerida: Math.max(0, asNumber(raw.cantidad_sugerida, 0)),
    fecha_pedido: asString(raw.fecha_pedido_sugerida, asString(raw.fecha_pedido, new Date().toISOString().slice(0, 10))),
    estado,
    lead_time: Math.max(1, asNumber(raw.lead_time_dias ?? raw.lead_time, 2)),
    confidence_score: Math.min(100, Math.max(0, asNumber(raw.confidence_score, 90))),
    evento_estacional: asString(raw.evento_estacional, 'Pronóstico estacional'),
  }
}

export function mapApiBatchRow(raw: Record<string, unknown>): BatchAuditRow {
  const toneRaw = asString(raw.tone, 'success')
  const tone = toneRaw === 'warning' || toneRaw === 'critical' ? toneRaw : 'success'
  return {
    id: asString(raw.id, 'LOTE'),
    date: asString(raw.date, 'Sin fecha'),
    source: asString(raw.source, 'API REST'),
    records: asString(raw.records, '0'),
    status: asString(raw.status, 'Validado'),
    tone,
  }
}

export function mapApiEmployeeLog(raw: Record<string, unknown>): EmployeeAuditLog {
  const emp = asString(raw.empleado, 'Usuario del sistema')
  const estadoRaw = asString(raw.estado, 'VERIFICADO')
  const estado: EmployeeAuditLog['estado'] =
    estadoRaw === 'EXITOSO' ||
    estadoRaw === 'APROBADO' ||
    estadoRaw === 'AUDITADO' ||
    estadoRaw === 'RECHAZADO'
      ? estadoRaw
      : 'VERIFICADO'

  return {
    id: asString(raw.id, `LOG-${Math.random().toString(36).slice(2, 7)}`),
    timestamp: asString(raw.timestamp, ''),
    relativo: asString(raw.relativo, 'Sincronizado'),
    empleado: emp,
    rol: asString(raw.rol, 'GERENTE_OPERACIONES'),
    avatar: asString(raw.avatar, emp.slice(0, 2).toUpperCase() || 'US'),
    color: asString(raw.color, 'from-emerald-600 to-teal-500'),
    tipo_gestion: asString(raw.tipo_gestion, 'Gestión Operativa'),
    sucursal: asString(raw.sucursal, 'Red SportStock'),
    terminal: asString(raw.terminal, 'Panel Web'),
    detalle: asString(raw.detalle, ''),
    estado,
  }
}

import { decodeJwtPayload, isTokenActive } from '../utils/jwt'

function resolveApiBaseUrl(): string {
  if (typeof window !== 'undefined' && window.location.hostname.includes('onrender.com')) {
    return 'https://sportstock-backend.onrender.com/api/v1'
  }

  const envUrl = import.meta.env.VITE_API_URL
  if (
    !envUrl ||
    envUrl === 'sportstock-backend' ||
    (envUrl.includes('sportstock-backend') && !envUrl.includes('.onrender.com'))
  ) {
    if (
      typeof window !== 'undefined' &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1'
    ) {
      return 'https://sportstock-backend.onrender.com/api/v1'
    }
    return 'http://localhost:3000/api/v1'
  }

  const formatted =
    envUrl.startsWith('http://') || envUrl.startsWith('https://') ? envUrl : `https://${envUrl}`
  const clean = formatted.replace(/\/+$/, '')
  return clean.endsWith('/api/v1') ? clean : `${clean}/api/v1`
}

const API_BASE_URL = resolveApiBaseUrl()
const TOKEN_KEY = 'sportstock_auth_token'
const USER_KEY = 'sportstock_auth_user'
const LOGIN_TIMEOUT_MS = 60_000
const GET_TIMEOUT_MS = 20_000

export type UserRole = 'GERENTE_OPERACIONES' | 'ENCARGADO_TIENDA' | 'ADMIN_TI'
export type PersistenceMode = 'SUPABASE_POSTGRESQL' | 'MEMORIA_DEMO'

export interface AuthUser {
  id: string
  email: string
  nombre: string
  rol: UserRole
  cadena_id: string
  cadena_nombre: string
  sucursal_id?: string
}

export interface DashboardResponse {
  cadena_id?: string
  persistencia?: PersistenceMode
  sucursales_count?: number
  skus_total?: number
  kpis: {
    skus_quiebre_critico: number
    skus_sobrestock?: number
    demanda_proyectada_delta: string
    ordenes_sugeridas_count: number
    monto_reposicion_estimado: string
    nivel_servicio_red: string
    meta_nivel_servicio: string
    confianza_modelo?: string | null
  }
  curva_proyeccion?: Array<{
    semana: number
    fecha: string
    demandaEstimada: number
    limiteInferior: number
    limiteSuperior: number
    factorEstacional: number
  }>
  sugerencias_urgentes: Array<{
    id: string
    sku_codigo: string
    nombre_producto: string
    sucursal_nombre: string
    cantidad_sugerida: number
    estado: string
    confidence_score: number
    evento_estacional: string
    formula_desglose: {
      demanda_esperada: number
      stock_seguridad: number
      stock_actual: number
    }
  }>
  semaforo_tienda: {
    criticos: number
    preventivos: number
    optimos: number
    sobrestock?: number
  }
  insight?: {
    titulo: string
    mensaje: string
  }
}

export interface BatchRowError {
  row: number
  error: string
}

export interface ApiActionResult<T = unknown> {
  ok: boolean
  offline?: boolean
  unauthorized?: boolean
  status?: number
  data?: T
  error?: string
}

function getSessionStorageSafe(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null
  } catch {
    return null
  }
}

function readStoredToken(): string | null {
  const storage = getSessionStorageSafe()
  const raw = storage?.getItem(TOKEN_KEY) ?? null
  if (!raw || !isTokenActive(raw)) {
    storage?.removeItem(TOKEN_KEY)
    return null
  }
  return raw
}

let currentToken: string | null = readStoredToken()

function getHeaders(customHeaders: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = { ...customHeaders }
  if (currentToken && isTokenActive(currentToken)) {
    headers['Authorization'] = `Bearer ${currentToken}`
  } else if (currentToken) {
    currentToken = null
    getSessionStorageSafe()?.removeItem(TOKEN_KEY)
  }
  return headers
}

function mergeSignal(external?: AbortSignal, timeoutMs = GET_TIMEOUT_MS): {
  signal: AbortSignal
  cleanup: () => void
} {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  external?.addEventListener('abort', onAbort, { once: true })
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer)
      external?.removeEventListener('abort', onAbort)
    },
  }
}

async function parseJsonSafe(res: Response): Promise<{ ok: boolean; body: Record<string, unknown> }> {
  try {
    const parsed = await res.json()
    return {
      ok: true,
      body: parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {},
    }
  } catch {
    return { ok: false, body: {} }
  }
}

export const api = {
  getApiBaseUrl(): string {
    return API_BASE_URL
  },

  hasActiveToken(): boolean {
    if (!currentToken) return false
    if (!isTokenActive(currentToken)) {
      this.logout()
      return false
    }
    return true
  },

  getActiveTokenTenantId(): string | null {
    if (!currentToken || !isTokenActive(currentToken)) return null
    return decodeJwtPayload(currentToken)?.cadena_id ?? null
  },

  async checkHealth(
    signal?: AbortSignal,
    timeoutMs = 10_000
  ): Promise<{
    online: boolean
    url: string
    latencyMs?: number
    persistencia?: PersistenceMode
  }> {
    const healthUrl = API_BASE_URL.replace(/\/api\/v1$/, '/health')
    const start = performance.now()
    const { signal: merged, cleanup } = mergeSignal(signal, timeoutMs)
    try {
      const res = await fetch(healthUrl, { signal: merged })
      cleanup()
      const parsed = await parseJsonSafe(res)
      const mode =
        parsed.body.persistencia === 'SUPABASE_POSTGRESQL' || parsed.body.persistencia === 'MEMORIA_DEMO'
          ? parsed.body.persistencia
          : undefined
      return {
        online: res.ok,
        url: healthUrl,
        latencyMs: Math.round(performance.now() - start),
        persistencia: mode,
      }
    } catch {
      cleanup()
      return { online: false, url: healthUrl }
    }
  },

  /**
   * Despierta el servicio gratuito de Render con reintentos progresivos hasta ~60 segundos.
   */
  async wakeServer(
    signal?: AbortSignal,
    onProgress?: (attempt: number) => void
  ): Promise<{ online: boolean; persistencia?: PersistenceMode }> {
    const delays = [0, 3000, 5000, 8000, 12000]
    for (let i = 0; i < delays.length; i++) {
      if (signal?.aborted) return { online: false }
      if (delays[i] > 0) {
        await new Promise((resolve) => setTimeout(resolve, delays[i]))
      }
      if (signal?.aborted) return { online: false }
      onProgress?.(i + 1)
      const health = await this.checkHealth(signal, 12_000)
      if (health.online) {
        return { online: true, persistencia: health.persistencia }
      }
    }
    return { online: false }
  },

  getStoredUser(): AuthUser | null {
    const storage = getSessionStorageSafe()
    if (!storage) return null
    const tok = storage.getItem(TOKEN_KEY)
    if (!tok || !isTokenActive(tok)) {
      storage.removeItem(TOKEN_KEY)
      storage.removeItem(USER_KEY)
      currentToken = null
      return null
    }
    try {
      const raw = storage.getItem(USER_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw) as AuthUser
      if (
        parsed.rol !== 'GERENTE_OPERACIONES' &&
        parsed.rol !== 'ENCARGADO_TIENDA' &&
        parsed.rol !== 'ADMIN_TI'
      ) {
        return null
      }
      return parsed
    } catch {
      return null
    }
  },

  setSession(token: string | null, user: AuthUser | null) {
    const storage = getSessionStorageSafe()
    currentToken = token && isTokenActive(token) ? token : null
    if (storage) {
      if (user && currentToken) {
        storage.setItem(TOKEN_KEY, currentToken)
        storage.setItem(USER_KEY, JSON.stringify(user))
      } else {
        storage.removeItem(TOKEN_KEY)
        storage.removeItem(USER_KEY)
      }
    }
    // Limpiar claves antiguas de localStorage de versiones anteriores
    try {
      localStorage.removeItem(TOKEN_KEY)
      localStorage.removeItem(USER_KEY)
      localStorage.removeItem('sportstock_offline_email')
    } catch {
      // Ignorar si localStorage no esta disponible
    }
  },

  async login(
    email: string,
    password: string
  ): Promise<{ success: boolean; user?: AuthUser; token?: string; error?: string; offline?: boolean }> {
    const normalizedEmail = email.trim().toLowerCase()
    const { signal, cleanup } = mergeSignal(undefined, LOGIN_TIMEOUT_MS)

    try {
      const res = await fetch(`${API_BASE_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail, password }),
        signal,
      })
      cleanup()

      const parsed = await parseJsonSafe(res)
      if (!parsed.ok) {
        return {
          success: false,
          error: 'El servidor devolvió una respuesta inválida al iniciar sesión.',
        }
      }

      const data = parsed.body
      if (
        res.ok &&
        data.success === true &&
        typeof data.token === 'string' &&
        data.user &&
        typeof data.user === 'object'
      ) {
        const authUser = data.user as AuthUser
        this.setSession(data.token, authUser)
        return { success: true, user: authUser, token: data.token }
      }
      return {
        success: false,
        error: String(data.detail || data.error || 'Credenciales inválidas.'),
      }
    } catch {
      cleanup()
      return {
        success: false,
        offline: true,
        error:
          'El servidor en la nube está iniciando o sin conexión. Espere unos segundos y vuelva a intentarlo.',
      }
    }
  },

  logout() {
    this.setSession(null, null)
  },

  async getBranches(signal?: AbortSignal): Promise<ApiActionResult<Array<Record<string, unknown>>>> {
    const { signal: merged, cleanup } = mergeSignal(signal)
    try {
      const res = await fetch(`${API_BASE_URL}/sucursales`, { headers: getHeaders(), signal: merged })
      cleanup()
      if (res.status === 401) return { ok: false, unauthorized: true, status: 401 }
      const parsed = await parseJsonSafe(res)
      if (!res.ok || !parsed.ok || !Array.isArray(parsed.body.data)) {
        return { ok: false, status: res.status }
      }
      return { ok: true, status: res.status, data: parsed.body.data as Array<Record<string, unknown>> }
    } catch {
      cleanup()
      return { ok: false, offline: true }
    }
  },

  async getDashboardSummary(
    sucursalId?: string,
    signal?: AbortSignal
  ): Promise<ApiActionResult<DashboardResponse>> {
    const { signal: merged, cleanup } = mergeSignal(signal)
    try {
      const qs =
        sucursalId && sucursalId !== 'TODAS'
          ? `?sucursal_id=${encodeURIComponent(sucursalId)}`
          : ''
      const res = await fetch(`${API_BASE_URL}/dashboard/resumen${qs}`, {
        headers: getHeaders(),
        signal: merged,
      })
      cleanup()
      if (res.status === 401) return { ok: false, unauthorized: true, status: 401 }
      const parsed = await parseJsonSafe(res)
      if (!res.ok || !parsed.ok || !parsed.body.data) {
        return { ok: false, status: res.status }
      }
      return { ok: true, status: res.status, data: parsed.body.data as DashboardResponse }
    } catch {
      cleanup()
      return { ok: false, offline: true }
    }
  },

  async getCatalog(
    sucursalId?: string,
    signal?: AbortSignal
  ): Promise<ApiActionResult<Array<Record<string, unknown>>>> {
    const { signal: merged, cleanup } = mergeSignal(signal)
    try {
      const qs =
        sucursalId && sucursalId !== 'TODAS'
          ? `?sucursal_id=${encodeURIComponent(sucursalId)}`
          : ''
      const res = await fetch(`${API_BASE_URL}/inventario${qs}`, {
        headers: getHeaders(),
        signal: merged,
      })
      cleanup()
      if (res.status === 401) return { ok: false, unauthorized: true, status: 401 }
      const parsed = await parseJsonSafe(res)
      if (!res.ok || !parsed.ok || !Array.isArray(parsed.body.data)) {
        return { ok: false, status: res.status }
      }
      return { ok: true, status: res.status, data: parsed.body.data as Array<Record<string, unknown>> }
    } catch {
      cleanup()
      return { ok: false, offline: true }
    }
  },

  async getOrders(
    estado?: string,
    signal?: AbortSignal
  ): Promise<ApiActionResult<Array<Record<string, unknown>>>> {
    const { signal: merged, cleanup } = mergeSignal(signal)
    try {
      const qs = estado ? `?estado=${encodeURIComponent(estado)}` : ''
      const res = await fetch(`${API_BASE_URL}/ordenes${qs}`, {
        headers: getHeaders(),
        signal: merged,
      })
      cleanup()
      if (res.status === 401) return { ok: false, unauthorized: true, status: 401 }
      const parsed = await parseJsonSafe(res)
      if (!res.ok || !parsed.ok || !Array.isArray(parsed.body.data)) {
        return { ok: false, status: res.status }
      }
      return { ok: true, status: res.status, data: parsed.body.data as Array<Record<string, unknown>> }
    } catch {
      cleanup()
      return { ok: false, offline: true }
    }
  },

  async createOrder(payload: {
    sku_codigo: string
    sucursal_id?: string
    cantidad_sugerida: number
    evento_estacional?: string
  }): Promise<ApiActionResult<Record<string, unknown>>> {
    try {
      const res = await fetch(`${API_BASE_URL}/ordenes`, {
        method: 'POST',
        headers: getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      })
      const parsed = await parseJsonSafe(res)
      if (res.ok) return { ok: true, status: res.status, data: parsed.body.data as Record<string, unknown> }
      return {
        ok: false,
        unauthorized: res.status === 401,
        status: res.status,
        error: String(parsed.body.detail || parsed.body.error || 'No autorizado para crear orden.'),
      }
    } catch {
      return { ok: false, offline: true, error: 'Servidor sin conexión.' }
    }
  },

  async resolveOrder(
    orderId: string,
    estado: 'APROBADA' | 'RECHAZADA',
    cantidadAprobada?: number
  ): Promise<ApiActionResult<Record<string, unknown>>> {
    try {
      const res = await fetch(`${API_BASE_URL}/ordenes/${encodeURIComponent(orderId)}/estado`, {
        method: 'PATCH',
        headers: getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          estado,
          cantidad_aprobada: cantidadAprobada,
        }),
      })
      const parsed = await parseJsonSafe(res)
      if (res.ok) return { ok: true, status: res.status, data: parsed.body.data as Record<string, unknown> }
      return {
        ok: false,
        unauthorized: res.status === 401,
        status: res.status,
        error: String(parsed.body.detail || parsed.body.error || 'Permisos insuficientes (RBAC).'),
      }
    } catch {
      return { ok: false, offline: true, error: 'Servidor sin conexión.' }
    }
  },

  async runPredictions(
    horizonteSemanas = 4,
    factores?: Record<'FUTBOL' | 'RUNNING' | 'FITNESS', number>
  ): Promise<
    ApiActionResult<{ skus_analizados: number; tiempo_segundos: string; ordenes_generadas: number }>
  > {
    try {
      const res = await fetch(`${API_BASE_URL}/predicciones/ejecutar`, {
        method: 'POST',
        headers: getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          horizonte_semanas: horizonteSemanas,
          factores_estacionales: factores,
        }),
      })
      const parsed = await parseJsonSafe(res)
      if (res.ok) {
        return {
          ok: true,
          status: res.status,
          data: parsed.body.data as {
            skus_analizados: number
            tiempo_segundos: string
            ordenes_generadas: number
          },
        }
      }
      return {
        ok: false,
        unauthorized: res.status === 401,
        status: res.status,
        error: String(parsed.body.detail || parsed.body.error || 'Error ejecutando predicción.'),
      }
    } catch {
      return { ok: false, offline: true, error: 'Servidor sin conexión.' }
    }
  },

  async uploadCsvBatch(file: File): Promise<{
    success: boolean
    offline?: boolean
    unauthorized?: boolean
    status?: number
    lotCode?: string
    total?: number
    processed?: number
    failed?: number
    errors?: BatchRowError[]
    message?: string
  }> {
    try {
      const formData = new FormData()
      formData.append('archivo', file)

      const res = await fetch(`${API_BASE_URL}/ingesta/lote`, {
        method: 'POST',
        headers: getHeaders(),
        body: formData,
      })

      const parsed = await parseJsonSafe(res)
      const data = (parsed.body.data as Record<string, unknown> | undefined) ?? {}
      if (res.ok) {
        return {
          success: true,
          status: res.status,
          lotCode: typeof data.job_id === 'string' ? data.job_id : undefined,
          total: Number(data.registros_totales ?? 0),
          processed: Number(data.registros_procesados ?? 0),
          failed: Number(data.registros_con_error ?? 0),
          errors: Array.isArray(data.errores) ? (data.errores as BatchRowError[]) : [],
          message: 'Lote validado e ingresado',
        }
      }
      return {
        success: false,
        unauthorized: res.status === 401,
        status: res.status,
        message: String(parsed.body.detail || parsed.body.error || 'Error al procesar archivo.'),
      }
    } catch {
      return {
        success: false,
        offline: true,
        message: 'Servidor sin conexión. No fue posible enviar el archivo CSV.',
      }
    }
  },

  async recordStoreSale(
    skuCodigo: string,
    unidades: number,
    sucursalId?: string
  ): Promise<{
    ok: boolean
    offline?: boolean
    unauthorized?: boolean
    status?: number
    newStock?: number
    error?: string
  }> {
    try {
      const res = await fetch(`${API_BASE_URL}/tienda/venta`, {
        method: 'POST',
        headers: getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ sku_codigo: skuCodigo, unidades, sucursal_id: sucursalId }),
      })
      const parsed = await parseJsonSafe(res)
      const data = (parsed.body.data as Record<string, unknown> | undefined) ?? {}
      if (res.ok) {
        return {
          ok: true,
          status: res.status,
          newStock: typeof data.stock_actual === 'number' ? data.stock_actual : undefined,
        }
      }
      return {
        ok: false,
        unauthorized: res.status === 401,
        status: res.status,
        error: String(
          parsed.body.detail || parsed.body.error || 'No autorizado para registrar ventas en tienda.'
        ),
      }
    } catch {
      return { ok: false, offline: true, error: 'Servidor sin conexión.' }
    }
  },

  async adjustStoreCount(
    skuCodigo: string,
    stockActual: number,
    sucursalId?: string,
    observacion?: string
  ): Promise<ApiActionResult<Record<string, unknown>>> {
    try {
      const res = await fetch(`${API_BASE_URL}/tienda/inventario/${encodeURIComponent(skuCodigo)}`, {
        method: 'PATCH',
        headers: getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          stock_actual: stockActual,
          sucursal_id: sucursalId,
          observacion,
        }),
      })
      const parsed = await parseJsonSafe(res)
      if (res.ok) return { ok: true, status: res.status, data: parsed.body.data as Record<string, unknown> }
      return {
        ok: false,
        unauthorized: res.status === 401,
        status: res.status,
        error: String(
          parsed.body.detail || parsed.body.error || 'No autorizado para ajustar conteo.'
        ),
      }
    } catch {
      return { ok: false, offline: true, error: 'Servidor sin conexión.' }
    }
  },

  async getAuditLogs(signal?: AbortSignal): Promise<ApiActionResult<Array<Record<string, unknown>>>> {
    const { signal: merged, cleanup } = mergeSignal(signal)
    try {
      const res = await fetch(`${API_BASE_URL}/integraciones/auditoria`, {
        headers: getHeaders(),
        signal: merged,
      })
      cleanup()
      if (res.status === 401) return { ok: false, unauthorized: true, status: 401 }
      const parsed = await parseJsonSafe(res)
      if (!res.ok || !parsed.ok || !Array.isArray(parsed.body.data)) {
        return { ok: false, status: res.status }
      }
      return { ok: true, status: res.status, data: parsed.body.data as Array<Record<string, unknown>> }
    } catch {
      cleanup()
      return { ok: false, offline: true }
    }
  },

  async getEmployeeAuditLogs(
    signal?: AbortSignal
  ): Promise<ApiActionResult<Array<Record<string, unknown>>>> {
    const { signal: merged, cleanup } = mergeSignal(signal)
    try {
      const res = await fetch(`${API_BASE_URL}/auditoria/empleados`, {
        headers: getHeaders(),
        signal: merged,
      })
      cleanup()
      if (res.status === 401) return { ok: false, unauthorized: true, status: 401 }
      const parsed = await parseJsonSafe(res)
      if (!res.ok || !parsed.ok || !Array.isArray(parsed.body.data)) {
        return { ok: false, status: res.status }
      }
      return { ok: true, status: res.status, data: parsed.body.data as Array<Record<string, unknown>> }
    } catch {
      cleanup()
      return { ok: false, offline: true }
    }
  },

  async createEmployeeAuditLog(payload: {
    tipo_gestion: string
    detalle: string
    sucursal?: string
    terminal?: string
    estado?: string
  }): Promise<ApiActionResult<Record<string, unknown>>> {
    try {
      const res = await fetch(`${API_BASE_URL}/auditoria/empleados`, {
        method: 'POST',
        headers: getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      })
      const parsed = await parseJsonSafe(res)
      if (res.ok) return { ok: true, status: res.status, data: parsed.body.data as Record<string, unknown> }
      return {
        ok: false,
        unauthorized: res.status === 401,
        status: res.status,
        error: String(parsed.body.detail || parsed.body.error || 'No autorizado.'),
      }
    } catch {
      return { ok: false, offline: true, error: 'Servidor sin conexión.' }
    }
  },
}

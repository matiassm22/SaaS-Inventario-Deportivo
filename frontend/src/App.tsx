import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type AuthUser, type DashboardResponse, type PersistenceMode } from './services/api'
import type {
  BatchAuditRow,
  Branch,
  CatalogProduct,
  EmployeeAuditLog,
  PageId,
  ReplenishmentOrder,
} from './types/inventory'
import {
  BRANCHES,
  INITIAL_BATCH_ROWS,
  INITIAL_CATALOG,
  INITIAL_EMPLOYEE_AUDIT_LOGS,
  INITIAL_ORDERS,
  TEAM_MEMBERS,
} from './data/seedCatalog'
import {
  mapApiBatchRow,
  mapApiBranch,
  mapApiEmployeeLog,
  mapApiOrder,
  mapApiProduct,
  productKey,
} from './utils/mappers'
import { MobileDrawer, Sidebar, Topbar } from './components/Layout'
import { GherkinDemoModal, InsightModal, LoginModal, SearchModal } from './components/Modals'

const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
)
const InventoryPage = lazy(() =>
  import('./pages/InventoryPage').then((m) => ({ default: m.InventoryPage }))
)
const PredictionPage = lazy(() =>
  import('./pages/PredictionPage').then((m) => ({ default: m.PredictionPage }))
)
const ReplenishmentPage = lazy(() =>
  import('./pages/ReplenishmentPage').then((m) => ({ default: m.ReplenishmentPage }))
)
const StoreAppPage = lazy(() =>
  import('./pages/StoreAppPage').then((m) => ({ default: m.StoreAppPage }))
)
const IntegrationsPage = lazy(() =>
  import('./pages/IntegrationsPage').then((m) => ({ default: m.IntegrationsPage }))
)
const AuditPage = lazy(() => import('./pages/AuditPage').then((m) => ({ default: m.AuditPage })))
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
)

const DEFAULT_TENANT_ID = '11111111-1111-1111-1111-111111111111'

function getTenantStorageKeys(cadenaId?: string) {
  const scope = cadenaId || DEFAULT_TENANT_ID
  return {
    products: `sportstock_fused_${scope}_catalog_v3`,
    orders: `sportstock_fused_${scope}_orders_v3`,
    audit: `sportstock_fused_${scope}_audit_v3`,
  }
}

function loadFromStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function PageLoader() {
  return (
    <main className="page-wrap">
      <div className="panel p-8 text-center text-xs text-slate-600 dark:text-slate-400">
        Cargando vista operativa...
      </div>
    </main>
  )
}

export default function App() {
  const [page, setPage] = useState<PageId>('dashboard')
  const [user, setUser] = useState<AuthUser | null>(() => api.getStoredUser())
  const [selectedBranch, setSelectedBranch] = useState<string>('TODAS')
  const [selectedPredictionSku, setSelectedPredictionSku] = useState<string>('RUN-001')

  const tenantKeys = useMemo(() => getTenantStorageKeys(user?.cadena_id), [user?.cadena_id])

  const [branches, setBranches] = useState<Branch[]>(BRANCHES)
  const [products, setProducts] = useState<CatalogProduct[]>(() =>
    loadFromStorage(getTenantStorageKeys(api.getStoredUser()?.cadena_id).products, INITIAL_CATALOG)
  )
  const [orders, setOrders] = useState<ReplenishmentOrder[]>(() =>
    loadFromStorage(getTenantStorageKeys(api.getStoredUser()?.cadena_id).orders, INITIAL_ORDERS)
  )
  const [auditLogs, setAuditLogs] = useState<EmployeeAuditLog[]>(() =>
    loadFromStorage(
      getTenantStorageKeys(api.getStoredUser()?.cadena_id).audit,
      INITIAL_EMPLOYEE_AUDIT_LOGS
    )
  )
  const [batchRows, setBatchRows] = useState<BatchAuditRow[]>(INITIAL_BATCH_ROWS)
  const [dashboardData, setDashboardData] = useState<DashboardResponse | null>(null)
  const [serverState, setServerState] = useState<'waking' | 'online' | 'offline'>('waking')
  const [persistenceMode, setPersistenceMode] = useState<PersistenceMode | null>(null)
  const [isBusy, setIsBusy] = useState(false)

  const [loginOpen, setLoginOpen] = useState(false)
  const [insightOpen, setInsightOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [demoModal, setDemoModal] = useState(false)
  const [demoStep, setDemoStep] = useState(0)
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'info' | 'warning' | 'error' } | null>(
    null
  )

  const toastTimerRef = useRef<number | null>(null)
  const demoTimersRef = useRef<number[]>([])
  const syncAbortRef = useRef<AbortController | null>(null)
  const syncSeqRef = useRef(0)

  const canApproveOrders = user?.rol === 'GERENTE_OPERACIONES'
  const canIngestData = user?.rol === 'GERENTE_OPERACIONES' || user?.rol === 'ADMIN_TI'
  const canAdjustStore = user?.rol === 'GERENTE_OPERACIONES' || user?.rol === 'ENCARGADO_TIENDA'

  const clearDemoTimers = useCallback(() => {
    demoTimersRef.current.forEach((id) => window.clearTimeout(id))
    demoTimersRef.current = []
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
      clearDemoTimers()
      syncAbortRef.current?.abort()
    }
  }, [clearDemoTimers])

  const showToast = useCallback(
    (msg: string, type: 'success' | 'info' | 'warning' | 'error' = 'success') => {
      setToast({ msg, type })
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current)
      }
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null)
        toastTimerRef.current = null
      }, 4000)
    },
    []
  )

  const handleLogout = useCallback(
    (reason?: string) => {
      syncAbortRef.current?.abort()
      clearDemoTimers()
      setDemoModal(false)
      api.logout()
      const prevKeys = getTenantStorageKeys(user?.cadena_id)
      try {
        localStorage.removeItem(prevKeys.products)
        localStorage.removeItem(prevKeys.orders)
        localStorage.removeItem(prevKeys.audit)
      } catch {
        // Ignorar si localStorage no esta disponible
      }
      setUser(null)
      setSelectedBranch('TODAS')
      setDashboardData(null)
      setBranches(BRANCHES)
      setProducts(INITIAL_CATALOG)
      setOrders(INITIAL_ORDERS)
      setAuditLogs(INITIAL_EMPLOYEE_AUDIT_LOGS)
      setBatchRows(INITIAL_BATCH_ROWS)
      setSelectedPredictionSku('RUN-001')
      if (reason) {
        showToast(reason, 'warning')
      }
    },
    [clearDemoTimers, showToast, user?.cadena_id]
  )

  const handleUnauthorizedResponse = useCallback(() => {
    handleLogout('Tu sesión expiró o dejó de ser válida. Inicia sesión nuevamente.')
    setLoginOpen(true)
  }, [handleLogout])

  const syncAllFromBackend = useCallback(
    async (explicitTenantId?: string) => {
      syncAbortRef.current?.abort()
      const controller = new AbortController()
      syncAbortRef.current = controller
      const seq = ++syncSeqRef.current
      const expectedTenantId = explicitTenantId || user?.cadena_id || DEFAULT_TENANT_ID

      const [summaryRes, catalogRes, ordersRes, lotsRes, empLogsRes, branchesRes] = await Promise.all([
        api.getDashboardSummary(undefined, controller.signal),
        api.getCatalog(undefined, controller.signal),
        api.getOrders(undefined, controller.signal),
        api.getAuditLogs(controller.signal),
        api.getEmployeeAuditLogs(controller.signal),
        api.getBranches(controller.signal),
      ])

      if (controller.signal.aborted || syncSeqRef.current !== seq) return

      const results = [summaryRes, catalogRes, ordersRes, lotsRes, empLogsRes, branchesRes]
      if (results.some((r) => r.unauthorized)) {
        if (api.getStoredUser() || user) {
          handleUnauthorizedResponse()
        }
        return
      }

      if (results.every((r) => r.offline)) {
        setServerState('offline')
        return
      }

      setServerState('online')

      if (summaryRes.ok && summaryRes.data) {
        if (summaryRes.data.cadena_id && summaryRes.data.cadena_id !== expectedTenantId) {
          return
        }
        setDashboardData(summaryRes.data)
        if (summaryRes.data.persistencia) {
          setPersistenceMode(summaryRes.data.persistencia)
        }
      }

      if (branchesRes.ok && branchesRes.data && branchesRes.data.length > 0) {
        const mappedBranches = branchesRes.data.map(mapApiBranch)
        setBranches(mappedBranches)
        setSelectedBranch((prev) =>
          prev === 'TODAS' || mappedBranches.some((b) => b.codigo === prev) ? prev : 'TODAS'
        )
      }

      if (catalogRes.ok && catalogRes.data) {
        const mappedCatalog = catalogRes.data.map(mapApiProduct)
        setProducts(mappedCatalog)
        if (mappedCatalog.length > 0) {
          setSelectedPredictionSku((prev) =>
            mappedCatalog.some((p) => p.sku_id === prev) ? prev : mappedCatalog[0].sku_id
          )
        }
      }

      if (ordersRes.ok && ordersRes.data) {
        setOrders(ordersRes.data.map(mapApiOrder))
      }

      if (lotsRes.ok && lotsRes.data) {
        setBatchRows(lotsRes.data.map(mapApiBatchRow))
      }

      if (empLogsRes.ok && empLogsRes.data) {
        setAuditLogs(empLogsRes.data.map(mapApiEmployeeLog))
      }
    },
    [handleUnauthorizedResponse, user]
  )

  // Arranque inicial con despertar del servidor Render
  useEffect(() => {
    const controller = new AbortController()
    let active = true
    ;(async () => {
      setServerState('waking')
      const wake = await api.wakeServer(controller.signal)
      if (!active || controller.signal.aborted) return
      if (wake.online) {
        setServerState('online')
        if (wake.persistencia) setPersistenceMode(wake.persistencia)
        await syncAllFromBackend(user?.cadena_id)
      } else {
        setServerState('offline')
      }
    })()

    return () => {
      active = false
      controller.abort()
    }
  }, [user?.cadena_id, syncAllFromBackend])

  useEffect(() => {
    try {
      localStorage.setItem(tenantKeys.products, JSON.stringify(products))
      localStorage.setItem(tenantKeys.orders, JSON.stringify(orders))
      localStorage.setItem(tenantKeys.audit, JSON.stringify(auditLogs))
    } catch {
      // Ignorar errores de cuota de localStorage
    }
  }, [products, orders, auditLogs, tenantKeys])

  const runBatchPrediction = useCallback(
    async (
      horizon = 4,
      factors: Record<'FUTBOL' | 'RUNNING' | 'FITNESS', number> = {
        FUTBOL: 1.25,
        RUNNING: 1.35,
        FITNESS: 1.2,
      }
    ): Promise<{ count: number; timeSec: string; newOrders: number } | null> => {
      if (!canApproveOrders) {
        showToast('Ejecutar el motor predictivo requiere rol Gerente de Operaciones.', 'warning')
        setLoginOpen(true)
        return null
      }
      if (isBusy) return null

      setIsBusy(true)
      try {
        const res = await api.runPredictions(horizon, factors)
        if (res.unauthorized) {
          handleUnauthorizedResponse()
          return null
        }
        if (res.offline) {
          setServerState('offline')
          showToast('Sin conexión al servidor API. No fue posible ejecutar el motor predictivo.', 'error')
          return null
        }
        if (!res.ok || !res.data) {
          showToast(res.error || 'El servidor rechazó la ejecución predictiva.', 'error')
          return null
        }

        await syncAllFromBackend()
        showToast(
          `Motor API: ${res.data.skus_analizados} SKUs analizados en ${res.data.tiempo_segundos} s (+${res.data.ordenes_generadas} órdenes).`,
          'success'
        )
        return {
          count: res.data.skus_analizados,
          timeSec: res.data.tiempo_segundos,
          newOrders: res.data.ordenes_generadas,
        }
      } finally {
        setIsBusy(false)
      }
    },
    [canApproveOrders, handleUnauthorizedResponse, isBusy, showToast, syncAllFromBackend]
  )

  const handleResolveOrder = useCallback(
    async (orderId: string, status: 'APROBADA' | 'RECHAZADA') => {
      if (!canApproveOrders) {
        showToast('Solo el perfil Gerente de Operaciones puede aprobar o rechazar órdenes.', 'warning')
        setLoginOpen(true)
        return
      }
      if (isBusy) return

      setIsBusy(true)
      try {
        const target = orders.find((o) => o.id === orderId)
        const res = await api.resolveOrder(orderId, status, target?.cantidad_sugerida)

        if (res.unauthorized) {
          handleUnauthorizedResponse()
          return
        }
        if (res.offline) {
          setServerState('offline')
          showToast('Sin conexión al servidor. La orden no fue modificada.', 'error')
          return
        }
        if (!res.ok) {
          showToast(res.error || 'No se pudo actualizar la orden en el servidor.', 'error')
          return
        }

        setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, estado: status } : o)))
        await syncAllFromBackend()
        showToast(`Orden ${orderId} marcada como ${status}.`, status === 'APROBADA' ? 'success' : 'info')
      } finally {
        setIsBusy(false)
      }
    },
    [canApproveOrders, handleUnauthorizedResponse, isBusy, orders, showToast, syncAllFromBackend]
  )

  const handleApproveAllOrders = useCallback(async () => {
    if (!canApproveOrders) {
      showToast('Solo el perfil Gerente de Operaciones puede aprobar órdenes en lote.', 'warning')
      setLoginOpen(true)
      return
    }
    if (isBusy) return

    const pending = orders.filter(
      (o) => o.estado === 'PENDIENTE' && (selectedBranch === 'TODAS' || o.sucursal_id === selectedBranch)
    )
    if (pending.length === 0) return

    const confirmed = window.confirm(
      `¿Confirmas aprobar en lote ${pending.length} orden(es) de reposición pendiente(s)?`
    )
    if (!confirmed) return

    setIsBusy(true)
    try {
      let approved = 0
      let failed = 0
      let offlineHit = false

      for (const o of pending) {
        const res = await api.resolveOrder(o.id, 'APROBADA', o.cantidad_sugerida)
        if (res.unauthorized) {
          handleUnauthorizedResponse()
          return
        }
        if (res.offline) {
          offlineHit = true
          break
        }
        if (res.ok) {
          approved++
        } else {
          failed++
        }
      }

      await syncAllFromBackend()

      if (offlineHit) {
        setServerState('offline')
        showToast(
          approved > 0
            ? `Conexión interrumpida tras aprobar ${approved} orden(es).`
            : 'Sin conexión al servidor. No se aprobaron órdenes.',
          'error'
        )
        return
      }

      if (failed > 0) {
        showToast(
          `Aprobación parcial: ${approved} aprobadas y ${failed} rechazadas por el servidor.`,
          'warning'
        )
      } else {
        showToast(`${approved} órdenes aprobadas y sincronizadas con el servidor.`, 'success')
      }
    } finally {
      setIsBusy(false)
    }
  }, [
    canApproveOrders,
    handleUnauthorizedResponse,
    isBusy,
    orders,
    selectedBranch,
    showToast,
    syncAllFromBackend,
  ])

  const handleReplenishProduct = useCallback(
    async (product: CatalogProduct) => {
      if (!canAdjustStore) {
        showToast(
          'Inicia sesión como Gerente de Operaciones o Encargado de Tienda para generar órdenes.',
          'warning'
        )
        setLoginOpen(true)
        return
      }
      if (isBusy) return

      setIsBusy(true)
      try {
        const qty = Math.max(
          5,
          Math.round(product.ventas_semanales_base * 1.5) + product.stock_seguridad - product.stock_actual
        )
        const res = await api.createOrder({
          sku_codigo: product.sku_id,
          sucursal_id: product.sucursal_id,
          cantidad_sugerida: qty,
          evento_estacional: 'Reposición manual prioritaria',
        })

        if (res.unauthorized) {
          handleUnauthorizedResponse()
          return
        }
        if (res.offline) {
          setServerState('offline')
          showToast('Sin conexión al servidor. No se pudo crear la orden.', 'error')
          return
        }
        if (!res.ok) {
          showToast(res.error || 'No se pudo crear la orden en el servidor.', 'error')
          return
        }

        await syncAllFromBackend()
        showToast(`Orden generada en servidor para ${product.sku_id}.`, 'success')
        setPage('replenishment')
      } finally {
        setIsBusy(false)
      }
    },
    [canAdjustStore, handleUnauthorizedResponse, isBusy, showToast, syncAllFromBackend]
  )

  const handleConfirmStockCount = useCallback(
    async (item: CatalogProduct, newStock: number | null): Promise<boolean> => {
      if (!canAdjustStore) {
        showToast(
          'Inicia sesión como Encargado de Tienda o Gerente de Operaciones para confirmar stock.',
          'warning'
        )
        setLoginOpen(true)
        return false
      }
      if (isBusy) return false

      setIsBusy(true)
      try {
        const finalStock = newStock !== null ? newStock : item.stock_actual
        const res = await api.adjustStoreCount(
          item.sku_id,
          finalStock,
          item.sucursal_id,
          newStock !== null ? 'Ajuste físico desde módulo tienda' : 'Conteo verificado en góndola'
        )

        if (res.unauthorized) {
          handleUnauthorizedResponse()
          return false
        }
        if (res.offline) {
          setServerState('offline')
          showToast('Sin conexión al servidor. El conteo no fue guardado.', 'error')
          return false
        }
        if (!res.ok) {
          showToast(res.error || 'Permisos insuficientes para ajustar stock en esta sucursal.', 'error')
          return false
        }

        const nowTime = new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })
        const targetKey = productKey(item)
        const actor = user?.nombre || 'Operación de Turno'
        setProducts((prev) =>
          prev.map((p) =>
            productKey(p) !== targetKey
              ? p
              : {
                  ...p,
                  stock_actual: finalStock,
                  conteo_confirmado: true,
                  fecha_conteo: `Hoy, ${nowTime}`,
                  auditado_por: actor,
                }
          )
        )

        await syncAllFromBackend()
        showToast(`Conteo confirmado para ${item.sku_id} (${finalStock} u.).`, 'success')
        return true
      } finally {
        setIsBusy(false)
      }
    },
    [canAdjustStore, handleUnauthorizedResponse, isBusy, showToast, syncAllFromBackend, user?.nombre]
  )

  const handleRecordStoreSale = useCallback(
    async (item: CatalogProduct, units = 1): Promise<boolean> => {
      if (!canAdjustStore) {
        showToast(
          'Inicia sesión como Gerente de Operaciones o Encargado de Tienda para registrar ventas.',
          'warning'
        )
        setLoginOpen(true)
        return false
      }
      if (isBusy) return false

      if (item.stock_actual < units) {
        showToast(`Stock insuficiente para registrar venta de ${item.sku_id}.`, 'warning')
        return false
      }

      setIsBusy(true)
      try {
        const res = await api.recordStoreSale(item.sku_id, units, item.sucursal_id)
        if (res.unauthorized) {
          handleUnauthorizedResponse()
          return false
        }
        if (res.offline) {
          setServerState('offline')
          showToast('Sin conexión al servidor. La venta no fue registrada.', 'error')
          return false
        }
        if (!res.ok) {
          showToast(res.error || 'El servidor rechazó el registro de venta.', 'error')
          return false
        }

        const nextStock =
          res.newStock !== undefined ? res.newStock : Math.max(0, item.stock_actual - units)
        const targetKey = productKey(item)
        const nowTime = new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })

        setProducts((prev) =>
          prev.map((p) =>
            productKey(p) !== targetKey
              ? p
              : {
                  ...p,
                  stock_actual: nextStock,
                  fecha_conteo: `Hoy, ${nowTime}`,
                }
          )
        )

        await syncAllFromBackend()
        showToast(`Venta registrada (−${units} u.) en ${item.sku_id}. Stock actual: ${nextStock} u.`, 'success')
        return true
      } finally {
        setIsBusy(false)
      }
    },
    [canAdjustStore, handleUnauthorizedResponse, isBusy, showToast, syncAllFromBackend]
  )

  const triggerAutomatedDemo = useCallback(() => {
    if (!canApproveOrders) {
      showToast('Inicia sesión como Gerente de Operaciones para ejecutar el flujo predictivo.', 'warning')
      setLoginOpen(true)
      return
    }
    clearDemoTimers()
    setDemoModal(true)
    setDemoStep(1)

    const t1 = window.setTimeout(() => {
      setDemoStep(2)
      const t2 = window.setTimeout(async () => {
        setDemoStep(3)
        const result = await runBatchPrediction(4)
        if (result) {
          setDemoStep(4)
        } else {
          setDemoModal(false)
        }
      }, 450)
      demoTimersRef.current.push(t2)
    }, 450)
    demoTimersRef.current.push(t1)
  }, [canApproveOrders, clearDemoTimers, runBatchPrediction, showToast])

  const handleResetDemoData = useCallback(async () => {
    try {
      localStorage.removeItem(tenantKeys.products)
      localStorage.removeItem(tenantKeys.orders)
      localStorage.removeItem(tenantKeys.audit)
    } catch {
      // Ignorar
    }
    await syncAllFromBackend()
    showToast('Caché local limpiada y datos resincronizados desde el servidor.', 'info')
  }, [showToast, syncAllFromBackend, tenantKeys])

  const handleRegisterNewAudit = useCallback(async () => {
    if (!canIngestData) {
      showToast(
        'Registrar un cierre formal de auditoría requiere perfil Gerente de Operaciones o Administrador TI.',
        'warning'
      )
      setLoginOpen(true)
      return
    }
    if (isBusy) return

    setIsBusy(true)
    try {
      const res = await api.createEmployeeAuditLog({
        tipo_gestion: 'Cierre de Inventario Físico',
        sucursal: user?.cadena_nombre || 'Red SportStock',
        terminal: 'Panel Gerencial Web',
        detalle: `Conteo físico consolidado sobre ${products.length} SKUs del catálogo activo.`,
        estado: 'VERIFICADO',
      })
      if (res.unauthorized) {
        handleUnauthorizedResponse()
        return
      }
      if (res.offline) {
        setServerState('offline')
        showToast('Sin conexión al servidor. No se pudo guardar el registro de auditoría.', 'error')
        return
      }
      if (!res.ok) {
        showToast(res.error || 'No se pudo registrar auditoría.', 'error')
        return
      }
      await syncAllFromBackend()
      showToast('Nuevo cierre de auditoría registrado en el servidor.', 'success')
    } finally {
      setIsBusy(false)
    }
  }, [
    canIngestData,
    handleUnauthorizedResponse,
    isBusy,
    products.length,
    showToast,
    syncAllFromBackend,
    user?.cadena_nombre,
  ])

  const pendingOrdersCount = useMemo(
    () => orders.filter((o) => o.estado === 'PENDIENTE').length,
    [orders]
  )
  const criticalCount = useMemo(
    () =>
      products.filter(
        (p) => p.stock_actual === 0 || p.stock_actual <= Math.ceil(p.stock_minimo * 0.5)
      ).length,
    [products]
  )
  const responsibleName = user?.nombre || 'Operación de Turno'

  const insightTitle = dashboardData?.insight?.titulo || 'Resumen del motor predictivo'
  const insightMessage =
    dashboardData?.insight?.mensaje ||
    `Se detectan ${criticalCount} SKU(s) en riesgo crítico y ${pendingOrdersCount} orden(es) de reposición pendientes de revisión.`

  const renderPage = () => {
    switch (page) {
      case 'dashboard':
        return (
          <DashboardPage
            user={user}
            dashboardData={dashboardData}
            products={products}
            orders={orders}
            branches={branches}
            canApproveOrders={canApproveOrders}
            isBusy={isBusy}
            selectedBranch={selectedBranch}
            setSelectedBranch={setSelectedBranch}
            onResolveOrder={handleResolveOrder}
            onApproveAllOrders={handleApproveAllOrders}
            onOpenInsight={() => setInsightOpen(true)}
            onTriggerDemo={triggerAutomatedDemo}
            onNavigate={setPage}
          />
        )
      case 'inventory':
        return (
          <InventoryPage
            products={products}
            branches={branches}
            selectedBranch={selectedBranch}
            setSelectedBranch={setSelectedBranch}
            onReplenishProduct={handleReplenishProduct}
            onSimulateProduct={(skuId) => {
              setSelectedPredictionSku(skuId)
              setPage('prediction')
            }}
          />
        )
      case 'prediction':
        return (
          <PredictionPage
            products={products}
            selectedSku={selectedPredictionSku}
            setSelectedSku={setSelectedPredictionSku}
            onRunBatchPrediction={runBatchPrediction}
          />
        )
      case 'replenishment':
        return (
          <ReplenishmentPage
            orders={orders}
            canApproveOrders={canApproveOrders}
            isBusy={isBusy}
            onRequireLogin={() => setLoginOpen(true)}
            onResolveOrder={handleResolveOrder}
            onApproveAll={handleApproveAllOrders}
            onRunPrediction={() => {
              void runBatchPrediction(4)
            }}
          />
        )
      case 'store':
        return (
          <StoreAppPage
            products={products}
            branches={branches}
            teamMembers={TEAM_MEMBERS}
            latestAudit={auditLogs[0]}
            responsibleName={responsibleName}
            defaultBranchId={user?.sucursal_id}
            canAdjustStore={canAdjustStore}
            isBusy={isBusy}
            serverOnline={serverState === 'online'}
            onRequireLogin={() => setLoginOpen(true)}
            onConfirmStockCount={handleConfirmStockCount}
            onRecordStoreSale={handleRecordStoreSale}
            onShowToast={showToast}
          />
        )
      case 'integration':
        return (
          <IntegrationsPage
            products={products}
            batchRows={batchRows}
            canIngestData={canIngestData}
            serverOnline={serverState === 'online'}
            persistenceMode={persistenceMode}
            onRequireLogin={() => setLoginOpen(true)}
            onRefreshFromBackend={() => syncAllFromBackend()}
            onShowToast={showToast}
          />
        )
      case 'audit':
        return (
          <AuditPage
            products={products}
            branches={branches}
            auditLogs={auditLogs}
            teamMembers={TEAM_MEMBERS}
            canRegisterAudit={canIngestData}
            onRegisterNewAudit={handleRegisterNewAudit}
            onShowToast={showToast}
          />
        )
      case 'settings':
        return <SettingsPage onResetDemoData={handleResetDemoData} />
    }
  }

  return (
    <div className="min-h-screen bg-[var(--bg-app)] text-slate-900 dark:text-slate-100 flex flex-col xl:flex-row transition-colors">
      <Sidebar
        page={page}
        setPage={setPage}
        pendingOrdersCount={pendingOrdersCount}
        productCount={products.length}
        user={user}
        onOpenLogin={() => setLoginOpen(true)}
        onLogout={() => handleLogout()}
      />

      <MobileDrawer
        isOpen={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        page={page}
        setPage={setPage}
        pendingOrdersCount={pendingOrdersCount}
        productCount={products.length}
        user={user}
        onOpenLogin={() => setLoginOpen(true)}
        onLogout={() => handleLogout()}
      />

      <div className="min-w-0 flex-1 flex flex-col">
        <Topbar
          page={page}
          setPage={setPage}
          user={user}
          onOpenLogin={() => setLoginOpen(true)}
          onLogout={() => handleLogout()}
          onOpenSearch={() => setSearchOpen(true)}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        {serverState === 'waking' && (
          <div
            role="status"
            className="bg-sky-50 dark:bg-sky-500/10 border-b border-sky-200 dark:border-sky-500/20 px-4 sm:px-6 py-2 text-xs text-sky-900 dark:text-sky-200 flex items-center justify-between gap-3"
          >
            <span>
              Activando servidor en la nube. El primer inicio puede tardar algunos segundos...
            </span>
          </div>
        )}

        {serverState === 'offline' && (
          <div
            role="alert"
            className="bg-amber-50 dark:bg-amber-500/10 border-b border-amber-200 dark:border-amber-500/20 px-4 sm:px-6 py-2 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3"
          >
            <span>
              Sin conexión con el servidor API. Visualizando datos locales en modo de solo lectura.
            </span>
            <button
              type="button"
              onClick={() => {
                setServerState('waking')
                void syncAllFromBackend()
              }}
              className="secondary-button text-xs py-1 px-2.5"
            >
              Reintentar conexión
            </button>
          </div>
        )}

        {serverState === 'online' && persistenceMode === 'MEMORIA_DEMO' && (
          <div
            role="status"
            className="bg-slate-100 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-1.5 text-[11px] text-slate-700 dark:text-slate-300"
          >
            Modo demostración en memoria activo en el servidor API. Los cambios se reinician al redesplegar hasta configurar la clave de servicio PostgreSQL.
          </div>
        )}

        <Suspense fallback={<PageLoader />}>{renderPage()}</Suspense>
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 bg-white dark:bg-slate-900 border border-emerald-500/40 text-slate-900 dark:text-white px-4 py-3 rounded-xl shadow-2xl text-xs font-medium flex items-center gap-2.5 max-w-sm"
        >
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full shrink-0 ${
              toast.type === 'error'
                ? 'bg-red-500 dark:bg-red-400'
                : toast.type === 'warning'
                ? 'bg-amber-500 dark:bg-amber-400'
                : 'bg-emerald-500 dark:bg-emerald-400'
            }`}
          />
          <span>{toast.msg}</span>
        </div>
      )}

      <LoginModal
        isOpen={loginOpen}
        onClose={() => setLoginOpen(false)}
        onLoginSuccess={(newUser) => {
          setUser(newUser)
          setSelectedBranch('TODAS')
          setDashboardData(null)
          showToast(`Sesión iniciada: ${newUser.nombre} (${newUser.cadena_nombre})`, 'success')
        }}
      />

      <InsightModal
        isOpen={insightOpen}
        onClose={() => setInsightOpen(false)}
        insightTitle={insightTitle}
        insightMessage={insightMessage}
        criticalCount={criticalCount}
        pendingOrdersCount={pendingOrdersCount}
      />

      <SearchModal
        isOpen={searchOpen}
        onClose={() => setSearchOpen(false)}
        products={products}
        branches={branches}
        onSelectProduct={(skuId) => {
          setSelectedPredictionSku(skuId)
          setPage('prediction')
        }}
      />

      <GherkinDemoModal
        isOpen={demoModal}
        step={demoStep}
        onClose={() => {
          clearDemoTimers()
          setDemoModal(false)
        }}
        onGoToOrders={() => {
          clearDemoTimers()
          setDemoModal(false)
          setPage('replenishment')
        }}
      />
    </div>
  )
}

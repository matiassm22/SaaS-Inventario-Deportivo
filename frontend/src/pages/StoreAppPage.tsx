import { useEffect, useMemo, useRef, useState } from 'react'
import { useTheme } from '../context/ThemeContext'
import type { Branch, CatalogProduct, EmployeeAuditLog, TeamMember } from '../types/inventory'
import { productKey } from '../utils/mappers'
import { Icon } from '../components/Icons'
import { AdjustCountModal, TeamModal } from '../components/Modals'

type KpiFilter = 'ALL' | 'CRITICO' | 'PREVENTIVO' | 'OPTIMO' | 'SOBRESTOCK'
type StatusTab = 'ALL' | 'CONFIRMADOS' | 'PENDIENTES'

export function StoreAppPage({
  products,
  branches,
  teamMembers,
  latestAudit,
  responsibleName,
  defaultBranchId,
  canAdjustStore,
  isBusy,
  serverOnline,
  onRequireLogin,
  onConfirmStockCount,
  onRecordStoreSale,
  onShowToast,
}: {
  products: CatalogProduct[]
  branches: Branch[]
  teamMembers: TeamMember[]
  latestAudit?: EmployeeAuditLog
  responsibleName: string
  defaultBranchId?: string
  canAdjustStore: boolean
  isBusy: boolean
  serverOnline: boolean
  onRequireLogin: () => void
  onConfirmStockCount: (item: CatalogProduct, newStock: number | null) => Promise<boolean>
  onRecordStoreSale: (item: CatalogProduct, units?: number) => Promise<boolean>
  onShowToast: (msg: string, type?: 'success' | 'info' | 'warning' | 'error') => void
}) {
  const { resolvedTheme, toggleTheme } = useTheme()
  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    defaultBranchId || branches[0]?.codigo || 'SUC-01'
  )
  const [searchQuery, setSearchQuery] = useState('')
  const [filterKPI, setFilterKPI] = useState<KpiFilter>('ALL')
  const [statusTab, setStatusTab] = useState<StatusTab>('ALL')
  const [scannedSku, setScannedSku] = useState('')
  const [scanResult, setScanResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [scanning, setScanning] = useState(false)
  const [isPhoneFrame, setIsPhoneFrame] = useState(true)
  const [showTeamModal, setShowTeamModal] = useState(false)
  const [modalItem, setModalItem] = useState<CatalogProduct | null>(null)
  const scanTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (branches.length === 0) return
    const validCurrent = branches.some((b) => b.codigo === selectedBranchId || b.id === selectedBranchId)
    if (!validCurrent) {
      const preferred =
        defaultBranchId && branches.some((b) => b.codigo === defaultBranchId || b.id === defaultBranchId)
          ? defaultBranchId
          : branches[0].codigo
      setSelectedBranchId(preferred)
    }
  }, [branches, defaultBranchId, selectedBranchId])

  useEffect(() => {
    return () => {
      if (scanTimerRef.current !== null) {
        window.clearTimeout(scanTimerRef.current)
      }
    }
  }, [])

  const currentBranch = useMemo(
    () =>
      branches.find((b) => b.codigo === selectedBranchId || b.id === selectedBranchId) ||
      branches[0] || {
        id: selectedBranchId,
        codigo: selectedBranchId,
        nombre: `Sucursal ${selectedBranchId}`,
        ciudad: 'Santiago',
        lead_time_dias: 3,
      },
    [branches, selectedBranchId]
  )

  const branchItems = useMemo(() => {
    const inBranch = products.filter((p) => p.sucursal_id === selectedBranchId)
    return inBranch.length > 0 ? inBranch : products
  }, [products, selectedBranchId])

  const shortcutSkus = useMemo(() => {
    const unique: string[] = []
    for (const item of branchItems) {
      if (!unique.includes(item.sku_id)) {
        unique.push(item.sku_id)
      }
      if (unique.length >= 5) break
    }
    return unique
  }, [branchItems])

  const counts = useMemo(() => {
    const criticos = branchItems.filter(
      (p) => p.stock_actual === 0 || p.stock_actual <= Math.ceil(p.stock_minimo * 0.5)
    ).length
    const preventivos = branchItems.filter(
      (p) => p.stock_actual > Math.ceil(p.stock_minimo * 0.5) && p.stock_actual <= p.stock_minimo
    ).length
    const sobrestock = branchItems.filter(
      (p) => p.stock_minimo > 0 && p.stock_actual > p.stock_minimo * 2.5
    ).length
    const optimos = branchItems.filter(
      (p) =>
        p.stock_actual > p.stock_minimo && !(p.stock_minimo > 0 && p.stock_actual > p.stock_minimo * 2.5)
    ).length
    const confirmados = branchItems.filter((p) => p.conteo_confirmado).length
    return { criticos, preventivos, optimos, sobrestock, confirmados, total: branchItems.length }
  }, [branchItems])

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return branchItems.filter((p) => {
      const matchSearch =
        q === '' ||
        p.nombre.toLowerCase().includes(q) ||
        p.sku_id.toLowerCase().includes(q) ||
        p.disciplina.toLowerCase().includes(q)

      const isCrit = p.stock_actual === 0 || p.stock_actual <= Math.ceil(p.stock_minimo * 0.5)
      const isPrev = !isCrit && p.stock_actual <= p.stock_minimo
      const isOver = p.stock_minimo > 0 && p.stock_actual > p.stock_minimo * 2.5
      const isOpt = p.stock_actual > p.stock_minimo && !isOver

      let matchKpi = true
      if (filterKPI === 'CRITICO') matchKpi = isCrit
      else if (filterKPI === 'PREVENTIVO') matchKpi = isPrev
      else if (filterKPI === 'OPTIMO') matchKpi = isOpt
      else if (filterKPI === 'SOBRESTOCK') matchKpi = isOver

      let matchStatus = true
      if (statusTab === 'CONFIRMADOS') matchStatus = p.conteo_confirmado
      else if (statusTab === 'PENDIENTES') matchStatus = !p.conteo_confirmado

      return matchSearch && matchKpi && matchStatus
    })
  }, [branchItems, searchQuery, filterKPI, statusTab])

  const handleQuickConfirm = async (item: CatalogProduct) => {
    if (!canAdjustStore) {
      onShowToast('Inicia sesión como Encargado de Tienda o Gerente de Operaciones para confirmar stock.', 'warning')
      onRequireLogin()
      return
    }
    await onConfirmStockCount(item, null)
  }

  const handleAdjustConfirm = async (item: CatalogProduct, newCount: number) => {
    if (!canAdjustStore) {
      onShowToast('Inicia sesión como Encargado de Tienda o Gerente de Operaciones para ajustar stock.', 'warning')
      onRequireLogin()
      return
    }
    const ok = await onConfirmStockCount(item, newCount)
    if (ok) {
      setModalItem(null)
    }
  }

  const handleSimulateScan = (skuToScan?: string) => {
    const target = (skuToScan || scannedSku).trim().toUpperCase()
    if (!target || scanning || isBusy) return

    if (!canAdjustStore) {
      onShowToast('Inicia sesión como Encargado de Tienda o Gerente de Operaciones para confirmar escaneos.', 'warning')
      onRequireLogin()
      return
    }

    setScanning(true)
    setScanResult(null)

    if (scanTimerRef.current !== null) {
      window.clearTimeout(scanTimerRef.current)
    }

    scanTimerRef.current = window.setTimeout(async () => {
      scanTimerRef.current = null
      const found =
        branchItems.find((i) => i.sku_id.toUpperCase() === target) ||
        products.find((i) => i.sku_id.toUpperCase() === target)
      if (!found) {
        setScanning(false)
        setScanResult({
          ok: false,
          text: `El código ${target} no corresponde a un SKU registrado en el catálogo activo.`,
        })
        return
      }

      const confirmed = await onConfirmStockCount(found, null)
      setScanning(false)
      if (confirmed) {
        setScanResult({
          ok: true,
          text: `Código ${found.sku_id} verificado. "${found.nombre}" confirmado en góndola (${found.stock_actual} u.).`,
        })
      } else {
        setScanResult({
          ok: false,
          text: `No fue posible confirmar ${found.sku_id} en el servidor. Verifica tus permisos o sucursal asignada.`,
        })
      }
    }, 350)
  }

  return (
    <main className="page-wrap">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="eyebrow text-emerald-700 dark:text-emerald-400 mb-1.5">Módulo de Sala de Ventas</p>
          <h1 className="page-title">SportStock Móvil — Modo Tienda</h1>
          <p className="page-subtitle">
            Semáforo operativo, conteo físico con ajuste manual, trazabilidad de turno y simulador de lectura de códigos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setIsPhoneFrame((v) => !v)}
            className="hidden lg:inline-flex secondary-button text-xs h-[38px]"
          >
            <Icon name="store" size={14} />
            {isPhoneFrame ? 'Vista Expandida' : 'Vista Compacta'}
          </button>

          <select
            aria-label="Seleccionar sucursal de tienda"
            value={selectedBranchId}
            onChange={(e) => setSelectedBranchId(e.target.value)}
            className="select-pill outline-none cursor-pointer"
          >
            {branches.map((b) => (
              <option key={b.codigo} value={b.codigo}>
                {b.nombre}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 mt-6 items-start">
        <div className={`${isPhoneFrame ? 'lg:col-span-6 flex justify-center' : 'lg:col-span-7'}`}>
          <div
            className={`w-full transition-all duration-300 ${
              isPhoneFrame
                ? 'panel p-4 sm:p-5 flex flex-col lg:max-w-[405px] lg:h-[760px] lg:bg-slate-900 lg:rounded-[40px] lg:p-3 lg:border-[3px] lg:border-slate-700 lg:shadow-2xl'
                : 'panel p-4 sm:p-5 flex flex-col'
            }`}
          >
            <div
              className={`w-full flex-1 flex flex-col overflow-hidden transition-colors ${
                isPhoneFrame
                  ? 'lg:bg-[#f8fafc] lg:dark:bg-[#0b0f19] lg:rounded-[30px] lg:border lg:border-slate-200 lg:dark:border-slate-800/80'
                  : ''
              }`}
            >
              <div className="flex-1 lg:overflow-y-auto p-1 sm:p-4 space-y-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[11px] font-mono font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider">
                      SPORTSTOCK AI · MÓVIL TIENDA
                    </span>
                    <h2 className="text-lg font-semibold text-slate-900 dark:text-white leading-tight truncate">
                      {currentBranch.nombre}
                    </h2>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={toggleTheme}
                      aria-label={
                        resolvedTheme === 'dark'
                          ? 'Cambiar a modo claro en tienda'
                          : 'Cambiar a modo oscuro en tienda'
                      }
                      title={resolvedTheme === 'dark' ? 'Modo Claro en Tienda' : 'Modo Oscuro en Tienda'}
                      className="w-8 h-8 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 grid place-items-center transition-colors"
                    >
                      <Icon name={resolvedTheme === 'dark' ? 'sun' : 'moon'} size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowTeamModal(true)}
                      className="text-[11px] font-semibold px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-emerald-700 dark:text-emerald-300 border border-slate-200 dark:border-slate-700 shrink-0 flex items-center gap-1"
                    >
                      <Icon name="users" size={12} />
                      Turno ({teamMembers.length})
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <Icon
                    name="search"
                    size={14}
                    className="absolute left-3 top-2.5 text-slate-400 dark:text-slate-500"
                  />
                  <input
                    type="text"
                    aria-label="Buscar producto, SKU o disciplina en sala"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar producto, SKU o disciplina..."
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl pl-8 pr-8 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-emerald-500"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      aria-label="Limpiar búsqueda de tienda"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-2 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    >
                      <Icon name="x" size={14} />
                    </button>
                  )}
                </div>

                <div className="rounded-xl bg-emerald-50/80 dark:bg-slate-900/90 border border-emerald-200 dark:border-emerald-500/25 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-emerald-800 dark:text-emerald-400 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
                      Último Inventario Realizado
                    </span>
                    <span className="font-mono text-slate-600 dark:text-slate-400">
                      {latestAudit?.timestamp ||
                        branchItems.find((i) => i.fecha_conteo)?.fecha_conteo ||
                        'Turno actual'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] pt-1 border-t border-emerald-200/70 dark:border-slate-800">
                    <span className="text-slate-700 dark:text-slate-300 truncate">
                      Responsable: <strong className="text-slate-900 dark:text-white">{responsibleName}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowTeamModal(true)}
                      className="text-emerald-700 dark:text-emerald-400 hover:underline font-medium shrink-0 ml-2"
                    >
                      Ver perfiles
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <button
                    type="button"
                    aria-pressed={filterKPI === 'CRITICO'}
                    onClick={() => setFilterKPI(filterKPI === 'CRITICO' ? 'ALL' : 'CRITICO')}
                    className={`rounded-xl p-2 text-left border transition-all ${
                      filterKPI === 'CRITICO'
                        ? 'bg-red-50 border-red-500 ring-1 ring-red-500 dark:bg-red-500/15'
                        : 'bg-white border-slate-200 hover:border-red-300 dark:bg-slate-900 dark:border-slate-800 dark:hover:border-red-500/40'
                    }`}
                  >
                    <div className="text-base font-bold font-mono text-red-700 dark:text-red-400">
                      {counts.criticos}
                    </div>
                    <div className="text-[11px] text-slate-700 dark:text-slate-300 font-medium">Críticos</div>
                  </button>

                  <button
                    type="button"
                    aria-pressed={filterKPI === 'PREVENTIVO'}
                    onClick={() => setFilterKPI(filterKPI === 'PREVENTIVO' ? 'ALL' : 'PREVENTIVO')}
                    className={`rounded-xl p-2 text-left border transition-all ${
                      filterKPI === 'PREVENTIVO'
                        ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-500 dark:bg-amber-500/15'
                        : 'bg-white border-slate-200 hover:border-amber-300 dark:bg-slate-900 dark:border-slate-800 dark:hover:border-amber-500/40'
                    }`}
                  >
                    <div className="text-base font-bold font-mono text-amber-700 dark:text-amber-400">
                      {counts.preventivos}
                    </div>
                    <div className="text-[11px] text-slate-700 dark:text-slate-300 font-medium">Preventivos</div>
                  </button>

                  <button
                    type="button"
                    aria-pressed={filterKPI === 'OPTIMO'}
                    onClick={() => setFilterKPI(filterKPI === 'OPTIMO' ? 'ALL' : 'OPTIMO')}
                    className={`rounded-xl p-2 text-left border transition-all ${
                      filterKPI === 'OPTIMO'
                        ? 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-500 dark:bg-emerald-500/15'
                        : 'bg-white border-slate-200 hover:border-emerald-300 dark:bg-slate-900 dark:border-slate-800 dark:hover:border-emerald-500/40'
                    }`}
                  >
                    <div className="text-base font-bold font-mono text-emerald-700 dark:text-emerald-400">
                      {counts.optimos}
                    </div>
                    <div className="text-[11px] text-slate-700 dark:text-slate-300 font-medium">Óptimos</div>
                  </button>

                  <button
                    type="button"
                    aria-pressed={filterKPI === 'SOBRESTOCK'}
                    onClick={() => setFilterKPI(filterKPI === 'SOBRESTOCK' ? 'ALL' : 'SOBRESTOCK')}
                    className={`rounded-xl p-2 text-left border transition-all ${
                      filterKPI === 'SOBRESTOCK'
                        ? 'bg-sky-50 border-sky-500 ring-1 ring-sky-500 dark:bg-sky-500/15'
                        : 'bg-white border-slate-200 hover:border-sky-300 dark:bg-slate-900 dark:border-slate-800 dark:hover:border-sky-500/40'
                    }`}
                  >
                    <div className="text-base font-bold font-mono text-sky-700 dark:text-sky-400">
                      {counts.sobrestock}
                    </div>
                    <div className="text-[11px] text-slate-700 dark:text-slate-300 font-medium">Sobrestock</div>
                  </button>
                </div>

                <div className="tabs w-full">
                  <button
                    type="button"
                    aria-pressed={statusTab === 'ALL'}
                    onClick={() => setStatusTab('ALL')}
                    className={`flex-1 ${statusTab === 'ALL' ? 'active font-semibold' : ''}`}
                  >
                    Todas ({counts.total})
                  </button>
                  <button
                    type="button"
                    aria-pressed={statusTab === 'CONFIRMADOS'}
                    onClick={() => setStatusTab('CONFIRMADOS')}
                    className={`flex-1 ${
                      statusTab === 'CONFIRMADOS'
                        ? 'active font-semibold text-emerald-700 dark:text-emerald-400'
                        : ''
                    }`}
                  >
                    Confirmados ({counts.confirmados})
                  </button>
                  <button
                    type="button"
                    aria-pressed={statusTab === 'PENDIENTES'}
                    onClick={() => setStatusTab('PENDIENTES')}
                    className={`flex-1 ${
                      statusTab === 'PENDIENTES'
                        ? 'active font-semibold text-amber-800 dark:text-amber-400'
                        : ''
                    }`}
                  >
                    Pendientes ({counts.total - counts.confirmados})
                  </button>
                </div>

                <div className="space-y-2.5">
                  {filteredItems.length === 0 ? (
                    <div className="text-center py-8 text-xs text-slate-600 dark:text-slate-400">
                      No hay productos para este filtro.{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setFilterKPI('ALL')
                          setStatusTab('ALL')
                          setSearchQuery('')
                        }}
                        className="text-emerald-700 dark:text-emerald-400 underline"
                      >
                        Restablecer
                      </button>
                    </div>
                  ) : (
                    filteredItems.map((item) => {
                      const isCrit =
                        item.stock_actual === 0 || item.stock_actual <= Math.ceil(item.stock_minimo * 0.5)
                      const isPrev = !isCrit && item.stock_actual <= item.stock_minimo
                      const isOver = item.stock_minimo > 0 && item.stock_actual > item.stock_minimo * 2.5
                      const badgeClass = isCrit
                        ? 'status-badge critical'
                        : isPrev
                        ? 'status-badge warning'
                        : isOver
                        ? 'status-badge bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300'
                        : 'status-badge success'
                      const badgeLabel = isCrit
                        ? 'Crítico'
                        : isPrev
                        ? 'Preventivo'
                        : isOver
                        ? 'Sobrestock'
                        : 'Óptimo'

                      return (
                        <div
                          key={productKey(item)}
                          className="rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 p-3 space-y-2.5 shadow-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span className="text-xs font-semibold text-slate-900 dark:text-white truncate block">
                                {item.nombre}
                              </span>
                              <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400 mt-0.5">
                                {item.sku_id} · {item.disciplina}
                              </p>
                            </div>
                            <span className={`${badgeClass} shrink-0`}>{badgeLabel}</span>
                          </div>

                          <div className="flex items-center justify-between text-xs bg-slate-50 dark:bg-slate-950/70 rounded-lg px-2.5 py-1.5 border border-slate-200/80 dark:border-slate-800/70">
                            <span className="text-[11px] text-slate-600 dark:text-slate-400">
                              {item.conteo_confirmado ? 'Conteo confirmado' : 'Pendiente conteo'}
                            </span>
                            <span className="font-mono font-bold text-slate-900 dark:text-slate-200">
                              {item.stock_actual} u.{' '}
                              <span className="text-slate-600 dark:text-slate-400 font-normal">
                                / mín. {item.stock_minimo}
                              </span>
                            </span>
                          </div>

                          <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400">
                            <span className="truncate">
                              {item.auditado_por || 'Pendiente verificación de turno'}
                            </span>
                            <span className="font-mono shrink-0 ml-2">{item.fecha_conteo || 'Turno actual'}</span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {item.conteo_confirmado ? (
                              <div className="flex-1 text-center py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                                Verificado
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleQuickConfirm(item)}
                                className="flex-1 primary-button h-[32px] text-[11px] px-2"
                              >
                                Confirmar Stock
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onRecordStoreSale(item, 1)}
                              disabled={isBusy || item.stock_actual <= 0}
                              title="Registrar venta de 1 unidad y descontar stock"
                              className="secondary-button min-h-[32px] px-2.5 text-[11px] text-sky-700 border-sky-200 hover:bg-sky-50 dark:text-sky-300 dark:border-sky-500/30 dark:hover:bg-sky-500/10 disabled:opacity-40"
                            >
                              Venta (−1)
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setModalItem(item)}
                              className="secondary-button min-h-[32px] px-2.5 text-[11px]"
                            >
                              {item.conteo_confirmado ? 'Reajustar' : 'Ajustar'}
                            </button>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </div>

              <div className="bg-white dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 px-4 py-2.5 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400 shrink-0 mt-3 lg:mt-0">
                <span className="flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full ${serverOnline ? 'bg-emerald-500' : 'bg-amber-500'}`}
                    aria-hidden="true"
                  />
                  {serverOnline ? 'Conectado al servidor' : 'Sin conexión al servidor'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowTeamModal(true)}
                  className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline"
                >
                  Perfiles ({teamMembers.length})
                </button>
              </div>
            </div>
          </div>
        </div>

        <div
          className={`${
            isPhoneFrame ? 'lg:col-span-6' : 'lg:col-span-5'
          } panel p-4 sm:p-6 flex flex-col justify-between`}
        >
          <div>
            <h2 className="section-title">Simulador de lectura de códigos</h2>
            <p className="section-subtitle mt-0.5">
              Verificación rápida de SKU por código de barras integrada con el catálogo de {products.length} SKUs y la API.
            </p>

            <div className="scanner-frame mt-4">
              <div className="scanner-line" />
              <div className="text-center px-4 z-10">
                <Icon name="barcode" size={44} className="text-slate-400 mx-auto mb-2" />
                <p className="text-xs font-mono text-slate-200 font-semibold tracking-wider">
                  {scanning ? 'VERIFICANDO CÓDIGO...' : 'SIMULADOR WEB LISTO'}
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Ingresa un código SKU o usa los atajos de la sucursal activa
                </p>
              </div>
            </div>

            {scanResult && (
              <div
                role="status"
                className={`mt-3 p-2.5 rounded-lg text-xs leading-relaxed ${
                  scanResult.ok
                    ? 'bg-emerald-50 border border-emerald-200 text-emerald-800 dark:bg-emerald-500/10 dark:border-emerald-500/30 dark:text-emerald-300'
                    : 'bg-amber-50 border border-amber-200 text-amber-800 dark:bg-amber-500/10 dark:border-amber-500/30 dark:text-amber-300'
                }`}
              >
                {scanResult.text}
              </div>
            )}

            <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800">
              <p className="text-xs text-slate-600 dark:text-slate-400 mb-2">
                Simular lectura de código de barras:
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label="Código de barras o SKU a escanear"
                  value={scannedSku}
                  onChange={(e) => setScannedSku(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSimulateScan()
                  }}
                  placeholder={shortcutSkus.length > 0 ? `Ej: ${shortcutSkus.slice(0, 3).join(', ')}` : 'Ej: RUN-001'}
                  className="flex-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-600 outline-none uppercase font-mono focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => handleSimulateScan()}
                  disabled={scanning || isBusy || !scannedSku.trim()}
                  className="primary-button text-xs py-1.5 px-3 shrink-0 disabled:opacity-50"
                >
                  {scanning ? 'Verificando...' : 'Confirmar SKU'}
                </button>
              </div>

              {shortcutSkus.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2.5">
                  <span className="text-[11px] text-slate-600 dark:text-slate-400 self-center">Atajos:</span>
                  {shortcutSkus.map((sku) => (
                    <button
                      key={sku}
                      type="button"
                      disabled={scanning || isBusy}
                      onClick={() => {
                        setScannedSku(sku)
                        handleSimulateScan(sku)
                      }}
                      className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 border border-slate-200 dark:border-slate-700"
                    >
                      {sku}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-4 border-t border-slate-200 dark:border-slate-800/80 text-center mt-6">
            <div>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Simulador web</p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">Cámara en app Flutter</p>
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">API REST</p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">Actualización atómica</p>
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Trazabilidad</p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">Auditoría por turno</p>
            </div>
          </div>
        </div>
      </div>

      <TeamModal
        isOpen={showTeamModal}
        onClose={() => setShowTeamModal(false)}
        teamMembers={teamMembers}
        latestAudit={latestAudit}
      />
      <AdjustCountModal
        item={modalItem}
        responsibleName={responsibleName}
        onClose={() => setModalItem(null)}
        onConfirm={handleAdjustConfirm}
      />
    </main>
  )
}

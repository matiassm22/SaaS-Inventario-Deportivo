import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type BatchRowError, type PersistenceMode } from '../services/api'
import type { BatchAuditRow, CatalogProduct } from '../types/inventory'
import { Icon } from '../components/Icons'
import { downloadSafeCsv } from '../utils/csv'
import { productKey } from '../utils/mappers'

interface LastBatchReport {
  lotId: string
  source: string
  total: number
  processed: number
  failed: number
  errors: BatchRowError[]
}

const MAX_CSV_BYTES = 25 * 1024 * 1024

function buildSamplePosJson(products: CatalogProduct[]): string {
  const sampleItems = products.slice(0, 2).map((p, idx) => ({
    sku_id: p.sku_id,
    sucursal_id: p.sucursal_id,
    unidades_vendidas: idx === 0 ? 1 : 1,
  }))
  return JSON.stringify(
    {
      origen: 'POS_CAJA_01',
      lote_ventas:
        sampleItems.length > 0
          ? sampleItems
          : [{ sku_id: 'RUN-001', sucursal_id: 'SUC-01', unidades_vendidas: 1 }],
    },
    null,
    2
  )
}

export function IntegrationsPage({
  products,
  batchRows,
  canIngestData,
  serverOnline,
  persistenceMode,
  onRequireLogin,
  onRefreshFromBackend,
  onShowToast,
}: {
  products: CatalogProduct[]
  batchRows: BatchAuditRow[]
  canIngestData: boolean
  serverOnline: boolean
  persistenceMode: PersistenceMode | null
  onRequireLogin: () => void
  onRefreshFromBackend: () => Promise<void>
  onShowToast: (msg: string, type?: 'success' | 'info' | 'warning' | 'error') => void
}) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [uploadName, setUploadName] = useState<string | null>(null)
  const [uploadingCsv, setUploadingCsv] = useState(false)
  const [sendingPos, setSendingPos] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [discFilter, setDiscFilter] = useState<'TODAS' | 'FUTBOL' | 'RUNNING' | 'FITNESS'>('TODAS')
  const [lastBatchReport, setLastBatchReport] = useState<LastBatchReport | null>(null)
  const [jsonPayload, setJsonPayload] = useState(() => buildSamplePosJson(products))
  const [apiResponse, setApiResponse] = useState<{
    status: number
    msg: string
    tx: string
    tone: 'success' | 'warning' | 'error'
  } | null>(null)

  // Actualizar JSON de ejemplo al cambiar de inquilino
  const firstSkuKey = products[0] ? productKey(products[0]) : ''
  useEffect(() => {
    if (products.length > 0) {
      setJsonPayload(buildSamplePosJson(products))
    }
  }, [firstSkuKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const filteredProducts = useMemo(
    () => products.filter((p) => discFilter === 'TODAS' || p.disciplina === discFilter),
    [products, discFilter]
  )

  const handleFileUpload = async (file: File) => {
    if (!canIngestData) {
      onShowToast('Requiere perfil Gerente de Operaciones o Administrador TI para cargar lotes CSV.', 'warning')
      onRequireLogin()
      return
    }

    if (!file.name.toLowerCase().endsWith('.csv')) {
      onShowToast('Solo se admiten archivos con extensión .csv (UTF-8).', 'warning')
      return
    }

    if (file.size > MAX_CSV_BYTES) {
      onShowToast('El archivo supera el límite máximo permitido de 25 MB.', 'error')
      return
    }

    setUploadingCsv(true)
    setUploadName(file.name)
    try {
      const res = await api.uploadCsvBatch(file)

      if (res.offline) {
        onShowToast(
          'Sin conexión al servidor API. El archivo CSV no se procesó hasta restablecer la conexión.',
          'error'
        )
        return
      }

      if (!res.success) {
        onShowToast(res.message || 'Error al validar el lote CSV en el servidor.', 'error')
        if (res.unauthorized) onRequireLogin()
        return
      }

      const lotId = res.lotCode || `LT-${Date.now().toString().slice(-6)}`
      const total = res.total ?? 0
      const processed = res.processed ?? 0
      const failed = res.failed ?? 0
      const errors = res.errors ?? []

      setLastBatchReport({ lotId, source: file.name, total, processed, failed, errors })
      await onRefreshFromBackend()
      onShowToast(
        failed > 0
          ? `Lote ${lotId}: ${processed} filas válidas y ${failed} filas rechazadas.`
          : `Lote ${lotId} validado e ingresado (${processed} registros).`,
        failed > 0 ? 'warning' : 'success'
      )
    } finally {
      setUploadingCsv(false)
    }
  }

  const handleSendPosJson = async () => {
    if (!canIngestData) {
      onShowToast('Requiere perfil Gerente de Operaciones o Administrador TI para registrar ventas POS.', 'warning')
      onRequireLogin()
      return
    }

    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(jsonPayload) as Record<string, unknown>
    } catch {
      onShowToast('JSON inválido: revisa la sintaxis antes de enviar.', 'error')
      return
    }

    const lote = Array.isArray(parsed.lote_ventas)
      ? (parsed.lote_ventas as Array<{ sku_id?: unknown; sucursal_id?: unknown; unidades_vendidas?: unknown }>)
      : []

    if (lote.length === 0) {
      onShowToast('El JSON debe incluir "lote_ventas" con al menos 1 ítem.', 'warning')
      return
    }

    const errors: BatchRowError[] = []
    const validSales: Array<{ sku_id: string; sucursal_id: string; unidades: number }> = []

    lote.forEach((item, index) => {
      const sku = typeof item.sku_id === 'string' ? item.sku_id.trim().toUpperCase() : ''
      const requestedBranch = typeof item.sucursal_id === 'string' ? item.sucursal_id.trim() : undefined
      const units = Number(item.unidades_vendidas)

      if (!sku) {
        errors.push({ row: index + 1, error: 'sku_id es obligatorio.' })
        return
      }
      if (!Number.isInteger(units) || units <= 0 || units > 100000) {
        errors.push({ row: index + 1, error: `unidades_vendidas debe ser un entero positivo (${sku}).` })
        return
      }
      const prod =
        (requestedBranch
          ? products.find(
              (p) => p.sku_id.toUpperCase() === sku && p.sucursal_id === requestedBranch
            )
          : undefined) || products.find((p) => p.sku_id.toUpperCase() === sku)

      if (!prod) {
        errors.push({ row: index + 1, error: `SKU ${sku} no existe en el catálogo activo.` })
        return
      }
      validSales.push({ sku_id: prod.sku_id, sucursal_id: prod.sucursal_id, unidades: units })
    })

    if (validSales.length === 0) {
      setLastBatchReport({
        lotId: `POS-ERR-${Date.now().toString().slice(-5)}`,
        source: String(parsed.origen || 'POS_CAJA_01'),
        total: lote.length,
        processed: 0,
        failed: errors.length,
        errors,
      })
      onShowToast('Ningún ítem del JSON superó la validación de catálogo.', 'error')
      return
    }

    setSendingPos(true)
    try {
      let processed = 0
      let offlineHit = false
      let unauthorizedHit = false

      for (let i = 0; i < validSales.length; i++) {
        const sale = validSales[i]
        const res = await api.recordStoreSale(sale.sku_id, sale.unidades, sale.sucursal_id)
        if (res.ok) {
          processed++
        } else if (res.offline) {
          offlineHit = true
          errors.push({ row: i + 1, error: `Sin conexión al descontar ${sale.sku_id}.` })
          break
        } else {
          if (res.unauthorized) unauthorizedHit = true
          errors.push({
            row: i + 1,
            error: `${sale.sku_id}: ${res.error || 'rechazado por el servidor.'}`,
          })
        }
      }

      const tx = `POS-${Date.now().toString().slice(-6)}`
      if (offlineHit) {
        setApiResponse({ status: 0, msg: 'Sin conexión al servidor API', tx, tone: 'error' })
        onShowToast('Sin conexión al servidor. No se registraron las ventas POS.', 'error')
        return
      }

      if (unauthorizedHit) {
        onRequireLogin()
      }

      if (processed > 0) {
        await onRefreshFromBackend()
      }

      setLastBatchReport({
        lotId: tx,
        source: String(parsed.origen || 'POS_CAJA_01'),
        total: lote.length,
        processed,
        failed: errors.length,
        errors,
      })

      setApiResponse({
        status: errors.length === 0 ? 200 : processed > 0 ? 207 : 400,
        msg:
          errors.length === 0
            ? `Descontados ${processed} ítems en servidor`
            : `${processed} exitosos, ${errors.length} con error`,
        tx,
        tone: errors.length === 0 ? 'success' : processed > 0 ? 'warning' : 'error',
      })

      onShowToast(
        errors.length === 0
          ? `Venta POS procesada (${tx}) · Stock descontado atómicamente.`
          : `Venta POS parcial (${processed}/${lote.length}). Revisa el reporte de errores.`,
        errors.length === 0 ? 'success' : 'warning'
      )
    } finally {
      setSendingPos(false)
    }
  }

  const doSync = async () => {
    setSyncing(true)
    try {
      await onRefreshFromBackend()
      onShowToast('Catálogo y auditoría sincronizados desde el servidor API.', 'success')
    } finally {
      setSyncing(false)
    }
  }

  const handleExportHistory = () => {
    downloadSafeCsv(
      `auditoria_inventario_sportstock_${new Date().toISOString().slice(0, 10)}.csv`,
      ['ID Lote', 'Fecha', 'Origen', 'Registros', 'Estado'],
      batchRows.map((r) => [r.id, r.date, r.source, r.records, r.status])
    )
  }

  const handleDownloadTemplate = () => {
    const today = new Date().toISOString().slice(0, 10)
    downloadSafeCsv(
      'plantilla_ingesta_inventario.csv',
      [
        'sku_codigo',
        'nombre',
        'disciplina',
        'talla',
        'sucursal_codigo',
        'fecha',
        'unidades_vendidas',
        'stock_actual',
        'stock_minimo',
        'precio_unitario',
      ],
      [
        ['RUN-001', 'Nike Vaporfly 3', 'RUNNING', '42', 'SUC-01', today, 4, 3, 8, 189990],
        ['RUN-008', 'Cortaviento Trail Shield', 'RUNNING', 'M', 'SUC-01', today, 2, 6, 12, 49990],
        ['FUT-023', 'Balón Torneo Pro Match N°5', 'FUTBOL', 'Única', 'SUC-02', today, 5, 12, 18, 29990],
      ]
    )
  }

  return (
    <main className="page-wrap space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="eyebrow text-emerald-700 dark:text-emerald-400 mb-1.5">Centro de Datos B2B e Ingesta Dual</p>
          <h1 className="page-title">Integraciones, CSV y Simulador POS</h1>
          <p className="page-subtitle">
            Descuento atómico de ventas desde terminales POS, carga masiva CSV validada con Zod y sincronización con la API.
          </p>
        </div>
        <div className="sync-status shrink-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${serverOnline ? 'bg-emerald-500' : 'bg-amber-500'}`}
            aria-hidden="true"
          />
          <div>
            <p>{serverOnline ? 'API REST Activa' : 'API Sin Conexión'}</p>
            <small>
              {persistenceMode === 'SUPABASE_POSTGRESQL'
                ? 'PostgreSQL Cloud (Supabase)'
                : persistenceMode === 'MEMORIA_DEMO'
                ? 'Modo demostración en memoria'
                : 'Verificando persistencia'}
            </small>
          </div>
        </div>
      </div>

      {!canIngestData && (
        <div className="panel p-4 border-amber-300 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-amber-900 dark:text-amber-300">
            <Icon name="lock" size={16} className="shrink-0" />
            <span>
              <strong>Control de Acceso RBAC:</strong> La carga de planillas CSV y el envío de ventas POS requieren iniciar
              sesión con perfil <strong>Gerente de Operaciones</strong> o <strong>Administrador TI</strong>.
            </span>
          </div>
          <button type="button" onClick={onRequireLogin} className="primary-button h-[32px] px-3 text-xs">
            Cambiar perfil
          </button>
        </div>
      )}

      {lastBatchReport && (
        <div
          className={`panel p-5 space-y-3 border ${
            lastBatchReport.failed > 0
              ? 'border-amber-300 dark:border-amber-500/40 bg-amber-50/50 dark:bg-amber-500/5'
              : 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50/50 dark:bg-emerald-500/5'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                Reporte de Validación · Lote <span className="font-mono">{lastBatchReport.lotId}</span> (
                {lastBatchReport.source})
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Totales: <strong>{lastBatchReport.total}</strong> · Procesados:{' '}
                <strong className="text-emerald-700 dark:text-emerald-400">{lastBatchReport.processed}</strong> ·
                Rechazados:{' '}
                <strong className={lastBatchReport.failed > 0 ? 'text-red-700 dark:text-red-400' : ''}>
                  {lastBatchReport.failed}
                </strong>
              </p>
            </div>
            <button type="button" onClick={() => setLastBatchReport(null)} className="secondary-button text-xs py-1">
              Cerrar reporte
            </button>
          </div>

          {lastBatchReport.errors.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-amber-200 dark:border-amber-500/30 bg-white dark:bg-slate-950">
              <table className="min-w-full">
                <thead>
                  <tr>
                    <th className="w-24">Fila #</th>
                    <th>Motivo de rechazo</th>
                  </tr>
                </thead>
                <tbody>
                  {lastBatchReport.errors.map((err, idx) => (
                    <tr key={`${err.row}-${idx}`}>
                      <td className="font-mono font-semibold text-red-700 dark:text-red-400">Fila {err.row}</td>
                      <td className="font-mono text-xs text-slate-700 dark:text-slate-300">{err.error}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="panel p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between">
              <div className="integration-icon sap">
                <span>API</span>
              </div>
              <span className={`status-badge ${serverOnline ? 'success' : 'warning'}`}>
                <span className="badge-dot" />
                {serverOnline ? 'En línea' : 'Sin conexión'}
              </span>
            </div>
            <div className="mt-4">
              <h2 className="section-title">Sincronización API REST</h2>
              <p className="section-subtitle mt-1">
                Endpoint `/api/v1/ingesta/lote` compatible con integraciones ERP y exportaciones POS en CSV o JSON.
              </p>
            </div>
          </div>
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 mt-5">
            <div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">Último lote registrado</p>
              <p className="text-xs text-slate-800 dark:text-slate-200 mt-0.5">
                {batchRows[0]?.date || 'Sin lotes registrados'}
              </p>
            </div>
            <button type="button" onClick={doSync} disabled={syncing} className="secondary-button">
              <Icon name="refresh" size={14} className={syncing ? 'animate-spin' : ''} />
              {syncing ? 'Actualizando...' : 'Actualizar'}
            </button>
          </div>
        </div>

        <div className="panel p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="section-title">Vía 1: Carga Planilla CSV</h2>
                <p className="section-subtitle mt-0.5">Validación Zod · Hasta 25 MB</p>
              </div>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline shrink-0"
              >
                Plantilla .csv
              </button>
            </div>

            <button
              type="button"
              disabled={uploadingCsv}
              aria-label="Cargar archivo CSV de inventario"
              onClick={() => (canIngestData ? inputRef.current?.click() : onRequireLogin())}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const f = e.dataTransfer.files[0]
                if (f) handleFileUpload(f)
              }}
              className={`drop-zone mt-4 ${uploadName ? 'uploaded' : ''} ${!canIngestData ? 'opacity-65' : ''}`}
            >
              {uploadName ? (
                <>
                  <span className="upload-check">
                    <Icon name="check" />
                  </span>
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">{uploadName}</p>
                    <small>{uploadingCsv ? 'Enviando al servidor...' : 'Clic para seleccionar otro archivo'}</small>
                  </div>
                </>
              ) : (
                <>
                  <span className="upload-icon">
                    <Icon name={canIngestData ? 'cloud' : 'lock'} size={20} />
                  </span>
                  <div>
                    <p>{canIngestData ? 'Arrastra tu reporte de stock (.csv)' : 'Inicia sesión para cargar CSV'}</p>
                    <small>o haz clic para explorar en tu equipo</small>
                  </div>
                </>
              )}
            </button>
            <input
              ref={inputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) handleFileUpload(f)
                e.target.value = ''
              }}
            />
          </div>
        </div>

        <div className="panel p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="section-title">Vía 2: Simulador Ventas POS</h2>
              <span className="font-mono text-[11px] text-sky-700 dark:text-sky-400">POST /api/v1/tienda/venta</span>
            </div>
            <textarea
              aria-label="Payload JSON de ventas POS a descontar en el servidor"
              value={jsonPayload}
              onChange={(e) => setJsonPayload(e.target.value)}
              rows={6}
              className="w-full mt-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 font-mono text-xs text-emerald-800 dark:text-emerald-300 outline-none focus:border-emerald-500"
            />
            {apiResponse && (
              <div
                role="status"
                className={`mt-2 p-2 rounded-lg text-[11px] font-mono flex justify-between gap-2 border ${
                  apiResponse.tone === 'error'
                    ? 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300'
                    : apiResponse.tone === 'warning'
                    ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300'
                    : 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                }`}
              >
                <span>
                  {apiResponse.status > 0 ? `HTTP ${apiResponse.status} · ` : ''}
                  {apiResponse.msg}
                </span>
                <span className="shrink-0">{apiResponse.tx}</span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={handleSendPosJson}
            disabled={!canIngestData || sendingPos}
            className="primary-button w-full text-xs mt-3"
          >
            <Icon name={canIngestData ? 'upload' : 'lock'} size={14} />
            {sendingPos
              ? 'Procesando ventas...'
              : canIngestData
              ? 'Enviar Ventas POS a la API'
              : 'Requiere Gerente o Admin TI'}
          </button>
        </div>
      </div>

      <div className="panel overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="section-title">Productos Sincronizados por Ingesta Dual</h2>
            <p className="section-subtitle">Catálogo vivo del inquilino activo actualizado vía POS y CSV</p>
          </div>
          <div className="tabs">
            {(['TODAS', 'FUTBOL', 'RUNNING', 'FITNESS'] as const).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={discFilter === d}
                onClick={() => setDiscFilter(d)}
                className={discFilter === d ? 'active font-semibold' : ''}
              >
                {d === 'TODAS' ? `Todas (${products.length})` : d}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto max-h-[380px]">
          <table>
            <thead>
              <tr>
                <th>SKU</th>
                <th>Producto</th>
                <th>Categoría</th>
                <th>Disciplina</th>
                <th className="text-right">Precio</th>
                <th className="text-center">Stock</th>
                <th>Canal de Ingesta</th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.map((p) => (
                <tr key={productKey(p)}>
                  <td className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    {p.sku_id}
                  </td>
                  <td className="font-medium text-slate-900 dark:text-slate-200">{p.nombre}</td>
                  <td>{p.tipo}</td>
                  <td>
                    <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      {p.disciplina}
                    </span>
                  </td>
                  <td className="text-right font-mono">${p.precio.toLocaleString('es-CL')}</td>
                  <td className="text-center font-mono font-bold text-slate-900 dark:text-slate-200">
                    {p.stock_actual} u.
                  </td>
                  <td className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                    {p.canal_ingesta || 'API REST'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
          <div>
            <h2 className="section-title">Auditoría de lotes recientes</h2>
            <p className="section-subtitle mt-0.5">Trazabilidad completa de cada fuente procesada en el SaaS</p>
          </div>
          <button
            type="button"
            onClick={handleExportHistory}
            className="secondary-button text-xs self-start sm:self-auto"
          >
            <Icon name="download" size={14} />
            Exportar historial (.csv)
          </button>
        </div>
        <div className="overflow-x-auto">
          <table>
            <thead>
              <tr>
                <th>ID lote</th>
                <th>Fecha / hora</th>
                <th>Origen</th>
                <th>Registros</th>
                <th>Estado</th>
                <th className="text-right">Trazabilidad</th>
              </tr>
            </thead>
            <tbody>
              {batchRows.map((row) => {
                const sourceText = row.source || 'API REST'
                const isSap = sourceText.toUpperCase().includes('SAP')
                return (
                  <tr key={row.id}>
                    <td className="font-mono text-xs text-slate-700 dark:text-slate-300">{row.id}</td>
                    <td>{row.date}</td>
                    <td>
                      <span className="source-cell">
                        <i className={isSap ? 'sap' : 'excel'}>{isSap ? 'S' : 'C'}</i>
                        {sourceText}
                      </span>
                    </td>
                    <td className="font-mono">{row.records}</td>
                    <td>
                      <span className={`status-badge ${row.tone}`}>
                        <span className="badge-dot" />
                        {row.status}
                      </span>
                    </td>
                    <td className="text-right">
                      <span className="text-xs text-emerald-700 dark:text-emerald-400 font-mono">Registrado</span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  )
}

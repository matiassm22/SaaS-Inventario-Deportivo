import { useMemo, useState } from 'react'
import type { Branch, CatalogProduct, EmployeeAuditLog, TeamMember } from '../types/inventory'
import { Icon } from '../components/Icons'
import { downloadSafeCsv } from '../utils/csv'
import { formatRoleLabel } from '../utils/mappers'

export function AuditPage({
  products,
  branches,
  auditLogs,
  teamMembers,
  canRegisterAudit,
  onRegisterNewAudit,
  onShowToast,
}: {
  products: CatalogProduct[]
  branches: Branch[]
  auditLogs: EmployeeAuditLog[]
  teamMembers: TeamMember[]
  canRegisterAudit: boolean
  onRegisterNewAudit: () => void
  onShowToast: (msg: string, type?: 'success' | 'info' | 'warning' | 'error') => void
}) {
  const [search, setSearch] = useState('')
  const [employeeFilter, setEmployeeFilter] = useState('TODOS')

  const auditedCount = useMemo(() => products.filter((p) => p.conteo_confirmado).length, [products])
  const coveragePct = useMemo(
    () => (products.length > 0 ? Math.round((auditedCount / products.length) * 100) : 0),
    [auditedCount, products.length]
  )
  const optimalUnits = useMemo(
    () => products.filter((p) => p.stock_actual > p.stock_minimo).reduce((acc, p) => acc + p.stock_actual, 0),
    [products]
  )
  const replenishSkus = useMemo(() => products.filter((p) => p.stock_actual <= p.stock_minimo).length, [products])
  const approvedActionsCount = useMemo(
    () => auditLogs.filter((l) => l.estado !== 'RECHAZADO').length,
    [auditLogs]
  )

  const actorOptions = useMemo(() => {
    const names = new Set<string>(teamMembers.map((m) => m.nombre))
    auditLogs.forEach((l) => {
      if (l.empleado) names.add(l.empleado)
    })
    return Array.from(names)
  }, [teamMembers, auditLogs])

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase()
    return auditLogs.filter((log) => {
      const emp = (log.empleado || '').toLowerCase()
      const tipo = (log.tipo_gestion || '').toLowerCase()
      const det = (log.detalle || '').toLowerCase()
      const matchSearch = q === '' || emp.includes(q) || tipo.includes(q) || det.includes(q)
      const matchEmp = employeeFilter === 'TODOS' || log.empleado === employeeFilter
      return matchSearch && matchEmp
    })
  }, [auditLogs, search, employeeFilter])

  const latestLog = auditLogs[0]
  const branchSummaryLabel = useMemo(() => {
    if (branches.length === 0) return 'Red de sucursales'
    return branches
      .slice(0, 3)
      .map((b) => b.nombre.replace(/^Sucursal\s+/i, ''))
      .join(', ')
  }, [branches])

  const handleDownloadActa = () => {
    downloadSafeCsv(
      `Acta_Auditoria_SportStock_${new Date().toISOString().slice(0, 10)}.csv`,
      ['ID', 'FechaHora', 'Perfil', 'Rol', 'TipoGestion', 'Sucursal', 'Terminal', 'Estado', 'Detalle'],
      filteredLogs.map((l) => [
        l.id,
        l.timestamp,
        l.empleado,
        formatRoleLabel(l.rol),
        l.tipo_gestion,
        l.sucursal,
        l.terminal,
        l.estado,
        l.detalle,
      ])
    )
    onShowToast('Acta de auditoría descargada en formato CSV seguro.', 'success')
  }

  return (
    <main className="page-wrap space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="eyebrow text-emerald-700 dark:text-emerald-400 mb-1.5">
            Trazabilidad Operativa y Ley N° 21.719
          </p>
          <h1 className="page-title">Auditoría de Operaciones e Inventario</h1>
          <p className="page-subtitle">
            Registro trazable de conteos físicos, aprobaciones gerenciales, ajustes de inventario e ingestas de datos.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={handleDownloadActa} className="secondary-button text-xs h-[38px]">
            <Icon name="download" size={14} />
            Descargar Acta (.csv)
          </button>
          <button
            type="button"
            onClick={onRegisterNewAudit}
            title={
              canRegisterAudit
                ? 'Registrar nuevo cierre de conteo'
                : 'Requiere rol Gerente de Operaciones o Administrador TI'
            }
            className="primary-button text-xs h-[38px]"
          >
            <Icon name={canRegisterAudit ? 'clipboard' : 'lock'} size={14} />
            Registrar Cierre de Conteo
          </button>
        </div>
      </div>

      <div className="panel p-5 sm:p-6 border-emerald-200 dark:border-emerald-500/25 bg-gradient-to-br from-emerald-50/70 to-white dark:from-slate-900 dark:to-[#0d1917]">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <span className="status-badge success">
            <span className="badge-dot" />
            Última Gestión de Inventario Sincronizada
          </span>
          <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
            Cumplimiento Ley N° 21.719 · Trazabilidad B2B
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="space-y-2 lg:border-r border-slate-200 dark:border-slate-800 pr-4">
            <span className="text-[11px] text-slate-600 dark:text-slate-400 uppercase font-semibold">
              Fecha y Sucursal
            </span>
            <p className="text-base font-semibold text-slate-900 dark:text-white">
              {latestLog?.sucursal || branches[0]?.nombre || 'Red SportStock'}
            </p>
            <p className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
              {latestLog?.timestamp || 'Sin registros recientes'}
            </p>
          </div>

          <div className="space-y-2 lg:border-r border-slate-200 dark:border-slate-800 pr-4">
            <span className="text-[11px] text-slate-600 dark:text-slate-400 uppercase font-semibold">
              Últimos Responsables Registrados
            </span>
            {auditLogs.slice(0, 2).length > 0 ? (
              auditLogs.slice(0, 2).map((log) => (
                <div
                  key={log.id}
                  className="flex items-center justify-between gap-2 text-xs bg-white dark:bg-slate-950/70 p-2 rounded-lg border border-slate-200 dark:border-slate-800"
                >
                  <span className="text-slate-900 dark:text-white font-medium truncate">{log.empleado}</span>
                  <span className="text-emerald-700 dark:text-emerald-400 text-[11px] shrink-0">
                    {formatRoleLabel(log.rol)}
                  </span>
                </div>
              ))
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Los responsables aparecerán cuando se registren gestiones en el servidor.
              </p>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2 text-center items-center">
            <div className="bg-white dark:bg-slate-950/80 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
              <span className="text-[11px] text-slate-600 dark:text-slate-400 block">Auditados</span>
              <span className="text-sm font-bold text-slate-900 dark:text-white font-mono">
                {auditedCount} / {products.length}
              </span>
            </div>
            <div className="bg-emerald-50 dark:bg-emerald-500/10 p-3 rounded-xl border border-emerald-200 dark:border-emerald-500/25">
              <span className="text-[11px] text-emerald-800 dark:text-emerald-400 block">Óptimos</span>
              <span className="text-sm font-bold text-emerald-800 dark:text-emerald-300 font-mono">
                {optimalUnits} u.
              </span>
            </div>
            <div className="bg-red-50 dark:bg-red-500/10 p-3 rounded-xl border border-red-200 dark:border-red-500/25">
              <span className="text-[11px] text-red-700 dark:text-red-400 block">A reponer</span>
              <span className="text-sm font-bold text-red-700 dark:text-red-300 font-mono">{replenishSkus} SKUs</span>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="panel p-4">
          <p className="text-xs text-slate-600 dark:text-slate-400">Sucursales activas</p>
          <p className="metric mt-2 text-2xl">{branches.length}</p>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 truncate">{branchSummaryLabel}</p>
        </div>
        <div className="panel p-4">
          <p className="text-xs text-slate-600 dark:text-slate-400">Gestiones registradas</p>
          <p className="metric mt-2 text-2xl text-emerald-700 dark:text-emerald-400">{auditLogs.length}</p>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">Conteos, órdenes e ingestas</p>
        </div>
        <div className="panel p-4">
          <p className="text-xs text-slate-600 dark:text-slate-400">Cobertura de conteo físico</p>
          <p className="metric mt-2 text-2xl">{coveragePct}%</p>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
            {auditedCount} de {products.length} SKUs verificados
          </p>
        </div>
        <div className="panel p-4">
          <p className="text-xs text-slate-600 dark:text-slate-400">Eventos validados</p>
          <p className="metric mt-2 text-2xl">{approvedActionsCount}</p>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">Con perfil, fecha y terminal</p>
        </div>
      </div>

      <div className="panel overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="section-title">Historial de Auditoría y Trazabilidad</h2>
            <p className="section-subtitle">Cada aprobación, conteo físico o carga de lote se registra en el servidor.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[210px]">
              <Icon name="search" size={14} className="absolute left-3 top-2.5 text-slate-400 dark:text-slate-500" />
              <input
                type="text"
                aria-label="Buscar en el historial de auditoría"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar perfil o acción..."
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-emerald-500"
              />
            </div>

            <select
              aria-label="Filtrar historial por perfil responsable"
              value={employeeFilter}
              onChange={(e) => setEmployeeFilter(e.target.value)}
              className="select-pill outline-none cursor-pointer h-[34px]"
            >
              <option value="TODOS">Todos los perfiles</option>
              {actorOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table>
            <thead>
              <tr>
                <th>Fecha y Hora</th>
                <th>Perfil Responsable</th>
                <th>Tipo de Gestión</th>
                <th>Detalle del Cambio</th>
                <th>Sucursal / Terminal</th>
                <th className="text-center">Estado</th>
              </tr>
            </thead>
            <tbody>
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-8 text-xs text-slate-600 dark:text-slate-400">
                    No hay eventos que coincidan con el filtro aplicado.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="whitespace-nowrap">
                      <div className="font-mono text-xs text-slate-800 dark:text-slate-200">{log.timestamp}</div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-400">{log.relativo}</div>
                    </td>
                    <td className="whitespace-nowrap">
                      <div className="flex items-center gap-2.5">
                        <div
                          className={`w-7 h-7 rounded-full bg-gradient-to-tr ${log.color} text-white font-bold text-[10px] flex items-center justify-center shrink-0`}
                        >
                          {log.avatar}
                        </div>
                        <div>
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">{log.empleado}</div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-400">
                            {formatRoleLabel(log.rol)}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="whitespace-nowrap">
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 dark:bg-slate-800 dark:text-sky-300 dark:border-slate-700">
                        {log.tipo_gestion}
                      </span>
                    </td>
                    <td className="max-w-md text-slate-700 dark:text-slate-300">{log.detalle}</td>
                    <td className="whitespace-nowrap">
                      <div className="text-slate-800 dark:text-slate-200">{log.sucursal}</div>
                      <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400">{log.terminal}</div>
                    </td>
                    <td className="text-center whitespace-nowrap">
                      <span className={`status-badge ${log.estado === 'RECHAZADO' ? 'critical' : 'success'}`}>
                        <span className="badge-dot" />
                        {log.estado}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel p-5 space-y-4">
        <h2 className="section-title">Perfiles Operativos del Sistema</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {teamMembers.map((emp) => (
            <div
              key={emp.nombre}
              className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2.5"
            >
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-9 h-9 rounded-lg bg-gradient-to-tr ${emp.color} text-white font-bold text-xs flex items-center justify-center shrink-0`}
                >
                  {emp.avatar}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{emp.nombre}</p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">{emp.rol}</p>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px]">
                <span className="text-[11px] text-slate-600 dark:text-slate-400 block">Rol operativo:</span>
                <span className="text-slate-800 dark:text-slate-200 font-medium block truncate">
                  {emp.ultima_gestion}
                </span>
                <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 mt-0.5 block">
                  {emp.sucursal}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </main>
  )
}

import { useTheme, type ThemePreference } from '../context/ThemeContext'
import { useDialogA11y } from '../hooks/useDialogA11y'
import type { AuthUser } from '../services/api'
import type { PageId } from '../types/inventory'
import { formatRoleLabel } from '../utils/mappers'
import { Icon, Logo, type IconName } from './Icons'

const NAV_PLATFORM: Array<{ id: PageId; label: string; icon: IconName }> = [
  { id: 'dashboard', label: 'Vista general', icon: 'home' },
  { id: 'inventory', label: 'Inventario', icon: 'box' },
  { id: 'prediction', label: 'Predicción', icon: 'activity' },
  { id: 'replenishment', label: 'Órdenes sugeridas', icon: 'layers' },
]

const NAV_OPERATIONS: Array<{ id: PageId; label: string; icon: IconName }> = [
  { id: 'store', label: 'Operación tienda', icon: 'store' },
  { id: 'integration', label: 'Integraciones y POS', icon: 'database' },
  { id: 'audit', label: 'Auditoría y Equipo', icon: 'users' },
  { id: 'settings', label: 'Configuración', icon: 'settings' },
]

const PAGE_TITLE_MAP: Record<PageId, string> = {
  dashboard: 'Vista general',
  inventory: 'Inventario de tienda',
  prediction: 'Predicción de demanda',
  replenishment: 'Órdenes de reposición',
  store: 'Operación en tienda',
  integration: 'Integraciones y datos',
  audit: 'Auditoría de operaciones',
  settings: 'Arquitectura y ajustes',
}

export function Sidebar({
  page,
  setPage,
  pendingOrdersCount,
  productCount,
  user,
  onOpenLogin,
  onLogout,
}: {
  page: PageId
  setPage: (p: PageId) => void
  pendingOrdersCount: number
  productCount: number
  user: AuthUser | null
  onOpenLogin: () => void
  onLogout: () => void
}) {
  const userInitials = user
    ? user.nombre
        .split(' ')
        .map((n) => n[0] || '')
        .join('')
        .slice(0, 2)
        .toUpperCase()
    : 'IN'

  return (
    <aside className="hidden xl:flex w-[240px] shrink-0 border-r border-slate-200 dark:border-slate-800/80 bg-[var(--bg-sidebar)] flex-col p-4 sticky top-0 h-screen transition-colors">
      <div className="h-12 flex items-center px-2 mb-4">
        <Logo />
      </div>

      <div className="flex-1 overflow-y-auto space-y-6 pr-0.5">
        <div>
          <p className="eyebrow px-3 mb-2">Plataforma</p>
          <nav aria-label="Navegación principal" className="space-y-1">
            {NAV_PLATFORM.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-current={page === item.id ? 'page' : undefined}
                onClick={() => setPage(item.id)}
                className={`nav-item ${page === item.id ? 'active' : ''}`}
              >
                <Icon name={item.icon} size={17} />
                <span className="truncate">
                  {item.id === 'inventory' ? `Inventario (${productCount})` : item.label}
                </span>
                {item.id === 'replenishment' && pendingOrdersCount > 0 && (
                  <span className="nav-count">{pendingOrdersCount}</span>
                )}
              </button>
            ))}
          </nav>
        </div>

        <div>
          <p className="eyebrow px-3 mb-2">Operación y Control</p>
          <nav aria-label="Navegación operativa" className="space-y-1">
            {NAV_OPERATIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-current={page === item.id ? 'page' : undefined}
                onClick={() => setPage(item.id)}
                className={`nav-item ${page === item.id ? 'active' : ''}`}
              >
                <Icon name={item.icon} size={17} />
                <span className="truncate">{item.label}</span>
              </button>
            ))}
          </nav>
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200">
          <span className="live-dot" aria-hidden="true" />
          Motor predictivo
        </div>
        <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1.5 truncate">
          Cadena:{' '}
          <span className="text-slate-900 dark:text-white font-medium">
            {user ? user.cadena_nombre : 'Marathon Sports Chile'}
          </span>
        </p>
      </div>

      <div className="flex items-center gap-3 px-2 pt-4 mt-3 border-t border-slate-200 dark:border-slate-800">
        <div className="avatar" aria-hidden="true">{userInitials}</div>
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
            {user ? user.nombre : 'Sin sesión'}
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
            {user ? formatRoleLabel(user.rol) : 'Modo consulta'}
          </p>
        </div>
        {user ? (
          <button
            type="button"
            onClick={onLogout}
            title="Cerrar sesión"
            aria-label="Cerrar sesión"
            className="ml-auto text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 p-1"
          >
            <Icon name="logout" size={16} />
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenLogin}
            title="Iniciar sesión"
            aria-label="Iniciar sesión"
            className="ml-auto text-emerald-700 hover:text-emerald-800 dark:text-emerald-400 dark:hover:text-emerald-300 p-1"
          >
            <Icon name="user" size={16} />
          </button>
        )}
      </div>
    </aside>
  )
}

export function MobileDrawer({
  isOpen,
  onClose,
  page,
  setPage,
  pendingOrdersCount,
  productCount,
  user,
  onOpenLogin,
  onLogout,
}: {
  isOpen: boolean
  onClose: () => void
  page: PageId
  setPage: (p: PageId) => void
  pendingOrdersCount: number
  productCount: number
  user: AuthUser | null
  onOpenLogin: () => void
  onLogout: () => void
}) {
  const { theme, setTheme } = useTheme()
  const dialogRef = useDialogA11y(isOpen, onClose)

  if (!isOpen) return null

  const themeOptions: Array<{ id: ThemePreference; label: string; icon: IconName }> = [
    { id: 'light', label: 'Claro', icon: 'sun' },
    { id: 'dark', label: 'Oscuro', icon: 'moon' },
    { id: 'system', label: 'Auto', icon: 'monitor' },
  ]

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Menú de navegación"
      className="fixed inset-0 z-50 xl:hidden flex"
    >
      <div
        className="fixed inset-0 bg-slate-900/50 dark:bg-black/80 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        className="relative w-72 max-w-[82vw] bg-[var(--bg-sidebar)] border-r border-slate-200 dark:border-slate-800 flex flex-col p-4 z-10 overflow-y-auto"
      >
        <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
          <Logo />
          <button
            type="button"
            aria-label="Cerrar menú de navegación"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            <Icon name="x" size={20} />
          </button>
        </div>

        <p className="eyebrow px-3 mt-4 mb-2">Plataforma</p>
        <nav aria-label="Navegación móvil principal" className="space-y-1">
          {NAV_PLATFORM.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={page === item.id ? 'page' : undefined}
              onClick={() => {
                setPage(item.id)
                onClose()
              }}
              className={`nav-item ${page === item.id ? 'active' : ''}`}
            >
              <Icon name={item.icon} size={17} />
              <span>{item.id === 'inventory' ? `Inventario (${productCount})` : item.label}</span>
              {item.id === 'replenishment' && pendingOrdersCount > 0 && (
                <span className="nav-count">{pendingOrdersCount}</span>
              )}
            </button>
          ))}
        </nav>

        <p className="eyebrow px-3 mt-5 mb-2">Operación y Control</p>
        <nav aria-label="Navegación móvil operativa" className="space-y-1">
          {NAV_OPERATIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={page === item.id ? 'page' : undefined}
              onClick={() => {
                setPage(item.id)
                onClose()
              }}
              className={`nav-item ${page === item.id ? 'active' : ''}`}
            >
              <Icon name={item.icon} size={17} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800">
          <p className="eyebrow px-1 mb-2">Apariencia</p>
          <div className="tabs w-full">
            {themeOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={theme === opt.id}
                onClick={() => setTheme(opt.id)}
                className={`flex-1 flex items-center justify-center gap-1 ${theme === opt.id ? 'active font-semibold' : ''}`}
              >
                <Icon name={opt.icon} size={12} />
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-auto border-t border-slate-200 dark:border-slate-800 pt-4">
          <div className="flex items-center gap-3 px-2 mb-3">
            <div className="avatar" aria-hidden="true">{user ? user.nombre[0] : 'U'}</div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                {user ? user.nombre : 'Usuario Invitado'}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                {user ? formatRoleLabel(user.rol) : 'Sin sesión iniciada'}
              </p>
            </div>
          </div>
          {user ? (
            <button
              type="button"
              onClick={() => {
                onLogout()
                onClose()
              }}
              className="w-full secondary-button text-xs py-2 justify-center text-red-700 dark:text-red-400"
            >
              <Icon name="logout" size={14} />
              Cerrar sesión
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                onClose()
                onOpenLogin()
              }}
              className="w-full primary-button text-xs py-2 justify-center"
            >
              <Icon name="user" size={14} />
              Iniciar sesión
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export function Topbar({
  page,
  setPage,
  user,
  onOpenLogin,
  onLogout,
  onOpenSearch,
  onOpenMobileMenu,
}: {
  page: PageId
  setPage: (p: PageId) => void
  user: AuthUser | null
  onOpenLogin: () => void
  onLogout: () => void
  onOpenSearch: () => void
  onOpenMobileMenu: () => void
}) {
  const { resolvedTheme, toggleTheme } = useTheme()

  const quickMobileTabs: Array<{ id: PageId; label: string; icon: IconName }> = [
    { id: 'dashboard', label: 'Vista general', icon: 'home' },
    { id: 'inventory', label: 'Inventario', icon: 'box' },
    { id: 'store', label: 'Operación en tienda', icon: 'store' },
    { id: 'integration', label: 'Integraciones y POS', icon: 'database' },
  ]

  return (
    <header className="h-[68px] sm:h-[72px] border-b border-slate-200 dark:border-slate-800/80 bg-[var(--bg-topbar)] flex items-center px-4 sm:px-6 lg:px-7 gap-2.5 sm:gap-4 sticky top-0 z-20 backdrop-blur-xl transition-colors">
      <button
        type="button"
        onClick={onOpenMobileMenu}
        className="icon-button xl:hidden grid place-items-center"
        aria-label="Abrir menú principal"
      >
        <Icon name="menu" size={20} />
      </button>

      <div className="xl:hidden">
        <Logo compact />
      </div>

      <div className="hidden sm:flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400 min-w-0">
        <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
          {PAGE_TITLE_MAP[page]}
        </span>
        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">/</span>
        <span className="text-emerald-700 dark:text-emerald-400 font-semibold truncate">
          {user ? user.cadena_nombre : 'Marathon Sports Chile'}
        </span>
      </div>

      <div className="ml-auto flex items-center gap-2 sm:gap-2.5">
        <div className="mobile-nav xl:hidden flex" role="navigation" aria-label="Accesos rápidos">
          {quickMobileTabs.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-label={item.label}
              aria-current={page === item.id ? 'page' : undefined}
              className={page === item.id ? 'active' : ''}
              onClick={() => setPage(item.id)}
            >
              <Icon name={item.icon} size={16} />
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          className="icon-button grid place-items-center"
          title={resolvedTheme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
          aria-label={resolvedTheme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
        >
          <Icon name={resolvedTheme === 'dark' ? 'sun' : 'moon'} size={17} />
        </button>

        <button
          type="button"
          onClick={onOpenSearch}
          className="icon-button grid place-items-center"
          title="Buscar productos por código SKU"
          aria-label="Buscar productos"
        >
          <Icon name="search" size={17} />
        </button>

        {user ? (
          <div className="flex items-center gap-2 pl-2 border-l border-slate-200 dark:border-slate-800">
            <span className="hidden md:inline text-xs font-medium text-slate-700 dark:text-slate-200 px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/50 truncate max-w-[180px]">
              {formatRoleLabel(user.rol)}
            </span>
            <button
              type="button"
              onClick={onOpenLogin}
              title="Cambiar usuario o perfil"
              className="hidden sm:inline text-xs text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 underline ml-1"
            >
              Cambiar
            </button>
            <button
              type="button"
              onClick={onLogout}
              title="Cerrar sesión"
              aria-label="Cerrar sesión"
              className="icon-button hover:text-red-600 dark:hover:text-red-400 ml-1 grid place-items-center"
            >
              <Icon name="logout" size={15} />
            </button>
          </div>
        ) : (
          <button type="button" onClick={onOpenLogin} className="primary-button text-xs py-1.5 px-3">
            Iniciar sesión
          </button>
        )}
      </div>
    </header>
  )
}

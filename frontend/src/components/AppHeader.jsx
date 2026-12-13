import { NavLink } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext.jsx'
import { SECTIONS, canAccessSection } from '../auth/sections.js'
import ThemeToggle from './ThemeToggle.jsx'

const linkClass = ({ isActive }) =>
  [
    'rounded-md px-3.5 py-2 text-sm font-medium transition-colors',
    isActive
      ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
      : 'text-ink-muted hover:bg-ink/[0.05] hover:text-ink',
  ].join(' ')

function NavGroup({ label, children }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-subtle">{label}</span>
      <nav className="flex items-center gap-0.5 rounded-lg border border-surface-border bg-surface-raised p-1">
        {children}
      </nav>
    </div>
  )
}

export default function AppHeader({ title, onRefresh, loading, compact = false }) {
  const { logout, sections } = useAuth()
  const allowed = new Set(sections)
  const salesLinks = SECTIONS.filter((section) => section.group === 'sales' && canAccessSection(allowed, section))
  const taskLinks = SECTIONS.filter((section) => section.group === 'tasks' && canAccessSection(allowed, section))

  return (
    // Sticky from sm up only: on a phone the header wraps to three rows and
    // would pin a quarter of the screen.
    <header className={`relative z-20 -mx-6 shrink-0 border-b border-surface-border/80 bg-surface-raised/90 px-6 shadow-panel backdrop-blur-md print:hidden sm:sticky sm:top-0 ${compact ? 'mb-3 py-2' : 'mb-8 py-4'}`}>
      <div className={`mx-auto flex flex-wrap items-end justify-between gap-4 ${compact ? 'w-full' : 'max-w-6xl'}`}>
        <div className="flex min-w-0 flex-wrap items-end gap-5">
          <div className="flex min-w-0 items-center gap-4 pb-1.5">
            <img
              src="/Coldblock_Logo.webp"
              alt="ColdBlock Technologies"
              className="h-9 w-auto shrink-0 rounded-md bg-slate-950 px-1.5 py-0.5 dark:bg-transparent dark:px-0 dark:py-0"
            />
            {/* Fixed width from sm up keeps the nav from shifting between pages;
                on phones it shrinks and truncates instead of pushing the page wide. */}
            <div className="min-w-0 border-l border-surface-border pl-4 sm:w-56 sm:shrink-0">
              <h1 className="truncate text-xl font-semibold tracking-tight text-ink">{title}</h1>
            </div>
          </div>

          {/* Manufacture (Fishbowl) nav is hidden for now — this build is deployed
              publicly and the backend has no Tailscale route to Fishbowl there
              (see ENABLE_FISHBOWL in core/config.py). Re-add this NavGroup once
              Fishbowl is reachable from wherever the backend runs. */}

          {salesLinks.length > 0 && (
            <NavGroup label="Sales">
              {salesLinks.map((section) => (
                <NavLink key={section.key} to={section.to} className={linkClass}>
                  {section.label}
                </NavLink>
              ))}
            </NavGroup>
          )}

          {taskLinks.length > 0 && (
            <nav className="flex items-center gap-0.5 rounded-lg border border-surface-border bg-surface-raised p-1">
              {taskLinks.map((section) => (
                <NavLink key={section.key} to={section.to} className={linkClass}>
                  {section.label}
                </NavLink>
              ))}
            </nav>
          )}
        </div>

        <div className="flex items-center gap-2 pb-1.5">
          <ThemeToggle />
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? 'Updating…' : 'Refresh Data'}
            </button>
          )}
          <button
            type="button"
            onClick={logout}
            className="rounded-lg px-3 py-2 text-sm text-ink-muted transition hover:bg-ink/[0.05] hover:text-ink"
          >
            Sign out
          </button>
        </div>
      </div>
    </header>
  )
}

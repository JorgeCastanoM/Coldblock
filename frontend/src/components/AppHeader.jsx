import { Fragment } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext.jsx'
import { SECTIONS, canAccessSection, homePath } from '../auth/sections.js'
import ThemeToggle from './ThemeToggle.jsx'

const CLUSTER_ORDER = ['analytics', 'pipelines', 'reports']

function SectionIcon({ sectionKey }) {
  const cls = 'h-3.5 w-3.5 shrink-0'
  switch (sectionKey) {
    case 'overview':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={cls} aria-hidden="true">
          <rect x="3" y="3" width="7" height="9" rx="1" />
          <rect x="14" y="3" width="7" height="5" rx="1" />
          <rect x="14" y="12" width="7" height="9" rx="1" />
          <rect x="3" y="16" width="7" height="5" rx="1" />
        </svg>
      )
    case 'deals':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={cls} aria-hidden="true">
          <rect x="3" y="4" width="5" height="16" rx="1" />
          <rect x="10" y="4" width="5" height="11" rx="1" />
          <rect x="17" y="4" width="4" height="14" rx="1" />
        </svg>
      )
    case 'team':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={cls} aria-hidden="true">
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      )
    case 'qualified_opportunities':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={cls} aria-hidden="true">
          <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
        </svg>
      )
    case 'pipeline':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={cls} aria-hidden="true">
          <path d="M3 3v18h18" />
          <path d="m19 9-5 5-4-4-3 3" />
        </svg>
      )
    case 'post_sale':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={cls} aria-hidden="true">
          <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
          <polyline points="3.29 7 12 12 20.71 7" />
          <line x1="12" y1="22" x2="12" y2="12" />
        </svg>
      )
    case 'monthly_report':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={cls} aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="8" y1="13" x2="16" y2="13" />
          <line x1="8" y1="17" x2="13" y2="17" />
        </svg>
      )
    case 'tasks':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={cls} aria-hidden="true">
          <path d="M9 11l3 3L22 4" />
          <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
        </svg>
      )
    default:
      return null
  }
}

function RefreshIcon({ spinning }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`h-3.5 w-3.5 shrink-0 ${spinning ? 'animate-spin' : ''}`}
      aria-hidden="true"
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <polyline points="21 3 21 9 15 9" />
    </svg>
  )
}

function SignOutIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-3.5 w-3.5 shrink-0"
      aria-hidden="true"
    >
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  )
}

function userInitials(email) {
  if (!email) return null
  const handle = email.split('@')[0] || ''
  const parts = handle.split(/[._-]+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  return handle.slice(0, 2).toUpperCase() || null
}

const navLinkClass = ({ isActive }) =>
  [
    'relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-2 text-[13px] transition-colors',
    isActive
      ? 'font-semibold text-[#007dc5] dark:text-sky-300 after:absolute after:inset-x-1.5 after:bottom-0 after:h-[2px] after:rounded-full after:bg-[#007dc5] dark:after:bg-sky-400'
      : 'font-medium text-ink-muted hover:bg-ink/[0.04] hover:text-ink',
  ].join(' ')

export default function AppHeader({ title, onRefresh, loading, compact = false }) {
  const { logout, sections, username } = useAuth()
  const allowed = new Set(sections)
  const home = homePath(sections)
  const initials = userInitials(username)

  const clusters = CLUSTER_ORDER.map((clusterKey) => ({
    key: clusterKey,
    items: SECTIONS.filter(
      (section) => (section.navCluster ?? section.group) === clusterKey && canAccessSection(allowed, section),
    ),
  })).filter((cluster) => cluster.items.length > 0)

  const containerClass = compact ? 'w-full' : 'mx-auto max-w-6xl'

  return (
    <header
      className={`relative z-30 -mx-6 shrink-0 border-b border-surface-border/80 bg-surface-raised/95 shadow-panel backdrop-blur-md print:hidden sm:sticky sm:top-0 ${
        compact ? 'mb-3' : 'mb-6'
      }`}
    >
      {/* Tier 1: Brand, page title, and utility actions (always single row, actions pinned top-right) */}
      <div className="px-6">
        <div className={`flex min-h-[52px] items-center justify-between gap-4 py-2 ${containerClass}`}>
          <div className="flex min-w-0 items-center gap-3.5">
            <Link
              to={home}
              className="flex shrink-0 items-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              title="ColdBlock Intelligence Dashboard"
            >
              {/* Full-colour horizontal CBT logo on light surface; white logo on dark surface */}
              <img
                src="/coldblock-logo-colour.png"
                alt="ColdBlock Technologies"
                className="block h-7 w-auto dark:hidden"
              />
              <img
                src="/Coldblock_Logo.webp"
                alt="ColdBlock Technologies"
                className="hidden h-7 w-auto dark:block"
              />
            </Link>
            <span className="h-5 w-px shrink-0 bg-surface-border" aria-hidden="true" />
            <h1 className="truncate text-[15px] font-semibold tracking-tight text-ink sm:text-base">{title}</h1>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={loading}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#007dc5] px-3 text-xs font-medium text-white shadow-sm transition hover:bg-[#0069a6] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshIcon spinning={loading} />
                <span className="hidden sm:inline">{loading ? 'Updating…' : 'Refresh Data'}</span>
              </button>
            )}

            <ThemeToggle />

            {username && (
              <div
                title={`Signed in as ${username}`}
                className="hidden h-8 items-center gap-2 rounded-lg border border-surface-border/80 bg-surface/60 px-2.5 text-xs text-ink-muted lg:inline-flex"
              >
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#007dc5]/15 text-[10px] font-semibold text-[#007dc5] dark:bg-sky-400/15 dark:text-sky-300">
                  {initials}
                </span>
                <span className="max-w-[140px] truncate">{username.split('@')[0]}</span>
              </div>
            )}

            <button
              type="button"
              onClick={logout}
              title="Sign out"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-transparent px-2.5 text-xs font-medium text-ink-muted transition hover:border-surface-border/80 hover:bg-ink/[0.04] hover:text-ink"
            >
              <SignOutIcon />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </div>

      {/* Tier 2: Single-line horizontally scrollable tab navigation with subtle semantic dividers */}
      {clusters.length > 0 && (
        <div className="border-t border-surface-border/60 bg-surface/40 px-6">
          <nav
            aria-label="Primary navigation"
            className={`no-scrollbar flex flex-nowrap items-center gap-0.5 overflow-x-auto ${containerClass}`}
          >
            {clusters.map((cluster, clusterIdx) => (
              <Fragment key={cluster.key}>
                {clusterIdx > 0 && (
                  <span
                    className="mx-2 h-4 w-px shrink-0 bg-surface-border/90"
                    aria-hidden="true"
                  />
                )}
                {cluster.items.map((section) => (
                  <NavLink
                    key={section.key}
                    to={section.to}
                    className={navLinkClass}
                    title={section.label}
                  >
                    <SectionIcon sectionKey={section.key} />
                    <span>{section.label}</span>
                  </NavLink>
                ))}
              </Fragment>
            ))}
          </nav>
        </div>
      )}
    </header>
  )
}

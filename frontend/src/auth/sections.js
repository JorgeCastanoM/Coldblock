// The signed-in token lists which nav sections that person may open.
// overview / deals / team are the sales pages beside Sales Pipeline.

export const SECTIONS = [
  { key: 'overview', to: '/sales-overview', label: 'Overview', group: 'sales' },
  { key: 'deals', to: '/deals', label: 'Deals', group: 'sales' },
  { key: 'team', to: '/team-performance', label: 'Team', group: 'sales' },
  { key: 'pipeline', to: '/quarterly', label: 'Sales Pipeline', group: 'sales' },
  { key: 'post_sale', permission: 'pipeline', to: '/post-sale', label: 'Post-sale Pipeline', group: 'sales' },
  // Restricted section: only granted by the backend to Craig West, Akash Kapoor,
  // and Jorge Castaño, and never included in legacy fallback permissions.
  { key: 'monthly_report', to: '/monthly-report', label: 'Monthly Report', group: 'sales', restricted: true },
  { key: 'tasks', to: '/tasks', label: 'Tasks', group: 'tasks' },
]

const ALL_KEYS = [
  ...new Set(SECTIONS.filter((section) => !section.restricted).map((section) => section.permission ?? section.key)),
]

// Mirrors backend `monthly_report_allowed_users` so an already-signed-in session
// for one of the three authorized users sees the tab immediately without needing
// to sign out first. The backend still enforces this strictly on every request.
const MONTHLY_REPORT_ALLOWED_USERS = new Set([
  'craig.west@coldblock.ca',
  'akapoor@coldblock.ca',
  'jcastano@coldblock.ca',
])

export function canAccessSection(allowed, section) {
  return allowed.has(section.permission ?? section.key) || allowed.has(section.key)
}

function decodePayload(token) {
  if (!token) return null
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = part + '='.repeat((4 - (part.length % 4)) % 4)
    return JSON.parse(atob(padded))
  } catch {
    return null
  }
}

export function sectionsFromToken(token) {
  if (!token) return []
  const payload = decodePayload(token)
  const sub = typeof payload?.sub === 'string' ? payload.sub.trim().toLowerCase() : ''
  const isMonthlyUser = MONTHLY_REPORT_ALLOWED_USERS.has(sub)

  const base =
    payload && Array.isArray(payload.sections) && payload.sections.length > 0
      ? payload.sections.filter((key) => key !== 'monthly_report')
      : ALL_KEYS

  return isMonthlyUser ? [...base, 'monthly_report'] : base
}

export function usernameFromToken(token) {
  const payload = decodePayload(token)
  return typeof payload?.sub === 'string' ? payload.sub : null
}

export function homePath(sections) {
  const allowed = new Set(sections)
  return SECTIONS.find((section) => canAccessSection(allowed, section))?.to ?? '/quarterly'
}

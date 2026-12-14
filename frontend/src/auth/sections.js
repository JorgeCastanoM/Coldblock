// The signed-in token lists which nav sections that person may open.
// overview / deals / team are the sales pages beside Sales Pipeline.

export const SECTIONS = [
  { key: 'overview', to: '/sales-overview', label: 'Overview', group: 'sales', navCluster: 'analytics' },
  { key: 'deals', to: '/deals', label: 'Deals', group: 'sales', navCluster: 'analytics' },
  { key: 'team', to: '/team-performance', label: 'Team', group: 'sales', navCluster: 'analytics' },
  // Restricted executive/commercial sections: granted ONLY to Craig West,
  // Akash Kapoor, and Jorge Castaño, never included in legacy fallback permissions.
  {
    key: 'qualified_opportunities',
    to: '/qualified-opportunities',
    label: 'Qualified Opportunities',
    group: 'sales',
    navCluster: 'pipelines',
    restricted: true,
  },
  { key: 'pipeline', to: '/quarterly', label: 'Sales Pipeline', group: 'sales', navCluster: 'pipelines' },
  {
    key: 'post_sale',
    to: '/post-sale',
    label: 'Post-sale Pipeline',
    group: 'sales',
    navCluster: 'pipelines',
    restricted: true,
  },
  {
    key: 'monthly_report',
    to: '/monthly-report',
    label: 'Monthly Report',
    group: 'sales',
    navCluster: 'reports',
    restricted: true,
  },
  { key: 'tasks', to: '/tasks', label: 'Tasks', group: 'tasks', navCluster: 'reports' },
]

const ALL_KEYS = [
  ...new Set(SECTIONS.filter((section) => !section.restricted).map((section) => section.permission ?? section.key)),
]

const RESTRICTED_KEYS = new Set(SECTIONS.filter((section) => section.restricted).map((section) => section.key))

// Mirrors backend `monthly_report_allowed_users` so an already-signed-in session
// for one of the three authorized users sees restricted tabs immediately without
// needing to sign out first. The backend enforces this strictly on every request.
const EXECUTIVE_ALLOWED_USERS = new Set([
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
  const isExecutive = EXECUTIVE_ALLOWED_USERS.has(sub)

  const base =
    payload && Array.isArray(payload.sections) && payload.sections.length > 0
      ? payload.sections.filter((key) => !RESTRICTED_KEYS.has(key))
      : ALL_KEYS

  return isExecutive ? [...base, ...RESTRICTED_KEYS] : base
}

export function usernameFromToken(token) {
  const payload = decodePayload(token)
  return typeof payload?.sub === 'string' ? payload.sub : null
}

export function homePath(sections) {
  const allowed = new Set(sections)
  return SECTIONS.find((section) => canAccessSection(allowed, section))?.to ?? '/quarterly'
}

// Local draft storage + formatting helpers for the Monthly Sales Report.
// Kept behind a small module so switching from localStorage to a backend DB
// later requires swapping only these load/save helpers.

const STORAGE_KEY = 'coldblock_monthly_report_drafts_v1'

export function formatMoney(value, currency = 'USD', { showCode = false } = {}) {
  if (value == null || Number.isNaN(Number(value))) return '—'
  const rounded = Math.round(Number(value)).toLocaleString('en-CA')
  return showCode ? `$${rounded} ${currency}` : `$${rounded}`
}

export function compactMoney(value, currency = 'USD', { showCode = false } = {}) {
  if (value == null || Number.isNaN(Number(value))) return '—'
  const n = Number(value)
  let base
  if (Math.abs(n) >= 1_000_000) base = `$${(n / 1_000_000).toFixed(2)}M`
  else if (Math.abs(n) >= 1_000) base = `$${Math.round(n / 1_000)}k`
  else base = `$${Math.round(n).toLocaleString('en-CA')}`
  return showCode ? `${base} ${currency}` : base
}

export function formatMetric(value, unit, currency = 'USD') {
  if (value == null) return '—'
  if (unit === 'money') return formatMoney(value, currency)
  if (unit === 'pct') return `${Math.round(Number(value))}%`
  if (unit === 'dec') return Number(value).toFixed(1)
  return Number(value).toLocaleString('en-CA')
}

export function emptyRepDraft() {
  return {
    r1: {},
    r2: {},
    r3: {},
    r4: '',
    r5: '',
    r6: '',
    m1: '',
    m2: '',
    m3: '',
    m4: '',
    m5: null,
    s1: '',
    s2: '',
    s3: '',
    steps: {
      rep_input: false,
      manager_review: false,
      sent_execs: false,
    },
  }
}

export function emptyMonthDraft() {
  return {
    reps: {},
    teamSummary: '',
    updatedAt: null,
  }
}

function readAllDrafts() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeAllDrafts(all) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all))
    return true
  } catch {
    return false
  }
}

export function loadMonthDraft(monthKey) {
  if (!monthKey) return emptyMonthDraft()
  const all = readAllDrafts()
  const found = all[monthKey]
  if (!found || typeof found !== 'object') return emptyMonthDraft()
  return {
    reps: found.reps && typeof found.reps === 'object' ? found.reps : {},
    teamSummary: typeof found.teamSummary === 'string' ? found.teamSummary : '',
    updatedAt: found.updatedAt ?? null,
  }
}

export function saveMonthDraft(monthKey, draft) {
  if (!monthKey) return false
  const all = readAllDrafts()
  all[monthKey] = {
    ...draft,
    updatedAt: new Date().toISOString(),
  }
  return writeAllDrafts(all)
}

export function getRepDraft(monthDraft, repId) {
  const base = emptyRepDraft()
  const raw = monthDraft?.reps?.[repId]
  if (!raw || typeof raw !== 'object') return base
  return {
    ...base,
    ...raw,
    r1: { ...base.r1, ...(raw.r1 || {}) },
    r2: { ...base.r2, ...(raw.r2 || {}) },
    r3: { ...base.r3, ...(raw.r3 || {}) },
    steps: { ...base.steps, ...(raw.steps || {}) },
  }
}

export function repWorkflowLabel(repDraft) {
  if (repDraft?.steps?.sent_execs) return 'Sent to execs'
  if (repDraft?.steps?.manager_review) return 'Complete'
  if (repDraft?.steps?.rep_input) return 'Manager review'
  return 'Rep input'
}

export function defaultReportMonth(now = new Date()) {
  const year = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear()
  const month = now.getMonth() === 0 ? 12 : now.getMonth()
  return `${year}-${String(month).padStart(2, '0')}`
}

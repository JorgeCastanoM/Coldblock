import { parseFishbowlDate } from './format.js'
import { daysInCurrentStage, daysSinceLastActivity } from './deals.js'

// Post-sale Pipeline covers confirmed Active Sales Pipeline deals from
// Ready to ship through Monthly Followup (excluding Trial Buyout and Completed).
export const POST_SALE_PIPELINE = 'Active Sales Pipeline'

export const POST_SALE_STAGES = [
  {
    key: 'ready_to_ship',
    label: 'Ready to ship',
    stage: 'ready to ship',
    tone: 'indigo',
    hint: 'Confirm shipping address, logistics & kickoff',
    sla: { warnAt: 7, badAt: 14 },
  },
  {
    key: 'shipped',
    label: 'Shipped',
    stage: 'shipped',
    tone: 'sky',
    hint: 'In transit — confirm lab delivery & prepare installation',
    sla: { warnAt: 14, badAt: 21 },
  },
  {
    key: 'customer_received',
    label: 'Customer Received',
    stage: 'customer received',
    tone: 'cyan',
    hint: 'Delivered — schedule installation & operator training ASAP',
    sla: { warnAt: 5, badAt: 10 },
  },
  {
    key: 'installation_followup',
    label: 'Installation/Technical Follow up',
    stage: 'installation/technical follow up',
    tone: 'amber',
    hint: 'Installation, training session & method setup',
    sla: { warnAt: 21, badAt: 45 },
  },
  {
    key: 'two_week_followup',
    label: '2 week follow up',
    stage: '2 week follow up',
    tone: 'violet',
    hint: 'Verify adoption, sample results & operator questions',
    sla: { warnAt: 14, badAt: 28 },
  },
  {
    key: 'monthly_followup',
    label: 'Monthly Followup',
    stage: 'monthly followup',
    tone: 'emerald',
    hint: 'Ongoing commercial check-in, consumables & expansion',
    sla: { warnAt: 30, badAt: 60 },
  },
]

export const POST_SALE_TONES = {
  indigo: {
    pill: 'bg-indigo-500/10 text-indigo-700 ring-indigo-500/25 dark:text-indigo-300',
    bar: 'bg-indigo-400',
  },
  sky: {
    pill: 'bg-sky-500/10 text-sky-700 ring-sky-500/25 dark:text-sky-300',
    bar: 'bg-sky-400',
  },
  cyan: {
    pill: 'bg-cyan-500/10 text-cyan-700 ring-cyan-500/25 dark:text-cyan-300',
    bar: 'bg-cyan-400',
  },
  amber: {
    pill: 'bg-amber-500/10 text-amber-700 ring-amber-500/25 dark:text-amber-300',
    bar: 'bg-amber-400',
  },
  violet: {
    pill: 'bg-violet-500/10 text-violet-700 ring-violet-500/25 dark:text-violet-300',
    bar: 'bg-violet-400',
  },
  emerald: {
    pill: 'bg-emerald-500/10 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300',
    bar: 'bg-emerald-400',
  },
}

const STAGE_BY_LABEL = new Map(POST_SALE_STAGES.map((stage) => [stage.stage, stage]))
export const POST_SALE_STAGE_BY_KEY = new Map(POST_SALE_STAGES.map((stage) => [stage.key, stage]))
export const POST_SALE_STAGE_ORDER = new Map(POST_SALE_STAGES.map((stage, index) => [stage.key, index]))

const TRAINING_EXPECTED_STAGES = new Set([
  'customer_received',
  'installation_followup',
  'two_week_followup',
  'monthly_followup',
])

const ONBOARDING_OWNER_STAGES = new Set(['customer_received', 'installation_followup'])

export function postSaleStageKey(deal) {
  if (deal.pipeline !== POST_SALE_PIPELINE) return null
  return STAGE_BY_LABEL.get((deal.stage || '').toLowerCase())?.key ?? null
}

export function personLabel(person, fallback = 'Unassigned') {
  if (!person) return fallback
  return person.name ?? person.email ?? (person.id ? `Owner ${person.id}` : fallback)
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

// HubSpot date-only properties (installation_date, followup_date, trial_end_date)
// arrive as "YYYY-MM-DD". Passing those to `new Date(str)` parses them as UTC
// midnight, which shifts the calendar date back one day in the Americas.
export function parsePostSaleDate(value) {
  if (typeof value === 'string') {
    const match = DATE_ONLY.exec(value.trim())
    if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  }
  return parseFishbowlDate(value)
}

export function closeDateOf(deal) {
  return parsePostSaleDate(deal.close_date)
}

export function stageEnteredDateOf(deal) {
  const history = deal.stage_history ?? []
  if (history.length > 0) {
    return parseFishbowlDate(history[history.length - 1].changed_at)
  }
  return parseFishbowlDate(deal.close_date) || parseFishbowlDate(deal.create_date)
}

export function shippedDateOf(deal) {
  const history = deal.stage_history ?? []
  for (let i = history.length - 1; i >= 0; i--) {
    if ((history[i].stage || '').toLowerCase() === 'shipped') {
      return parseFishbowlDate(history[i].changed_at)
    }
  }
  return null
}

// Primary customer contact (prefers a contact that has an email address so
// reps can schedule trainings directly from the worksheet).
export function primaryContactOf(deal) {
  const contacts = deal.contacts ?? []
  if (contacts.length === 0) return null
  return contacts.find((c) => c.email) ?? contacts[0]
}

// Expected product(s) from the HubSpot enum property, falling back to deal
// line items when the custom property wasn't filled in.
export function unitsForDeal(deal) {
  if (deal.expected_products?.length) return deal.expected_products
  const items = deal.items ?? []
  const labels = []
  const seen = new Set()
  for (const item of items) {
    const label = (item.name || item.sku || '').trim()
    if (!label) continue
    const key = label.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    labels.push(label)
  }
  return labels
}

export function daysSinceLastContact(deal, now = new Date()) {
  const since = parseFishbowlDate(deal.last_contacted_date)
  if (since) {
    return Math.max(0, Math.floor((now - since) / (24 * 60 * 60 * 1000)))
  }
  return daysSinceLastActivity(deal, now)
}

export function contactSilenceSeverity(deal, now = new Date()) {
  const days = daysSinceLastContact(deal, now)
  if (days == null) return 'warn'
  if (days >= 30) return 'bad'
  if (days >= 14) return 'warn'
  return null
}

export function postSaleAgingSeverity(deal, stageKey, now = new Date()) {
  const stage = POST_SALE_STAGE_BY_KEY.get(stageKey)
  if (!stage?.sla) return null
  const days = daysInCurrentStage(deal, now)
  if (days == null) return null
  if (days >= stage.sla.badAt) return 'bad'
  if (days >= stage.sla.warnAt) return 'warn'
  return null
}

export function meetingSummaryOf(deal, stageKey, now = new Date()) {
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const parsed = (deal.meetings ?? [])
    .map((m) => ({ ...m, date: parseFishbowlDate(m.start_time) }))
    .filter((m) => m.date)
    .sort((a, b) => a.date - b.date)

  let nextMeeting = null
  let lastMeeting = null
  for (const meeting of parsed) {
    const isCompleted = (meeting.outcome || '').toUpperCase() === 'COMPLETED'
    if (meeting.date >= todayStart && !isCompleted) {
      if (!nextMeeting) nextMeeting = meeting
    } else {
      lastMeeting = meeting
    }
  }

  // Fall back to HubSpot's standard rollup date if meeting associations were
  // unavailable or empty.
  if (!lastMeeting && !nextMeeting && deal.last_meeting_date) {
    const fallbackDate = parseFishbowlDate(deal.last_meeting_date)
    if (fallbackDate) {
      lastMeeting = { id: null, title: null, start_time: deal.last_meeting_date, date: fallbackDate, outcome: null }
    }
  }

  const count = parsed.length > 0 ? parsed.length : lastMeeting ? 1 : 0
  const hasAnyMeeting = count > 0
  const needsTrainingCall = TRAINING_EXPECTED_STAGES.has(stageKey) && !hasAnyMeeting

  return {
    count,
    nextMeeting,
    lastMeeting,
    hasAnyMeeting,
    needsTrainingCall,
    allMeetings: parsed,
  }
}

export function trialStatusOf(deal, now = new Date()) {
  // HubSpot computes trial_end_date even on regular Purchases, so only treat
  // deals explicitly typed as a Trial as having an active trial countdown.
  const isTrial = (deal.purchase_type || '').toLowerCase().includes('trial')
  if (!isTrial) return null
  const endDate = parsePostSaleDate(deal.trial_end_date)
  if (!endDate) return { isTrial: true, endDate: null, daysRemaining: null, severity: null }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const endDay = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate())
  const daysRemaining = Math.round((endDay - today) / (24 * 60 * 60 * 1000))
  const severity = daysRemaining < 0 ? 'bad' : daysRemaining <= 21 ? 'warn' : null
  return { isTrial: true, endDate, daysRemaining, severity }
}

export function attentionReasons(deal, stageKey, now = new Date()) {
  const reasons = []
  const meetings = meetingSummaryOf(deal, stageKey, now)
  if (meetings.needsTrainingCall) reasons.push('No training/meeting logged')
  if ((deal.overdue_tasks_count ?? 0) > 0) {
    reasons.push(`${deal.overdue_tasks_count} overdue ${deal.overdue_tasks_count === 1 ? 'task' : 'tasks'}`)
  }
  const trial = trialStatusOf(deal, now)
  if (trial?.severity === 'bad') reasons.push('Trial expired')
  else if (trial?.severity === 'warn') reasons.push(`Trial ends in ${trial.daysRemaining}d`)
  if (postSaleAgingSeverity(deal, stageKey, now) === 'bad') reasons.push('Stalled in stage')
  if (contactSilenceSeverity(deal, now) === 'bad') reasons.push('30+ days without contact')
  if (ONBOARDING_OWNER_STAGES.has(stageKey) && !deal.onboarding_owner) reasons.push('No onboarding owner')
  return reasons
}

// --- Notes (separate from Sales Pipeline) ----------------------------------
// Stored in this browser only under its own key so commercial closing notes
// and post-sale onboarding/training notes stay cleanly separated.

const NOTES_KEY = 'coldblock_post_sale_notes'

export function loadPostSaleNotes() {
  try {
    const parsed = JSON.parse(localStorage.getItem(NOTES_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export function savePostSaleNote(dealId, text) {
  const notes = loadPostSaleNotes()
  if (text.trim() === '') {
    delete notes[dealId]
  } else {
    notes[dealId] = { text, updated_at: new Date().toISOString() }
  }
  try {
    localStorage.setItem(NOTES_KEY, JSON.stringify(notes))
    return { notes, saved: true }
  } catch {
    return { notes, saved: false }
  }
}

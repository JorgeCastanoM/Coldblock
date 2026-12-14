import { daysInCurrentStage, daysSinceLastActivity } from './deals.js'
import { parseFishbowlDate } from './format.js'
import { meetingSummaryOf, personLabel, primaryContactOf, stageEnteredDateOf, unitsForDeal } from './postSalePipeline.js'

export { meetingSummaryOf, personLabel, primaryContactOf, stageEnteredDateOf, unitsForDeal }

// Pre-Sales Pipeline stages in Active Sales Pipeline — everything where interest
// has been registered before entering Active Dialogue (plus Deferred Confirmed
// Interest as a toggleable chip so no open deal falls through the cracks).
export const PRE_PIPELINE_PIPELINE = 'Active Sales Pipeline'

export const PRE_PIPELINE_STAGES = [
  {
    key: 'qualified_uncontacted',
    label: 'Qualified Opportunity',
    shortLabel: 'Qualified (Uncontacted)',
    stage: 'qualified opportunity - uncontacted',
    tone: 'rose',
    hint: 'Assign owner & make first contact quickly (inbound forms & new leads)',
    sla: { warnAt: 3, badAt: 7 },
  },
  {
    key: 'outreach_underway',
    label: 'Outreach Underway',
    shortLabel: 'Outreach Underway',
    stage: 'outreach underway - attempting initial contact',
    tone: 'amber',
    hint: 'Attempting initial contact — book discovery call or move to deferred',
    sla: { warnAt: 14, badAt: 30 },
  },
  {
    key: 'deferred_dialogue',
    label: 'Deferred Dialogue',
    shortLabel: 'Deferred Dialogue',
    stage: 'deferred dialogue',
    tone: 'violet',
    hint: 'Paused interest — review periodically to re-open conversation',
    sla: { warnAt: 60, badAt: 90 },
  },
  {
    key: 'deferred_confirmed',
    label: 'Deferred Confirmed Interest',
    shortLabel: 'Deferred Confirmed',
    stage: 'deferred confirmed interest',
    tone: 'cyan',
    optional: true,
    hint: 'Confirmed interest waiting on customer budget or timing',
    sla: { warnAt: 60, badAt: 90 },
  },
]

export const DEFAULT_PRE_PIPELINE_STAGE_KEYS = PRE_PIPELINE_STAGES.map((stage) => stage.key)

export const PRE_PIPELINE_TONES = {
  rose: {
    pill: 'bg-rose-500/10 text-rose-700 ring-rose-500/25 dark:text-rose-300',
    bar: 'bg-rose-400',
  },
  amber: {
    pill: 'bg-amber-500/10 text-amber-700 ring-amber-500/25 dark:text-amber-300',
    bar: 'bg-amber-400',
  },
  violet: {
    pill: 'bg-violet-500/10 text-violet-700 ring-violet-500/25 dark:text-violet-300',
    bar: 'bg-violet-400',
  },
  cyan: {
    pill: 'bg-cyan-500/10 text-cyan-700 ring-cyan-500/25 dark:text-cyan-300',
    bar: 'bg-cyan-400',
  },
}

const STAGE_BY_LABEL = new Map(PRE_PIPELINE_STAGES.map((stage) => [stage.stage, stage]))
export const PRE_PIPELINE_STAGE_BY_KEY = new Map(PRE_PIPELINE_STAGES.map((stage) => [stage.key, stage]))
export const PRE_PIPELINE_STAGE_ORDER = new Map(PRE_PIPELINE_STAGES.map((stage, index) => [stage.key, index]))

export function prePipelineStageKey(deal) {
  if (deal.pipeline !== PRE_PIPELINE_PIPELINE) return null
  return STAGE_BY_LABEL.get((deal.stage || '').toLowerCase())?.key ?? null
}

export function isWebsiteFormDeal(deal) {
  const detail = (deal.source_detail || '').toLowerCase()
  const src = (deal.object_source || '').toUpperCase()
  return detail.includes('website form') || src === 'AUTOMATION_PLATFORM'
}

const ANALYTICS_SOURCE_LABELS = {
  ORGANIC_SEARCH: 'Organic Search',
  DIRECT_TRAFFIC: 'Direct Traffic',
  REFERRALS: 'Referral',
  AI_REFERRALS: 'AI Referral',
  PAID_SEARCH: 'Paid Search',
  PAID_SOCIAL: 'Paid Social',
  SOCIAL_MEDIA: 'Social Media',
  EMAIL_MARKETING: 'Email Marketing',
  OFFLINE: 'Offline / Direct',
}

export function dealSourceInfo(deal) {
  const conference = deal.contact_enrichment?.conference || null
  const contactSource = deal.contact_enrichment?.source || null
  const analyticsLabel = deal.analytics_source
    ? (ANALYTICS_SOURCE_LABELS[deal.analytics_source] ?? deal.analytics_source)
    : null

  if (isWebsiteFormDeal(deal)) {
    return {
      kind: 'website_form',
      primary: 'Website Form',
      detail: analyticsLabel || contactSource || null,
    }
  }
  if (conference) {
    return {
      kind: 'conference',
      primary: 'Conference',
      detail: conference,
    }
  }
  if (contactSource) {
    return {
      kind: 'contact_source',
      primary: contactSource,
      detail: analyticsLabel && analyticsLabel !== contactSource ? analyticsLabel : null,
    }
  }
  return {
    kind: 'manual',
    primary: 'CRM Manual',
    detail: analyticsLabel,
  }
}

export function effectiveCountry(deal) {
  return deal.country || deal.contact_enrichment?.country || null
}

export function effectiveSectors(deal) {
  if (deal.sectors?.length) return deal.sectors
  return deal.contact_enrichment?.subsectors ?? []
}

export function effectiveIcpTier(deal) {
  return deal.icp_tier || deal.contact_enrichment?.icp_tier || null
}

export function effectiveDigestionMethods(deal) {
  if (deal.current_digestion_methods?.length) return deal.current_digestion_methods
  return deal.contact_enrichment?.digestion_systems ?? []
}

export function isUnassignedDeal(deal) {
  return !deal.owner || !deal.owner.id
}

export function isNeverContacted(deal) {
  return !deal.last_contacted_date
}

export function daysSinceLastContactOnly(deal, now = new Date()) {
  const since = parseFishbowlDate(deal.last_contacted_date)
  if (!since) return null
  return Math.max(0, Math.floor((now - since) / (24 * 60 * 60 * 1000)))
}

export function prePipelineAgingSeverity(deal, stageKey, now = new Date()) {
  const stage = PRE_PIPELINE_STAGE_BY_KEY.get(stageKey)
  if (!stage?.sla) return null
  const days = daysInCurrentStage(deal, now)
  if (days == null) return null
  if (days >= stage.sla.badAt) return 'bad'
  if (days >= stage.sla.warnAt) return 'warn'
  return null
}

export function contactSilenceSeverity(deal, now = new Date()) {
  if (isNeverContacted(deal)) return 'bad'
  const days = daysSinceLastContactOnly(deal, now)
  if (days == null) return 'warn'
  if (days >= 30) return 'bad'
  if (days >= 14) return 'warn'
  return null
}

export function missingQualificationFields(deal) {
  const missing = []
  if (!effectiveCountry(deal)) missing.push('Country')
  if (effectiveSectors(deal).length === 0) missing.push('Sector')
  if (!effectiveIcpTier(deal)) missing.push('ICP Tier')
  if (deal.amount == null) missing.push('Amount')
  return missing
}

export function qualifiedAttentionReasons(deal, stageKey, now = new Date()) {
  const reasons = []
  if (isUnassignedDeal(deal)) reasons.push('Unassigned owner')
  if (isNeverContacted(deal)) reasons.push('Never contacted')
  if ((deal.overdue_tasks_count ?? 0) > 0) {
    reasons.push(`${deal.overdue_tasks_count} overdue ${deal.overdue_tasks_count === 1 ? 'task' : 'tasks'}`)
  }
  const aging = prePipelineAgingSeverity(deal, stageKey, now)
  if (aging === 'bad') reasons.push('Past stage SLA')
  const actDays = daysSinceLastActivity(deal, now)
  if (actDays != null && actDays >= 30) reasons.push(`${actDays}d without activity`)
  return reasons
}

export function createdYearOf(deal) {
  const date = parseFishbowlDate(deal.create_date)
  return date ? date.getFullYear() : null
}

// --- Local Notes (separate from Sales Pipeline & Post-sale Pipeline) --------

const NOTES_KEY = 'coldblock_qualified_opp_notes'

export function loadQualifiedNotes() {
  try {
    const parsed = JSON.parse(localStorage.getItem(NOTES_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export function saveQualifiedNote(dealId, text) {
  const notes = loadQualifiedNotes()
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

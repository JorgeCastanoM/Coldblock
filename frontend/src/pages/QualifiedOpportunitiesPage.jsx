import { useCallback, useEffect, useMemo, useState } from 'react'
import AppHeader from '../components/AppHeader.jsx'
import EngagedContactsTable from '../components/EngagedContactsTable.jsx'
import QualifiedOpportunitiesTable, {
  compactTotal,
  sortQualifiedRows,
} from '../components/QualifiedOpportunitiesTable.jsx'
import {
  AlertTriangleIcon,
  CalendarIcon,
  ChevronDownIcon,
  CloseIcon,
  DownloadIcon,
  LayersIcon,
  NoteIcon,
  STAGE_CHIP_ACTIVE,
  SearchIcon,
  SummaryChartIcon,
  UserIcon,
  segmentedButtonClass,
  segmentedTrackClass,
  selectControlClass,
} from '../components/ToolbarIcons.jsx'
import { useDashboardData } from '../context/DashboardDataContext.jsx'
import { sumAmountsByCurrency } from '../lib/format.js'
import {
  DEFAULT_PRE_PIPELINE_STAGE_KEYS,
  PRE_PIPELINE_STAGES,
  PRE_PIPELINE_STAGE_BY_KEY,
  PRE_PIPELINE_TONES,
  createdYearOf,
  dealSourceInfo,
  effectiveCountry,
  effectiveDigestionMethods,
  effectiveIcpTier,
  effectiveSectors,
  isNeverContacted,
  isUnassignedDeal,
  isWebsiteFormDeal,
  loadQualifiedNotes,
  personLabel,
  prePipelineStageKey,
  qualifiedAttentionReasons,
  saveQualifiedNote,
  unitsForDeal,
} from '../lib/qualifiedOpportunities.js'
import { getQualifiedLeads } from '../services/api.js'

function matchesQuery(deal, note, query) {
  if (!query) return true
  const contacts = (deal.contacts ?? []).flatMap((c) => [c.name, c.email, c.phone, c.job_title])
  const src = dealSourceInfo(deal)
  const haystack = [
    deal.name,
    deal.company,
    effectiveCountry(deal),
    effectiveIcpTier(deal),
    deal.stage,
    deal.next_step,
    personLabel(deal.owner),
    src.primary,
    src.detail,
    note?.text,
    ...effectiveSectors(deal),
    ...effectiveDigestionMethods(deal),
    ...unitsForDeal(deal),
    ...contacts,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return haystack.includes(query)
}

function splitTotal(rows) {
  const byCurr = sumAmountsByCurrency(
    rows.map((r) => r.deal),
    (d) => d.amount,
    (d) => d.currency,
    'USD',
  )
  const { USD, ...others } = byCurr
  const primaryCurrency = USD != null || Object.keys(others).length === 0 ? 'USD' : Object.keys(others)[0]
  const primary = primaryCurrency === 'USD' ? (USD ?? 0) : others[primaryCurrency]
  const rest = Object.fromEntries(
    Object.entries(others).filter(([currency, amount]) => currency !== primaryCurrency && amount),
  )
  return {
    primary: compactTotal({ [primaryCurrency]: primary }),
    detail: Object.keys(rest).length ? `+ ${compactTotal(rest)}` : null,
  }
}

function StageMixBar({ rows }) {
  const byStage = new Map()
  let total = 0
  for (const { stageKey } of rows) {
    byStage.set(stageKey, (byStage.get(stageKey) ?? 0) + 1)
    total += 1
  }
  return (
    <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-ink/[0.05]">
      {total > 0 &&
        PRE_PIPELINE_STAGES.filter((stage) => byStage.get(stage.key)).map((stage) => (
          <div
            key={stage.key}
            className={PRE_PIPELINE_TONES[stage.tone].bar}
            style={{ width: `${(byStage.get(stage.key) / total) * 100}%` }}
            title={`${stage.label}: ${byStage.get(stage.key)}`}
          />
        ))}
    </div>
  )
}

function FocusCard({ label, sublabel, rows, badge, active, tone = 'default', pending, onClick }) {
  const total = pending ? { primary: '—', detail: null } : splitTotal(rows)
  const borderStyle = active
    ? 'border-[#007dc5] bg-[#007dc5]/[0.06] ring-1 ring-[#007dc5]/40 dark:border-sky-400 dark:bg-sky-400/10 dark:ring-sky-400/40'
    : tone === 'danger'
      ? 'border-rose-500/40 bg-rose-500/[0.05] hover:border-rose-500/60 hover:bg-rose-500/[0.09]'
      : tone === 'warn'
        ? 'border-amber-500/40 bg-amber-500/[0.05] hover:border-amber-500/60 hover:bg-amber-500/[0.09]'
        : 'border-surface-border bg-surface-raised hover:border-slate-400 hover:bg-ink/[0.03] dark:hover:border-slate-600'

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-xl border px-3.5 py-2.5 text-left shadow-panel transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${borderStyle}`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-xs font-semibold text-ink">
          {label} {sublabel && <span className="font-normal text-ink-subtle">{sublabel}</span>}
        </p>
        {badge && (
          <span
            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
              tone === 'danger'
                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
            }`}
          >
            {badge}
          </span>
        )}
      </div>
      <p className="mt-1 truncate text-lg font-semibold tabular-nums tracking-tight text-ink">
        {pending ? '—' : `${rows.length} ${rows.length === 1 ? 'deal' : 'deals'}`}
      </p>
      <p className="truncate text-xs text-ink-subtle" title={total.detail ?? undefined}>
        {pending ? 'Loading…' : total.primary}
        {total.detail && ` · ${total.detail}`}
      </p>
      <StageMixBar rows={rows} />
    </button>
  )
}

function StageChip({ stage, count, active, onToggle }) {
  const tone = PRE_PIPELINE_TONES[stage.tone]
  const activeStyle = STAGE_CHIP_ACTIVE[stage.tone] ?? 'border-surface-border bg-surface-raised text-ink'
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
        active
          ? `${activeStyle} shadow-sm`
          : `${stage.optional ? 'border-dashed' : ''} border-surface-border/80 bg-surface-raised/50 text-ink-subtle hover:border-surface-border hover:bg-surface-raised hover:text-ink`
      }`}
    >
      <span className={`h-2 w-2 shrink-0 rounded-full transition-colors ${active ? tone.bar : 'bg-slate-300 dark:bg-slate-600'}`} />
      <span className="whitespace-nowrap">{stage.optional && !active ? `+ ${stage.label}` : stage.label}</span>
      <span
        className={`rounded-full px-1.5 py-px text-[11px] font-semibold tabular-nums ${
          active ? 'bg-ink/[0.05] text-current' : 'text-ink-subtle'
        }`}
      >
        {count}
      </span>
    </button>
  )
}

export default function QualifiedOpportunitiesPage() {
  const { summary, error, loading, refresh } = useDashboardData()
  const deals = summary?.deals ?? []

  const [subView, setSubView] = useState('deals') // 'deals' | 'contacts'
  const [stageKeys, setStageKeys] = useState(() => new Set(DEFAULT_PRE_PIPELINE_STAGE_KEYS))
  const [focusFilter, setFocusFilter] = useState('all') // 'all' | 'unassigned' | 'never_contacted' | 'website_form' | 'attention' | 'deferred'
  const [groupBy, setGroupBy] = useState('stage') // 'stage' | 'owner' | 'source' | 'icp' | 'none'
  const [ownerFilter, setOwnerFilter] = useState('all')
  const [sourceFilter, setSourceFilter] = useState('all') // 'all' | 'website_form' | 'conference' | 'manual'
  const [icpFilter, setIcpFilter] = useState('all')
  const [yearFilter, setYearFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [showSummary, setShowSummary] = useState(false)
  const [sort, setSort] = useState({ key: 'days_in_stage', dir: 'desc' })
  const [notes, setNotes] = useState(loadQualifiedNotes)
  const [exporting, setExporting] = useState(false)

  // Lazy-loaded secondary sub-view: Engaged Contacts (SQL) & 2026 Conference leads with no Deal yet
  const [leadsData, setLeadsData] = useState(null)
  const [leadsLoading, setLeadsLoading] = useState(false)
  const [leadsError, setLeadsError] = useState(null)

  const loadLeads = useCallback(async () => {
    setLeadsLoading(true)
    setLeadsError(null)
    try {
      const data = await getQualifiedLeads()
      setLeadsData(data)
    } catch (err) {
      const detail = err?.response?.data?.detail
      setLeadsError(typeof detail === 'string' ? detail : 'Could not load Engaged Contacts from HubSpot.')
    } finally {
      setLeadsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (subView === 'contacts' && !leadsData && !leadsLoading) {
      loadLeads()
    }
  }, [subView, leadsData, leadsLoading, loadLeads])

  const handleSaveNote = useCallback((dealId, text) => {
    const result = saveQualifiedNote(dealId, text)
    setNotes(result.notes)
    return result.saved
  }, [])

  const candidates = useMemo(
    () =>
      deals
        .map((deal) => ({ deal, stageKey: prePipelineStageKey(deal) }))
        .filter((row) => row.stageKey),
    [deals],
  )

  const owners = useMemo(
    () =>
      [...new Set(candidates.map(({ deal }) => personLabel(deal.owner)))].sort((a, b) =>
        a === 'Unassigned' ? -1 : b === 'Unassigned' ? 1 : a.localeCompare(b),
      ),
    [candidates],
  )

  const icpTiers = useMemo(
    () =>
      [...new Set(candidates.map(({ deal }) => effectiveIcpTier(deal)).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [candidates],
  )

  const years = useMemo(
    () =>
      [...new Set(candidates.map(({ deal }) => createdYearOf(deal)).filter(Boolean))].sort((a, b) => b - a),
    [candidates],
  )

  // Pre-stage filtering (dropdowns + search) so stage chip counts stay accurate while toggling chips.
  const baseRows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return candidates.filter(({ deal }) => {
      if (ownerFilter !== 'all' && personLabel(deal.owner) !== ownerFilter) return false
      if (sourceFilter !== 'all') {
        const src = dealSourceInfo(deal).kind
        if (sourceFilter === 'website_form' && src !== 'website_form') return false
        if (sourceFilter === 'conference' && src !== 'conference') return false
        if (sourceFilter === 'manual' && (src === 'website_form' || src === 'conference')) return false
      }
      if (icpFilter !== 'all' && (effectiveIcpTier(deal) || 'Unset') !== icpFilter) return false
      if (yearFilter !== 'all' && String(createdYearOf(deal)) !== yearFilter) return false
      if (!matchesQuery(deal, notes[deal.deal_id], needle)) return false
      return true
    })
  }, [candidates, ownerFilter, sourceFilter, icpFilter, yearFilter, query, notes])

  const stageCounts = useMemo(() => {
    const counts = new Map()
    for (const { stageKey } of baseRows) {
      counts.set(stageKey, (counts.get(stageKey) ?? 0) + 1)
    }
    return counts
  }, [baseRows])

  const stageRows = useMemo(
    () => baseRows.filter((row) => stageKeys.has(row.stageKey)),
    [baseRows, stageKeys],
  )

  // Focus card subsets
  const focusBuckets = useMemo(() => {
    const now = new Date()
    return {
      all: stageRows,
      unassigned: stageRows.filter(({ deal }) => isUnassignedDeal(deal)),
      never_contacted: stageRows.filter(({ deal }) => isNeverContacted(deal)),
      website_form: stageRows.filter(({ deal }) => isWebsiteFormDeal(deal)),
      attention: stageRows.filter(({ deal, stageKey }) => qualifiedAttentionReasons(deal, stageKey, now).length > 0),
      deferred: stageRows.filter(
        ({ stageKey }) => stageKey === 'deferred_dialogue' || stageKey === 'deferred_confirmed',
      ),
    }
  }, [stageRows])

  const visibleRows = focusBuckets[focusFilter] ?? stageRows

  const groups = useMemo(() => {
    if (groupBy === 'none') {
      return [{ key: 'all', title: 'All Pre-Pipeline Opportunities', rows: sortQualifiedRows(visibleRows, sort) }]
    }
    if (groupBy === 'stage') {
      return PRE_PIPELINE_STAGES.filter((s) => stageKeys.has(s.key)).map((stage) => ({
        key: stage.key,
        title: stage.label,
        subtitle: stage.hint,
        rows: sortQualifiedRows(
          visibleRows.filter((r) => r.stageKey === stage.key),
          sort,
        ),
      }))
    }
    const map = new Map()
    for (const row of visibleRows) {
      let key
      if (groupBy === 'owner') key = personLabel(row.deal.owner)
      else if (groupBy === 'source') key = dealSourceInfo(row.deal).primary
      else if (groupBy === 'icp') key = effectiveIcpTier(row.deal) || 'No ICP Tier'
      else key = PRE_PIPELINE_STAGE_BY_KEY.get(row.stageKey)?.label ?? row.deal.stage
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(row)
    }
    const keys = [...map.keys()].sort((a, b) => {
      if (a === 'Unassigned' || a === 'Website Form') return -1
      if (b === 'Unassigned' || b === 'Website Form') return 1
      if (a === 'No ICP Tier') return 1
      if (b === 'No ICP Tier') return -1
      return a.localeCompare(b)
    })
    return keys.map((key) => ({
      key,
      title: key,
      rows: sortQualifiedRows(map.get(key), sort),
    }))
  }, [visibleRows, groupBy, sort, stageKeys])

  function toggleStage(key) {
    setStageKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  async function handleExportExcel() {
    setExporting(true)
    try {
      const { downloadQualifiedOpportunitiesExcel } = await import('../lib/qualifiedOpportunitiesExcel.js')
      const stamp = new Date().toISOString().slice(0, 10)
      await downloadQualifiedOpportunitiesExcel(groups, notes, `ColdBlock-Qualified-Opportunities-${stamp}.xlsx`)
    } finally {
      setExporting(false)
    }
  }

  const noteCount = Object.keys(notes).length
  const isDefaultStages =
    stageKeys.size === DEFAULT_PRE_PIPELINE_STAGE_KEYS.length &&
    DEFAULT_PRE_PIPELINE_STAGE_KEYS.every((key) => stageKeys.has(key))
  const hasActiveFilters =
    focusFilter !== 'all' ||
    ownerFilter !== 'all' ||
    sourceFilter !== 'all' ||
    icpFilter !== 'all' ||
    yearFilter !== 'all' ||
    query.trim() !== '' ||
    !isDefaultStages

  function resetFilters() {
    setFocusFilter('all')
    setOwnerFilter('all')
    setSourceFilter('all')
    setIcpFilter('all')
    setYearFilter('all')
    setQuery('')
    setStageKeys(new Set(DEFAULT_PRE_PIPELINE_STAGE_KEYS))
  }

  return (
    <div className="min-h-screen px-6 pb-10">
      <AppHeader
        title="Qualified Opportunities"
        onRefresh={subView === 'contacts' ? loadLeads : refresh}
        loading={subView === 'contacts' ? leadsLoading : loading}
        compact
      />

      <div className="mx-auto w-full">
        {error && subView === 'deals' && (
          <div className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {/* Unified compact control bar */}
        <section
          aria-label="Qualified opportunities controls"
          className="mb-3 overflow-hidden rounded-xl border border-surface-border bg-surface-raised shadow-panel"
        >
          {/* Row 1: Sub-view switcher, quick triage pills, Summary toggle & Export Excel */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <div role="tablist" aria-label="Qualified views" className={segmentedTrackClass}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={subView === 'deals'}
                  onClick={() => setSubView('deals')}
                  className={segmentedButtonClass(subView === 'deals')}
                >
                  <span>Pre-Pipeline Deals</span>
                  <span className="rounded-full bg-ink/[0.05] px-1.5 py-px text-[11px] font-semibold tabular-nums text-current">
                    {candidates.length}
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={subView === 'contacts'}
                  onClick={() => setSubView('contacts')}
                  className={segmentedButtonClass(subView === 'contacts')}
                >
                  <span>Engaged Contacts</span>
                  {leadsData?.counts?.total != null && (
                    <span className="rounded-full bg-ink/[0.05] px-1.5 py-px text-[11px] font-semibold tabular-nums text-current">
                      {leadsData.counts.total}
                    </span>
                  )}
                </button>
              </div>

              {subView === 'deals' && focusBuckets.unassigned.length > 0 && (
                <button
                  type="button"
                  onClick={() => setFocusFilter((f) => (f === 'unassigned' ? 'all' : 'unassigned'))}
                  aria-pressed={focusFilter === 'unassigned'}
                  title="Pre-pipeline deals without a HubSpot owner"
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 ${
                    focusFilter === 'unassigned'
                      ? 'border-rose-500 bg-rose-500/20 text-rose-900 shadow-sm dark:border-rose-400 dark:bg-rose-400/20 dark:text-rose-200'
                      : 'border-rose-500/35 bg-rose-500/10 text-rose-700 hover:border-rose-500/60 hover:bg-rose-500/15 dark:text-rose-300'
                  }`}
                >
                  <AlertTriangleIcon />
                  <span className="font-semibold tabular-nums">{focusBuckets.unassigned.length} unassigned</span>
                </button>
              )}

              {subView === 'deals' && focusBuckets.never_contacted.length > 0 && (
                <button
                  type="button"
                  onClick={() => setFocusFilter((f) => (f === 'never_contacted' ? 'all' : 'never_contacted'))}
                  aria-pressed={focusFilter === 'never_contacted'}
                  title="Deals with zero recorded outreach or contact activity"
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    focusFilter === 'never_contacted'
                      ? 'border-amber-500 bg-amber-500/20 text-amber-900 shadow-sm dark:border-amber-400 dark:bg-amber-400/20 dark:text-amber-200'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-800 hover:border-amber-500/70 hover:bg-amber-500/15 dark:text-amber-300'
                  }`}
                >
                  <AlertTriangleIcon />
                  <span className="font-semibold tabular-nums">
                    {focusBuckets.never_contacted.length} never contacted
                  </span>
                </button>
              )}
            </div>

            {subView === 'deals' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowSummary((v) => !v)}
                  aria-expanded={showSummary}
                  aria-controls="qualified-summary"
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                    showSummary
                      ? 'border-[#007dc5]/45 bg-[#007dc5]/10 text-[#007dc5] dark:border-sky-400/45 dark:bg-sky-400/10 dark:text-sky-300'
                      : 'border-surface-border bg-surface/60 text-ink-muted hover:bg-ink/[0.04] hover:text-ink'
                  }`}
                >
                  <SummaryChartIcon />
                  <span>Summary</span>
                  <ChevronDownIcon rotated={showSummary} />
                </button>

                <button
                  type="button"
                  onClick={handleExportExcel}
                  disabled={exporting || visibleRows.length === 0}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <DownloadIcon />
                  <span>{exporting ? 'Exporting…' : 'Export Excel'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Row 2 (Pre-Pipeline Deals): Stage chips + scoped search & filter dropdowns */}
          {subView === 'deals' && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-surface-border/60 bg-surface/60 px-3 py-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {PRE_PIPELINE_STAGES.map((stage) => (
                  <StageChip
                    key={stage.key}
                    stage={stage}
                    count={stageCounts.get(stage.key) ?? 0}
                    active={stageKeys.has(stage.key)}
                    onToggle={() => toggleStage(stage.key)}
                  />
                ))}
              </div>

              <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                <div className="relative w-full sm:w-52 lg:w-60">
                  <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-ink-subtle">
                    <SearchIcon />
                  </span>
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search account, contact, country…"
                    aria-label="Search qualified opportunities"
                    className="h-8 w-full rounded-lg border border-surface-border bg-surface-raised pl-8 pr-7 text-xs text-ink placeholder:text-ink-subtle transition-colors focus:border-[#007dc5] focus:outline-none dark:focus:border-sky-400"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label="Clear search"
                      className="absolute inset-y-0 right-1.5 my-auto inline-flex h-5 w-5 items-center justify-center rounded-md text-ink-subtle transition hover:bg-ink/[0.05] hover:text-ink"
                    >
                      <CloseIcon />
                    </button>
                  )}
                </div>

                <div className="relative">
                  <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-ink-subtle">
                    <LayersIcon />
                  </span>
                  <select
                    value={groupBy}
                    onChange={(e) => setGroupBy(e.target.value)}
                    aria-label="Group by"
                    className={selectControlClass(groupBy !== 'stage', true)}
                  >
                    <option value="stage">Group: Stage</option>
                    <option value="owner">Group: Owner</option>
                    <option value="source">Group: Source</option>
                    <option value="icp">Group: ICP Tier</option>
                    <option value="none">No grouping</option>
                  </select>
                </div>

                <div className="relative">
                  <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-ink-subtle">
                    <UserIcon />
                  </span>
                  <select
                    value={ownerFilter}
                    onChange={(e) => setOwnerFilter(e.target.value)}
                    aria-label="Owner"
                    className={selectControlClass(ownerFilter !== 'all', true)}
                  >
                    <option value="all">All owners</option>
                    {owners.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </div>

                <select
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  aria-label="Source"
                  className={selectControlClass(sourceFilter !== 'all')}
                >
                  <option value="all">All sources</option>
                  <option value="website_form">Website Forms</option>
                  <option value="conference">Conferences</option>
                  <option value="manual">CRM Manual / Other</option>
                </select>

                {icpTiers.length > 0 && (
                  <select
                    value={icpFilter}
                    onChange={(e) => setIcpFilter(e.target.value)}
                    aria-label="ICP Tier"
                    className={selectControlClass(icpFilter !== 'all')}
                  >
                    <option value="all">All ICP tiers</option>
                    {icpTiers.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                    <option value="Unset">No ICP tier</option>
                  </select>
                )}

                <div className="relative">
                  <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-ink-subtle">
                    <CalendarIcon />
                  </span>
                  <select
                    value={yearFilter}
                    onChange={(e) => setYearFilter(e.target.value)}
                    aria-label="Created year"
                    className={selectControlClass(yearFilter !== 'all', true)}
                  >
                    <option value="all">All years</option>
                    {years.map((y) => (
                      <option key={y} value={String(y)}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex h-8 items-center rounded-lg px-2 text-xs font-medium text-[#007dc5] transition hover:bg-[#007dc5]/10 dark:text-sky-300 dark:hover:bg-sky-400/10"
                  >
                    Reset
                  </button>
                )}

                <span
                  title="Qualified notes are saved in this browser only and included in Excel exports."
                  className="hidden items-center gap-1 whitespace-nowrap pl-1 text-[11px] text-ink-subtle 2xl:inline-flex"
                >
                  <NoteIcon />
                  <span>
                    {noteCount > 0 ? `${noteCount} local ${noteCount === 1 ? 'note' : 'notes'}` : 'Local notes'}
                  </span>
                </span>
              </div>
            </div>
          )}
        </section>

        {subView === 'contacts' ? (
          <EngagedContactsTable
            data={leadsData}
            loading={leadsLoading}
            error={leadsError}
            onRefresh={loadLeads}
          />
        ) : (
          <>
            {/* Collapsible Actionable Focus Cards */}
            <div id="qualified-summary" hidden={!showSummary}>
              <div className="mb-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                <FocusCard
                  label="All Pre-Pipeline"
                  rows={focusBuckets.all}
                  active={focusFilter === 'all'}
                  pending={loading && !summary}
                  onClick={() => setFocusFilter('all')}
                />
                <FocusCard
                  label="Unassigned"
                  badge={focusBuckets.unassigned.length > 0 ? 'Assign' : null}
                  tone={focusBuckets.unassigned.length > 0 ? 'danger' : 'default'}
                  rows={focusBuckets.unassigned}
                  active={focusFilter === 'unassigned'}
                  pending={loading && !summary}
                  onClick={() => setFocusFilter((f) => (f === 'unassigned' ? 'all' : 'unassigned'))}
                />
                <FocusCard
                  label="Never Contacted"
                  badge={focusBuckets.never_contacted.length > 0 ? 'Urgent' : null}
                  tone={focusBuckets.never_contacted.length > 0 ? 'danger' : 'default'}
                  rows={focusBuckets.never_contacted}
                  active={focusFilter === 'never_contacted'}
                  pending={loading && !summary}
                  onClick={() => setFocusFilter((f) => (f === 'never_contacted' ? 'all' : 'never_contacted'))}
                />
                <FocusCard
                  label="Website Forms"
                  sublabel="inbound"
                  rows={focusBuckets.website_form}
                  active={focusFilter === 'website_form'}
                  pending={loading && !summary}
                  onClick={() => setFocusFilter((f) => (f === 'website_form' ? 'all' : 'website_form'))}
                />
                <FocusCard
                  label="Needs Attention"
                  badge={focusBuckets.attention.length > 0 ? 'SLA / Tasks' : null}
                  tone={focusBuckets.attention.length > 0 ? 'warn' : 'default'}
                  rows={focusBuckets.attention}
                  active={focusFilter === 'attention'}
                  pending={loading && !summary}
                  onClick={() => setFocusFilter((f) => (f === 'attention' ? 'all' : 'attention'))}
                />
                <FocusCard
                  label="Deferred"
                  sublabel="nurture"
                  rows={focusBuckets.deferred}
                  active={focusFilter === 'deferred'}
                  pending={loading && !summary}
                  onClick={() => setFocusFilter((f) => (f === 'deferred' ? 'all' : 'deferred'))}
                />
              </div>
            </div>

            <QualifiedOpportunitiesTable
              groups={groups}
              notes={notes}
              onSaveNote={handleSaveNote}
              sort={sort}
              onSort={setSort}
            />
          </>
        )}
      </div>
    </div>
  )
}

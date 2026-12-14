import { useCallback, useMemo, useState } from 'react'
import AppHeader from '../components/AppHeader.jsx'
import PostSaleTable, { compactTotal, sortPostSaleRows } from '../components/PostSaleTable.jsx'
import {
  AlertTriangleIcon,
  CalendarIcon,
  ChevronDownIcon,
  CloseIcon,
  DownloadIcon,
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
  POST_SALE_STAGES,
  POST_SALE_TONES,
  attentionReasons,
  closeDateOf,
  loadPostSaleNotes,
  meetingSummaryOf,
  personLabel,
  postSaleStageKey,
  savePostSaleNote,
  trialStatusOf,
  unitsForDeal,
} from '../lib/postSalePipeline.js'

const ALL_STAGE_KEYS = POST_SALE_STAGES.map((stage) => stage.key)

const GROUP_OPTIONS = [
  { key: 'stage', label: 'Stage' },
  { key: 'owner', label: 'Sales' },
  { key: 'onboarding', label: 'Onboarding' },
  { key: 'none', label: 'Flat' },
]

function matchesQuery(deal, note, query) {
  if (!query) return true
  const contacts = (deal.contacts ?? []).flatMap((c) => [c.name, c.email, c.phone, c.job_title])
  const haystack = [
    deal.name,
    deal.company,
    deal.country,
    deal.shipping_address,
    deal.purchase_type,
    deal.next_step,
    deal.stage,
    personLabel(deal.owner),
    deal.onboarding_owner ? personLabel(deal.onboarding_owner) : '',
    note?.text,
    ...unitsForDeal(deal),
    ...(deal.sectors ?? []),
    ...contacts,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return haystack.includes(query)
}

function amountByCurrency(rows) {
  return sumAmountsByCurrency(
    rows.map((row) => row.deal),
    (deal) => deal.amount,
    (deal) => deal.currency,
    'USD',
  )
}

function splitTotal(rows) {
  const { USD, ...others } = amountByCurrency(rows)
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
        POST_SALE_STAGES.filter((stage) => byStage.get(stage.key)).map((stage) => (
          <div
            key={stage.key}
            className={POST_SALE_TONES[stage.tone].bar}
            style={{ width: `${(byStage.get(stage.key) / total) * 100}%` }}
            title={`${stage.label}: ${byStage.get(stage.key)}`}
          />
        ))}
    </div>
  )
}

function SummaryCard({ label, sublabel, rows, badge, active, tone = 'default', pending, onClick }) {
  const total = pending ? { primary: '—', detail: null } : splitTotal(rows)
  const borderStyle = active
    ? 'border-[#007dc5] bg-[#007dc5]/[0.06] ring-1 ring-[#007dc5]/40 dark:border-sky-400 dark:bg-sky-400/10 dark:ring-sky-400/40'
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
          <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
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
  const tone = POST_SALE_TONES[stage.tone]
  const activeStyle = STAGE_CHIP_ACTIVE[stage.tone] ?? 'border-surface-border bg-surface-raised text-ink'
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
        active
          ? `${activeStyle} shadow-sm`
          : 'border-surface-border/80 bg-surface-raised/50 text-ink-subtle hover:border-surface-border hover:bg-surface-raised hover:text-ink'
      }`}
    >
      <span className={`h-2 w-2 shrink-0 rounded-full transition-colors ${active ? tone.bar : 'bg-slate-300 dark:bg-slate-600'}`} />
      <span className="whitespace-nowrap">{stage.label}</span>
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

export default function PostSalePipelinePage() {
  const { summary, error, loading, refresh } = useDashboardData()
  const deals = summary?.deals ?? []

  const [stageKeys, setStageKeys] = useState(() => new Set(ALL_STAGE_KEYS))
  const [groupBy, setGroupBy] = useState('stage') // 'stage' | 'owner' | 'onboarding' | 'none'
  const [focusFilter, setFocusFilter] = useState('all') // 'all' | 'attention' | 'no_meeting' | 'overdue_tasks' | 'trials' | 'unassigned_onboarding'
  const [closeYear, setCloseYear] = useState('all')
  const [owner, setOwner] = useState('all')
  const [onboardingOwner, setOnboardingOwner] = useState('all')
  const [purchaseType, setPurchaseType] = useState('all')
  const [query, setQuery] = useState('')
  const [showSummary, setShowSummary] = useState(false)
  const [sort, setSort] = useState({ key: 'days_in_stage', dir: 'desc' })
  const [notes, setNotes] = useState(loadPostSaleNotes)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState(null)

  const handleSaveNote = useCallback((dealId, text) => {
    const result = savePostSaleNote(dealId, text)
    setNotes(result.notes)
    return result.saved
  }, [])

  const candidates = useMemo(
    () =>
      deals
        .map((deal) => ({
          deal,
          stageKey: postSaleStageKey(deal),
          close: closeDateOf(deal),
        }))
        .filter((row) => row.stageKey),
    [deals],
  )

  // Total counts across all post-sale deals before filters so we hide stages
  // that currently have 0 deals ("ignora las que estan en 0").
  const nonEmptyStages = useMemo(() => {
    const totals = new Map()
    for (const { stageKey } of candidates) totals.set(stageKey, (totals.get(stageKey) ?? 0) + 1)
    return POST_SALE_STAGES.filter((stage) => (totals.get(stage.key) ?? 0) > 0)
  }, [candidates])

  const years = useMemo(() => {
    const found = new Set()
    for (const { close } of candidates) if (close) found.add(close.getFullYear())
    return [...found].sort((a, b) => b - a)
  }, [candidates])

  const owners = useMemo(
    () => [...new Set(candidates.map(({ deal }) => personLabel(deal.owner)))].sort((a, b) => a.localeCompare(b)),
    [candidates],
  )

  const onboardingOwners = useMemo(
    () =>
      [
        ...new Set(
          candidates
            .map(({ deal }) => (deal.onboarding_owner ? personLabel(deal.onboarding_owner) : null))
            .filter(Boolean),
        ),
      ].sort((a, b) => a.localeCompare(b)),
    [candidates],
  )

  const purchaseTypes = useMemo(
    () => [...new Set(candidates.map(({ deal }) => deal.purchase_type).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [candidates],
  )

  const passesFocus = useCallback((row, filterKey) => {
    if (filterKey === 'all') return true
    if (filterKey === 'no_meeting') return meetingSummaryOf(row.deal, row.stageKey).needsTrainingCall
    if (filterKey === 'overdue_tasks') return (row.deal.overdue_tasks_count ?? 0) > 0
    if (filterKey === 'trials') return Boolean(trialStatusOf(row.deal))
    if (filterKey === 'unassigned_onboarding') return !row.deal.onboarding_owner
    if (filterKey === 'attention') return attentionReasons(row.deal, row.stageKey).length > 0
    return true
  }, [])

  // Rows passing search + dropdowns (before stage filter so chip counts reflect
  // the current filters without jumping to 0 when a chip is toggled off).
  const preStageRows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return candidates.filter((row) => {
      const { deal, close } = row
      if (closeYear !== 'all' && String(close?.getFullYear() ?? '') !== closeYear) return false
      if (owner !== 'all' && personLabel(deal.owner) !== owner) return false
      if (onboardingOwner === 'unassigned' && deal.onboarding_owner) return false
      if (
        onboardingOwner !== 'all' &&
        onboardingOwner !== 'unassigned' &&
        personLabel(deal.onboarding_owner, '') !== onboardingOwner
      ) {
        return false
      }
      if (purchaseType !== 'all' && (deal.purchase_type ?? '') !== purchaseType) return false
      if (!passesFocus(row, focusFilter)) return false
      if (!matchesQuery(deal, notes[deal.deal_id], needle)) return false
      return true
    })
  }, [candidates, closeYear, owner, onboardingOwner, purchaseType, focusFilter, passesFocus, query, notes])

  const stageCounts = useMemo(() => {
    const counts = new Map()
    for (const { stageKey } of preStageRows) counts.set(stageKey, (counts.get(stageKey) ?? 0) + 1)
    return counts
  }, [preStageRows])

  const filteredRows = useMemo(
    () => preStageRows.filter((row) => stageKeys.has(row.stageKey)),
    [preStageRows, stageKeys],
  )

  // Summary buckets computed over rows passing non-focus filters + selected stages
  // so KPI cards remain meaningful even while clicking a focus filter card.
  const baseStageRows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return candidates.filter((row) => {
      const { deal, close } = row
      if (!stageKeys.has(row.stageKey)) return false
      if (closeYear !== 'all' && String(close?.getFullYear() ?? '') !== closeYear) return false
      if (owner !== 'all' && personLabel(deal.owner) !== owner) return false
      if (onboardingOwner === 'unassigned' && deal.onboarding_owner) return false
      if (
        onboardingOwner !== 'all' &&
        onboardingOwner !== 'unassigned' &&
        personLabel(deal.onboarding_owner, '') !== onboardingOwner
      ) {
        return false
      }
      if (purchaseType !== 'all' && (deal.purchase_type ?? '') !== purchaseType) return false
      if (!matchesQuery(deal, notes[deal.deal_id], needle)) return false
      return true
    })
  }, [candidates, stageKeys, closeYear, owner, onboardingOwner, purchaseType, query, notes])

  const shippingRows = useMemo(
    () => baseStageRows.filter((row) => row.stageKey === 'ready_to_ship' || row.stageKey === 'shipped'),
    [baseStageRows],
  )
  const installRows = useMemo(
    () =>
      baseStageRows.filter(
        (row) => row.stageKey === 'customer_received' || row.stageKey === 'installation_followup',
      ),
    [baseStageRows],
  )
  const followupRows = useMemo(
    () =>
      baseStageRows.filter(
        (row) => row.stageKey === 'two_week_followup' || row.stageKey === 'monthly_followup',
      ),
    [baseStageRows],
  )
  const noMeetingRows = useMemo(
    () => baseStageRows.filter((row) => meetingSummaryOf(row.deal, row.stageKey).needsTrainingCall),
    [baseStageRows],
  )
  const overdueTaskRows = useMemo(
    () => baseStageRows.filter((row) => (row.deal.overdue_tasks_count ?? 0) > 0),
    [baseStageRows],
  )
  const attentionRows = useMemo(
    () => baseStageRows.filter((row) => attentionReasons(row.deal, row.stageKey).length > 0),
    [baseStageRows],
  )

  const groups = useMemo(() => {
    if (groupBy === 'none') {
      return [{ key: 'all', title: 'All active post-sale deals', rows: sortPostSaleRows(filteredRows, sort) }]
    }
    if (groupBy === 'owner' || groupBy === 'onboarding') {
      const byOwner = new Map()
      for (const row of filteredRows) {
        const label =
          groupBy === 'owner'
            ? personLabel(row.deal.owner)
            : personLabel(row.deal.onboarding_owner, 'Unassigned onboarding')
        if (!byOwner.has(label)) byOwner.set(label, [])
        byOwner.get(label).push(row)
      }
      return [...byOwner.entries()]
        .sort(([a], [b]) => {
          if (a.startsWith('Unassigned')) return 1
          if (b.startsWith('Unassigned')) return -1
          return a.localeCompare(b)
        })
        .map(([label, rows]) => ({
          key: label,
          title: label,
          rows: sortPostSaleRows(rows, sort),
        }))
    }
    // Default: grouped by Post-sale Stage in journey order (skipping 0-deal stages).
    const byStage = new Map()
    for (const row of filteredRows) {
      if (!byStage.has(row.stageKey)) byStage.set(row.stageKey, [])
      byStage.get(row.stageKey).push(row)
    }
    return POST_SALE_STAGES.filter((stage) => (byStage.get(stage.key)?.length ?? 0) > 0).map((stage) => ({
      key: stage.key,
      title: stage.label,
      subtitle: stage.hint,
      tone: stage.tone,
      rows: sortPostSaleRows(byStage.get(stage.key), sort),
    }))
  }, [filteredRows, groupBy, sort])

  const noteCount = Object.keys(notes).length

  const toggleStage = (key) => {
    setStageKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const selectStageBucket = (keys) => {
    setFocusFilter('all')
    setStageKeys((prev) => {
      const same = prev.size === keys.length && keys.every((k) => prev.has(k))
      return new Set(same ? ALL_STAGE_KEYS : keys)
    })
  }

  const handleSort = (key) => {
    setSort((prev) => (prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }))
  }

  const handleExport = async () => {
    setExporting(true)
    setExportError(null)
    try {
      const { downloadPostSaleExcel } = await import('../lib/postSaleExcel.js')
      await downloadPostSaleExcel(groups, notes)
    } catch (err) {
      console.error('Post-sale Excel export failed', err)
      setExportError('Could not export the workbook. Please try again.')
    } finally {
      setExporting(false)
    }
  }

  const showInitialLoad = loading && !summary
  const hasVisibleStages = nonEmptyStages.some((stage) => stageKeys.has(stage.key))
  const isAllStagesSelected =
    stageKeys.size === ALL_STAGE_KEYS.length && ALL_STAGE_KEYS.every((key) => stageKeys.has(key))
  const hasActiveFilters =
    closeYear !== 'all' ||
    focusFilter !== 'all' ||
    owner !== 'all' ||
    onboardingOwner !== 'all' ||
    purchaseType !== 'all' ||
    query.trim() !== '' ||
    !isAllStagesSelected
  const canExport = !exporting && groups.some((group) => group.rows.length > 0)

  const resetFilters = () => {
    setCloseYear('all')
    setFocusFilter('all')
    setOwner('all')
    setOnboardingOwner('all')
    setPurchaseType('all')
    setQuery('')
    setStageKeys(new Set(ALL_STAGE_KEYS))
  }

  return (
    <div className="flex h-dvh flex-col overflow-x-hidden overflow-y-auto px-6 pb-3">
      <AppHeader compact title="Post-sale Pipeline" onRefresh={refresh} loading={loading} />

      <div className="mx-auto flex min-h-0 w-full flex-1 flex-col">
        {error && (
          <div className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {/* Unified compact control bar */}
        <section
          aria-label="Post-sale pipeline controls"
          className="mb-2.5 shrink-0 overflow-hidden rounded-xl border border-surface-border bg-surface-raised shadow-panel"
        >
          {/* Row 1: Grouping, Close Year, Alert pills, Summary toggle & Export Excel */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Group by" className={segmentedTrackClass}>
                {GROUP_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setGroupBy(opt.key)}
                    aria-pressed={groupBy === opt.key}
                    className={segmentedButtonClass(groupBy === opt.key)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="relative">
                <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-ink-subtle">
                  <CalendarIcon />
                </span>
                <select
                  aria-label="Purchase year"
                  value={closeYear}
                  onChange={(event) => setCloseYear(event.target.value)}
                  className={selectControlClass(closeYear !== 'all', true)}
                >
                  <option value="all">All years</option>
                  {years.map((y) => (
                    <option key={y} value={String(y)}>
                      Closed {y}
                    </option>
                  ))}
                </select>
              </div>

              {noMeetingRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => setFocusFilter((prev) => (prev === 'no_meeting' ? 'all' : 'no_meeting'))}
                  aria-pressed={focusFilter === 'no_meeting'}
                  title={`${noMeetingRows.length} ${noMeetingRows.length === 1 ? 'customer' : 'customers'} in install/follow-up with no training or meeting logged`}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    focusFilter === 'no_meeting'
                      ? 'border-amber-500 bg-amber-500/20 text-amber-900 shadow-sm dark:border-amber-400 dark:bg-amber-400/20 dark:text-amber-200'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-800 hover:border-amber-500/70 hover:bg-amber-500/15 dark:text-amber-300'
                  }`}
                >
                  <AlertTriangleIcon />
                  <span className="font-semibold tabular-nums">{noMeetingRows.length} no meeting</span>
                </button>
              )}

              {overdueTaskRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => setFocusFilter((prev) => (prev === 'overdue_tasks' ? 'all' : 'overdue_tasks'))}
                  aria-pressed={focusFilter === 'overdue_tasks'}
                  title={`${overdueTaskRows.length} post-sale deals with overdue HubSpot tasks`}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 ${
                    focusFilter === 'overdue_tasks'
                      ? 'border-rose-500 bg-rose-500/20 text-rose-900 shadow-sm dark:border-rose-400 dark:bg-rose-400/20 dark:text-rose-200'
                      : 'border-rose-500/35 bg-rose-500/10 text-rose-700 hover:border-rose-500/60 hover:bg-rose-500/15 dark:text-rose-300'
                  }`}
                >
                  <AlertTriangleIcon />
                  <span className="font-semibold tabular-nums">{overdueTaskRows.length} overdue tasks</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSummary((value) => !value)}
                aria-expanded={showSummary}
                aria-controls="post-sale-summary"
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
                onClick={handleExport}
                disabled={!canExport}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <DownloadIcon />
                <span>{exporting ? 'Exporting…' : 'Export Excel'}</span>
              </button>
            </div>
          </div>

          {/* Row 2: Stage chips + scoped search & filter dropdowns */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-surface-border/60 bg-surface/60 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {nonEmptyStages.map((stage) => (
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
              <div className="relative w-full sm:w-56 lg:w-64">
                <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-ink-subtle">
                  <SearchIcon />
                </span>
                <input
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search account, contact, unit, notes…"
                  aria-label="Search post-sale deals"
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

              <select
                aria-label="Focus filter"
                value={focusFilter}
                onChange={(event) => setFocusFilter(event.target.value)}
                className={selectControlClass(focusFilter !== 'all')}
              >
                <option value="all">All post-sale</option>
                <option value="attention">Needs attention</option>
                <option value="no_meeting">No meeting / training yet</option>
                <option value="overdue_tasks">Overdue tasks</option>
                <option value="trials">90-Day Trials</option>
                <option value="unassigned_onboarding">Unassigned onboarding</option>
              </select>

              <div className="relative">
                <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-ink-subtle">
                  <UserIcon />
                </span>
                <select
                  value={owner}
                  onChange={(event) => setOwner(event.target.value)}
                  className={selectControlClass(owner !== 'all', true)}
                  aria-label="Sales owner"
                >
                  <option value="all">All sales owners</option>
                  {owners.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              <select
                value={onboardingOwner}
                onChange={(event) => setOnboardingOwner(event.target.value)}
                className={selectControlClass(onboardingOwner !== 'all')}
                aria-label="Onboarding owner"
              >
                <option value="all">All onboarding</option>
                <option value="unassigned">Unassigned onboarding</option>
                {onboardingOwners.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>

              {purchaseTypes.length > 0 && (
                <select
                  value={purchaseType}
                  onChange={(event) => setPurchaseType(event.target.value)}
                  className={selectControlClass(purchaseType !== 'all')}
                  aria-label="Transaction type"
                >
                  <option value="all">All types</option>
                  {purchaseTypes.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              )}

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
                title="Post-sale notes are saved separately in this browser and included in Excel exports."
                className="hidden items-center gap-1 whitespace-nowrap pl-1 text-[11px] text-ink-subtle 2xl:inline-flex"
              >
                <NoteIcon />
                <span>
                  {noteCount > 0 ? `${noteCount} local ${noteCount === 1 ? 'note' : 'notes'}` : 'Local notes'}
                </span>
              </span>
            </div>
          </div>
        </section>

        <div id="post-sale-summary" hidden={!showSummary} className="shrink-0">
          <div className="mb-2.5 grid shrink-0 grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            <SummaryCard
              label="All active"
              rows={baseStageRows}
              active={focusFilter === 'all' && isAllStagesSelected}
              pending={showInitialLoad}
              onClick={() => {
                setFocusFilter('all')
                setStageKeys(new Set(ALL_STAGE_KEYS))
              }}
            />
            <SummaryCard
              label="Shipping"
              sublabel="Ready & Shipped"
              rows={shippingRows}
              active={
                focusFilter === 'all' &&
                stageKeys.size === 2 &&
                stageKeys.has('ready_to_ship') &&
                stageKeys.has('shipped')
              }
              pending={showInitialLoad}
              onClick={() => selectStageBucket(['ready_to_ship', 'shipped'])}
            />
            <SummaryCard
              label="Install & Training"
              rows={installRows}
              active={
                focusFilter === 'all' &&
                stageKeys.size === 2 &&
                stageKeys.has('customer_received') &&
                stageKeys.has('installation_followup')
              }
              pending={showInitialLoad}
              onClick={() => selectStageBucket(['customer_received', 'installation_followup'])}
            />
            <SummaryCard
              label="Follow-up"
              sublabel="2 wk & Monthly"
              rows={followupRows}
              active={
                focusFilter === 'all' &&
                stageKeys.size === 2 &&
                stageKeys.has('two_week_followup') &&
                stageKeys.has('monthly_followup')
              }
              pending={showInitialLoad}
              onClick={() => selectStageBucket(['two_week_followup', 'monthly_followup'])}
            />
            <SummaryCard
              label="Needs attention"
              badge={noMeetingRows.length > 0 ? `${noMeetingRows.length} no mtg` : undefined}
              rows={attentionRows}
              tone={attentionRows.length > 0 ? 'warn' : 'default'}
              active={focusFilter === 'attention'}
              pending={showInitialLoad}
              onClick={() => setFocusFilter((prev) => (prev === 'attention' ? 'all' : 'attention'))}
            />
          </div>
        </div>

        {exportError && (
          <p role="alert" className="mb-2 text-[13px] text-rose-600 dark:text-rose-400">
            {exportError}
          </p>
        )}

        {showInitialLoad ? (
          <div className="flex min-h-[16rem] items-center justify-center rounded-xl border border-surface-border bg-surface-raised text-sm text-ink-subtle">
            Loading post-sale deals from HubSpot…
          </div>
        ) : !hasVisibleStages && nonEmptyStages.length > 0 ? (
          <div className="flex min-h-[10rem] items-center justify-center rounded-xl border border-dashed border-surface-border text-sm text-ink-subtle">
            Pick at least one stage above.
          </div>
        ) : (
          <PostSaleTable
            groups={groups}
            grouped={groupBy !== 'none'}
            sort={sort}
            onSort={handleSort}
            notes={notes}
            onSaveNote={handleSaveNote}
          />
        )}
      </div>
    </div>
  )
}

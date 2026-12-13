import { useCallback, useMemo, useState } from 'react'
import AppHeader from '../components/AppHeader.jsx'
import PostSaleTable, { compactTotal, sortPostSaleRows } from '../components/PostSaleTable.jsx'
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

const controlClass =
  'rounded-lg border border-surface-border bg-surface px-2 py-1.5 text-[13px] text-ink placeholder:text-ink-subtle focus:border-sky-500 focus:outline-none'

const ALL_STAGE_KEYS = POST_SALE_STAGES.map((stage) => stage.key)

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
    <div className="mt-1.5 flex h-1 overflow-hidden rounded-full bg-ink/[0.05]">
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
    ? 'border-sky-500 bg-sky-500/[0.06] ring-1 ring-sky-500'
    : tone === 'warn'
      ? 'border-amber-500/40 bg-amber-500/[0.05] hover:bg-amber-500/[0.09]'
      : 'border-surface-border bg-surface-raised hover:bg-ink/[0.03]'

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-lg border px-3 py-2 text-left shadow-panel transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${borderStyle}`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-sm font-semibold text-ink">
          {label} {sublabel && <span className="font-normal text-ink-subtle">{sublabel}</span>}
        </p>
        {badge && (
          <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
            {badge}
          </span>
        )}
      </div>
      <p className="mt-0.5 truncate text-lg font-semibold tabular-nums text-ink">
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
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      className={`inline-flex items-center gap-2 rounded-full border px-2 py-1 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
        active
          ? 'border-surface-border bg-surface-raised text-ink shadow-panel'
          : 'border-surface-border text-ink-subtle hover:text-ink'
      }`}
    >
      <span className={`h-2.5 w-2.5 rounded-full ${active ? tone.bar : 'bg-ink/[0.15]'}`} />
      {stage.label}
      <span className="tabular-nums text-xs text-ink-subtle">{count}</span>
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

  return (
    <div className="flex h-dvh flex-col overflow-auto px-2 pb-2">
      <AppHeader compact title="Post-sale Pipeline" onRefresh={refresh} loading={loading} />

      <div className="mx-auto flex min-h-0 w-full flex-1 flex-col">
        {error && (
          <div className="mb-5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-ink">Post-sale fulfillment &amp; customer follow-up</h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowSummary((value) => !value)}
              aria-expanded={showSummary}
              aria-controls="post-sale-summary"
              className="rounded border border-surface-border px-3 py-1.5 text-xs text-ink-muted hover:text-ink"
            >
              {showSummary ? 'Hide summary' : 'Show summary'}
            </button>
            <select
              aria-label="Purchase year"
              value={closeYear}
              onChange={(event) => setCloseYear(event.target.value)}
              className={controlClass}
            >
              <option value="all">All years</option>
              {years.map((y) => (
                <option key={y} value={String(y)}>
                  Closed {y}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div id="post-sale-summary" hidden={!showSummary} className="shrink-0">
          <div className="mb-2 grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            <SummaryCard
              label="All active"
              rows={baseStageRows}
              active={focusFilter === 'all' && stageKeys.size === ALL_STAGE_KEYS.length}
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

        {(noMeetingRows.length > 0 || overdueTaskRows.length > 0) && (
          <div
            className={`mb-2 flex w-full shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs ${
              focusFilter === 'no_meeting' || focusFilter === 'overdue_tasks'
                ? 'border-amber-500 bg-amber-500/15'
                : 'border-amber-500/30 bg-amber-500/10'
            }`}
          >
            <span className="text-amber-800 dark:text-amber-300">
              {noMeetingRows.length > 0 && (
                <>
                  <span className="font-semibold">
                    {noMeetingRows.length} {noMeetingRows.length === 1 ? 'customer' : 'customers'}
                  </span>{' '}
                  in install/follow-up with no training or meeting logged
                </>
              )}
              {noMeetingRows.length > 0 && overdueTaskRows.length > 0 && ' · '}
              {overdueTaskRows.length > 0 && (
                <>
                  <span className="font-semibold">{overdueTaskRows.length}</span> with overdue HubSpot tasks
                </>
              )}
            </span>
            <div className="flex flex-wrap items-center gap-3">
              {noMeetingRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => setFocusFilter((prev) => (prev === 'no_meeting' ? 'all' : 'no_meeting'))}
                  className="text-xs font-medium text-amber-800 underline dark:text-amber-300"
                >
                  {focusFilter === 'no_meeting' ? 'Show all' : 'Filter no-meeting'}
                </button>
              )}
              {overdueTaskRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => setFocusFilter((prev) => (prev === 'overdue_tasks' ? 'all' : 'overdue_tasks'))}
                  className="text-xs font-medium text-amber-800 underline dark:text-amber-300"
                >
                  {focusFilter === 'overdue_tasks' ? 'Show all' : 'Filter overdue tasks'}
                </button>
              )}
            </div>
          </div>
        )}

        <div className="mb-2 flex shrink-0 flex-wrap items-center gap-2">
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

        <div className="mb-2 flex shrink-0 flex-wrap items-center gap-2">
          <select
            aria-label="Group by"
            value={groupBy}
            onChange={(event) => setGroupBy(event.target.value)}
            className={controlClass}
          >
            <option value="stage">Group by Stage</option>
            <option value="owner">Group by Sales Owner</option>
            <option value="onboarding">Group by Onboarding</option>
            <option value="none">Flat list</option>
          </select>

          <select
            aria-label="Focus filter"
            value={focusFilter}
            onChange={(event) => setFocusFilter(event.target.value)}
            className={controlClass}
          >
            <option value="all">All post-sale</option>
            <option value="attention">Needs attention</option>
            <option value="no_meeting">No meeting / training yet</option>
            <option value="overdue_tasks">Overdue tasks</option>
            <option value="trials">90-Day Trials</option>
            <option value="unassigned_onboarding">Unassigned onboarding</option>
          </select>

          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search account, contact, email, unit, country, next step, notes…"
            className={`${controlClass} min-w-[14rem] flex-1`}
            aria-label="Search post-sale deals"
          />

          <select
            value={owner}
            onChange={(event) => setOwner(event.target.value)}
            className={controlClass}
            aria-label="Sales owner"
          >
            <option value="all">All sales owners</option>
            {owners.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>

          <select
            value={onboardingOwner}
            onChange={(event) => setOnboardingOwner(event.target.value)}
            className={controlClass}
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
              className={controlClass}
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

          <button
            type="button"
            onClick={handleExport}
            disabled={exporting || groups.every((group) => group.rows.length === 0)}
            className="rounded-lg border border-surface-border bg-surface-raised px-3 py-1.5 text-xs font-medium text-ink transition hover:bg-ink/[0.05] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {exporting ? 'Exporting…' : 'Export Excel'}
          </button>
        </div>

        {exportError && (
          <p role="alert" className="mb-2 text-[13px] text-rose-600 dark:text-rose-400">
            {exportError}
          </p>
        )}

        <p className="mb-2 text-xs text-ink-subtle">
          Post-sale notes are saved separately in this browser
          {noteCount > 0 && ` (${noteCount} ${noteCount === 1 ? 'note' : 'notes'})`} · Included in Excel exports.
        </p>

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

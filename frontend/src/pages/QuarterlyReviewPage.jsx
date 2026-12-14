import { useCallback, useMemo, useState } from 'react'
import AppHeader from '../components/AppHeader.jsx'
import QuarterlyReviewTable, { compactTotal, sortRows } from '../components/QuarterlyReviewTable.jsx'
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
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
  DEFAULT_STAGE_KEYS,
  QUARTERS,
  REVIEW_STAGES,
  STAGE_TONES,
  closeDateOf,
  loadNotes,
  quarterOf,
  reviewStageKey,
  saveNote,
} from '../lib/quarterlyReview.js'

function ownerLabel(deal) {
  return deal.owner?.name ?? deal.owner?.email ?? (deal.owner ? `Owner ${deal.owner.id}` : 'Unassigned')
}

function matchesQuery(deal, note, query) {
  if (!query) return true
  const haystack = [
    deal.name,
    deal.company,
    deal.country,
    deal.purchase_type,
    deal.deal_type,
    ownerLabel(deal),
    note?.text,
    ...(deal.expected_products ?? []),
    ...(deal.sectors ?? []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return haystack.includes(query)
}

function usdTotal(rows) {
  return sumAmountsByCurrency(
    rows.map((row) => row.deal),
    (deal) => deal.amount,
    (deal) => deal.currency,
    'USD',
  )
}

// Stacked bar of a quarter's dollars by stage, so the mix (how much is
// already in purchasing vs still in dialogue) reads at a glance.
function StageMixBar({ rows }) {
  const byStage = new Map()
  let total = 0
  for (const { deal, stageKey } of rows) {
    const amount = Number(deal.amount) || 0
    byStage.set(stageKey, (byStage.get(stageKey) ?? 0) + amount)
    total += amount
  }
  return (
    <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-ink/[0.05]">
      {total > 0 &&
        REVIEW_STAGES.filter((stage) => byStage.get(stage.key)).map((stage) => (
          <div
            key={stage.key}
            className={STAGE_TONES[stage.tone].bar}
            style={{ width: `${(byStage.get(stage.key) / total) * 100}%` }}
            title={`${stage.label}: ${compactTotal({ USD: byStage.get(stage.key) })}`}
          />
        ))}
    </div>
  )
}

// USD stays the headline; any other currency drops to the detail line rather
// than truncating the headline into "$1.76M USD + $12…".
function splitTotal(rows) {
  const { USD, ...others } = usdTotal(rows)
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

function QuarterCard({ label, sublabel, rows, active, current, pending, onClick }) {
  const total = pending ? { primary: '—', detail: null } : splitTotal(rows)
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-xl border px-3.5 py-2.5 text-left shadow-panel transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
        active
          ? 'border-[#007dc5] bg-[#007dc5]/[0.06] ring-1 ring-[#007dc5]/40 dark:border-sky-400 dark:bg-sky-400/10 dark:ring-sky-400/40'
          : 'border-surface-border bg-surface-raised hover:border-slate-400 hover:bg-ink/[0.03] dark:hover:border-slate-600'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
          <span className="text-ink">{label}</span>{' '}
          <span className="font-normal normal-case tracking-normal text-ink-subtle">{sublabel}</span>
        </p>
        {current && (
          <span className="rounded-full bg-[#007dc5]/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#007dc5] dark:bg-sky-400/15 dark:text-sky-300">
            Now
          </span>
        )}
      </div>
      <p className="mt-1 truncate text-lg font-semibold tabular-nums tracking-tight text-ink">{total.primary}</p>
      <p className="truncate text-xs text-ink-subtle" title={total.detail ?? undefined}>
        {pending ? 'Loading…' : `${rows.length} ${rows.length === 1 ? 'deal' : 'deals'}`}
        {total.detail && ` · ${total.detail}`}
      </p>
      <StageMixBar rows={rows} />
    </button>
  )
}

function StageChip({ stage, count, active, onToggle }) {
  const tone = STAGE_TONES[stage.tone]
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

export default function QuarterlyReviewPage() {
  const { summary, error, loading, refresh } = useDashboardData()
  const deals = summary?.deals ?? []

  const now = new Date()
  const currentYear = now.getFullYear()
  const currentQuarter = quarterOf(now)

  const [year, setYear] = useState(currentYear)
  // null = whole year; 1-4 = one quarter; 'past_due' = carried-over deals only.
  const [quarter, setQuarter] = useState(currentQuarter)
  const [stageKeys, setStageKeys] = useState(() => new Set(DEFAULT_STAGE_KEYS))
  const [owner, setOwner] = useState('all')
  const [query, setQuery] = useState('')
  const [showSummary, setShowSummary] = useState(false)
  const [sort, setSort] = useState({ key: 'close', dir: 'asc' })
  const [notes, setNotes] = useState(loadNotes)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState(null)

  const handleSaveNote = useCallback((dealId, text) => {
    const result = saveNote(dealId, text)
    setNotes(result.notes)
    return result.saved
  }, [])

  const candidates = useMemo(
    () =>
      deals
        .map((deal) => ({ deal, stageKey: reviewStageKey(deal), close: closeDateOf(deal) }))
        .filter((row) => row.stageKey),
    [deals],
  )

  const years = useMemo(() => {
    const found = new Set([currentYear])
    for (const { close } of candidates) if (close) found.add(close.getFullYear())
    return [...found].sort((a, b) => a - b)
  }, [candidates, currentYear])

  const owners = useMemo(
    () => [...new Set(candidates.map(({ deal }) => ownerLabel(deal)))].sort((a, b) => a.localeCompare(b)),
    [candidates],
  )

  // Everything below the stage chips: rows for the chosen year that pass the
  // owner + search filters, before the stage filter (so chip counts stay put
  // while toggling).
  const yearRows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const isCurrentYear = year === currentYear
    const rows = { quarters: { 1: [], 2: [], 3: [], 4: [] }, pastDue: [], noDate: [] }
    for (const row of candidates) {
      const { deal, close } = row
      if (owner !== 'all' && ownerLabel(deal) !== owner) continue
      if (!matchesQuery(deal, notes[deal.deal_id], needle)) continue
      if (!close) {
        if (isCurrentYear && !deal.is_closed) rows.noDate.push(row)
      } else if (close.getFullYear() === year) {
        rows.quarters[quarterOf(close)].push(row)
      } else if (isCurrentYear && !deal.is_closed && close.getFullYear() < year) {
        // Still open with a close date in an earlier year — it slipped and
        // nobody moved the date. Shown so it can't silently drop off the sheet.
        rows.pastDue.push(row)
      }
    }
    return rows
  }, [candidates, year, currentYear, owner, query, notes])

  const stageCounts = useMemo(() => {
    const counts = new Map()
    const all = [...Object.values(yearRows.quarters).flat(), ...yearRows.pastDue, ...yearRows.noDate]
    for (const { stageKey } of all) counts.set(stageKey, (counts.get(stageKey) ?? 0) + 1)
    return counts
  }, [yearRows])

  const byStage = useCallback((rows) => rows.filter((row) => stageKeys.has(row.stageKey)), [stageKeys])

  const quarterRows = useMemo(
    () => Object.fromEntries(QUARTERS.map((q) => [q.key, byStage(yearRows.quarters[q.key])])),
    [yearRows, byStage],
  )
  const pastDueRows = useMemo(() => byStage(yearRows.pastDue), [yearRows, byStage])
  const noDateRows = useMemo(() => byStage(yearRows.noDate), [yearRows, byStage])

  const groups = useMemo(() => {
    const result = []
    if ((quarter === null || quarter === 'past_due') && pastDueRows.length > 0) {
      result.push({
        key: 'past_due',
        title: 'Past due',
        subtitle: `Open, but the close date is before ${year} — update it in HubSpot`,
        tone: 'warn',
        rows: sortRows(pastDueRows, sort),
      })
    }
    for (const q of QUARTERS) {
      if (quarter !== null && quarter !== q.key) continue
      result.push({
        key: `q${q.key}`,
        title: `${q.label} ${year}`,
        subtitle: q.months,
        current: year === currentYear && q.key === currentQuarter,
        rows: sortRows(quarterRows[q.key], sort),
      })
    }
    if (quarter === null && noDateRows.length > 0) {
      result.push({ key: 'no_date', title: 'No close date', rows: sortRows(noDateRows, sort) })
    }
    return result
  }, [quarter, pastDueRows, quarterRows, noDateRows, sort, year, currentYear, currentQuarter])

  const yearTotalRows = useMemo(() => QUARTERS.flatMap((q) => quarterRows[q.key]), [quarterRows])
  const noteCount = Object.keys(notes).length

  const isDefaultStages =
    stageKeys.size === DEFAULT_STAGE_KEYS.length && DEFAULT_STAGE_KEYS.every((key) => stageKeys.has(key))
  const hasActiveFilters = query.trim() !== '' || owner !== 'all' || !isDefaultStages

  const resetFilters = () => {
    setQuery('')
    setOwner('all')
    setStageKeys(new Set(DEFAULT_STAGE_KEYS))
  }

  const toggleStage = (key) => {
    setStageKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const handleSort = (key) => {
    setSort((prev) => (prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }))
  }

  const handleExport = async () => {
    setExporting(true)
    setExportError(null)
    try {
      const { downloadReviewExcel } = await import('../lib/quarterlyReviewExcel.js')
      const scope = quarter === null ? 'full-year' : quarter === 'past_due' ? 'past-due' : `q${quarter}`
      await downloadReviewExcel(groups, notes, year, scope)
    } catch (error) {
      console.error('Excel export failed', error)
      setExportError('Could not export the workbook. Please try again.')
    } finally {
      setExporting(false)
    }
  }

  const changeYear = (value) => {
    setYear(value)
    if (quarter === 'past_due') setQuarter(null)
  }

  const showInitialLoad = loading && !summary
  const yearIndex = years.indexOf(year)
  const canExport = !exporting && groups.some((group) => group.rows.length > 0)

  return (
    <div className="flex h-dvh flex-col overflow-x-hidden overflow-y-auto px-6 pb-3">
      <AppHeader compact title="Sales Pipeline" onRefresh={refresh} loading={loading} />

      <div className="mx-auto flex min-h-0 w-full flex-1 flex-col">
        {error && (
          <div className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {/* Unified compact control bar */}
        <section
          aria-label="Pipeline controls"
          className="mb-2.5 shrink-0 overflow-hidden rounded-xl border border-surface-border bg-surface-raised shadow-panel"
        >
          {/* Row 1: Period navigation (Year + Quarter segmented control + Past-due pill) and primary actions */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              {/* Year stepper */}
              <div className="inline-flex h-8 items-center rounded-lg border border-surface-border bg-surface/70 p-0.5">
                <button
                  type="button"
                  onClick={() => changeYear(years[yearIndex - 1])}
                  disabled={yearIndex <= 0}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition hover:bg-surface-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-30"
                  aria-label="Previous year"
                >
                  <ChevronLeftIcon />
                </button>
                <select
                  value={year}
                  onChange={(event) => changeYear(Number(event.target.value))}
                  className="h-7 cursor-pointer rounded-md bg-transparent px-1.5 text-[13px] font-semibold tabular-nums text-ink focus:outline-none"
                  aria-label="Year"
                >
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => changeYear(years[yearIndex + 1])}
                  disabled={yearIndex >= years.length - 1}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition hover:bg-surface-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-30"
                  aria-label="Next year"
                >
                  <ChevronRightIcon />
                </button>
              </div>

              {/* Quarter segmented switcher */}
              <div role="group" aria-label="Quarter" className={segmentedTrackClass}>
                <button
                  type="button"
                  onClick={() => setQuarter(null)}
                  aria-pressed={quarter === null}
                  className={segmentedButtonClass(quarter === null)}
                >
                  Full year
                </button>
                {QUARTERS.map((q) => {
                  const isActive = quarter === q.key
                  const isCurrent = year === currentYear && q.key === currentQuarter
                  return (
                    <button
                      key={q.key}
                      type="button"
                      onClick={() => setQuarter(q.key)}
                      aria-pressed={isActive}
                      title={`${q.label} · ${q.months}${isCurrent ? ' (Current quarter)' : ''}`}
                      className={segmentedButtonClass(isActive)}
                    >
                      <span>{q.label}</span>
                      {isCurrent && (
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            isActive ? 'bg-[#007dc5] dark:bg-sky-400' : 'bg-[#007dc5]/60 dark:bg-sky-400/70'
                          }`}
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  )
                })}
              </div>

              {/* Compact past-due alert pill (replaces full-width warning banner) */}
              {pastDueRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => setQuarter((prev) => (prev === 'past_due' ? null : 'past_due'))}
                  aria-pressed={quarter === 'past_due'}
                  title={`${pastDueRows.length} open ${pastDueRows.length === 1 ? 'deal' : 'deals'} closing before ${year} (${compactTotal(usdTotal(pastDueRows))}). Click to ${quarter === 'past_due' ? 'show full year' : 'filter past due only'}.`}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    quarter === 'past_due'
                      ? 'border-amber-500 bg-amber-500/20 text-amber-900 shadow-sm dark:border-amber-400 dark:bg-amber-400/20 dark:text-amber-200'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-800 hover:border-amber-500/70 hover:bg-amber-500/15 dark:text-amber-300'
                  }`}
                >
                  <AlertTriangleIcon />
                  <span className="font-semibold tabular-nums">{pastDueRows.length} past due</span>
                  <span className="hidden tabular-nums opacity-80 sm:inline">
                    · {compactTotal(usdTotal(pastDueRows))}
                  </span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSummary((value) => !value)}
                aria-expanded={showSummary}
                aria-controls="pipeline-summary"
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

          {/* Row 2: Stage filters on the left; scoped search, owner selector, reset, and notes indicator on the right */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-surface-border/60 bg-surface/60 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {REVIEW_STAGES.map((stage) => (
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
              <div className="relative w-full sm:w-64 lg:w-72">
                <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-ink-subtle">
                  <SearchIcon />
                </span>
                <input
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search account, country, product, notes…"
                  aria-label="Search deals"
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
                  <UserIcon />
                </span>
                <select
                  value={owner}
                  onChange={(event) => setOwner(event.target.value)}
                  aria-label="Owner"
                  className={selectControlClass(owner !== 'all', true)}
                >
                  <option value="all">All owners</option>
                  {owners.map((name) => (
                    <option key={name} value={name}>
                      {name}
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
                title="Notes are saved in this browser only and included in Excel exports."
                className="hidden items-center gap-1 whitespace-nowrap pl-1 text-[11px] text-ink-subtle xl:inline-flex"
              >
                <NoteIcon />
                <span>
                  {noteCount > 0 ? `${noteCount} local ${noteCount === 1 ? 'note' : 'notes'}` : 'Local notes'}
                </span>
              </span>
            </div>
          </div>
        </section>

        {/* Expandable quarterly rollup cards */}
        <div id="pipeline-summary" hidden={!showSummary} className="shrink-0">
          <div className="mb-2.5 grid shrink-0 grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            <QuarterCard
              label="Full year"
              sublabel={year}
              rows={yearTotalRows}
              active={quarter === null}
              pending={showInitialLoad}
              onClick={() => setQuarter(null)}
            />
            {QUARTERS.map((q) => (
              <QuarterCard
                key={q.key}
                label={q.label}
                sublabel={q.months}
                rows={quarterRows[q.key]}
                active={quarter === q.key}
                current={year === currentYear && q.key === currentQuarter}
                pending={showInitialLoad}
                onClick={() => setQuarter((prev) => (prev === q.key ? null : q.key))}
              />
            ))}
          </div>
        </div>

        {exportError && (
          <p role="alert" className="mb-2 text-[13px] text-rose-600 dark:text-rose-400">
            {exportError}
          </p>
        )}

        {showInitialLoad ? (
          <div className="flex min-h-[16rem] items-center justify-center rounded-xl border border-surface-border bg-surface-raised text-sm text-ink-subtle">
            Loading deals from HubSpot…
          </div>
        ) : stageKeys.size === 0 ? (
          <div className="flex min-h-[10rem] items-center justify-center rounded-xl border border-dashed border-surface-border text-sm text-ink-subtle">
            Pick at least one stage above.
          </div>
        ) : (
          <QuarterlyReviewTable
            groups={groups}
            year={year}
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

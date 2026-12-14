import { useMemo, useState } from 'react'
import AppHeader from '../components/AppHeader.jsx'
import TaskBucketSection from '../components/TaskBucketSection.jsx'
import TaskPeopleBoard from '../components/TaskPeopleBoard.jsx'
import TaskScopePicker from '../components/TaskScopePicker.jsx'
import TaskSourceFilter, { SourceDot, filterChipClass } from '../components/TaskSourceFilter.jsx'
import TasksSubNav from '../components/TasksSubNav.jsx'
import {
  AlertTriangleIcon,
  CloseIcon,
  SearchIcon,
  SortIcon,
  segmentedButtonClass,
  segmentedTrackClass,
  selectControlClass,
} from '../components/ToolbarIcons.jsx'
import { useTasksData } from '../context/TasksDataContext.jsx'
import {
  AGING_BANDS,
  BUCKET_META,
  BUCKET_TABS,
  SOURCE_KEYS,
  SOURCE_LABELS,
  TASK_SORT_OPTIONS,
  buildPeopleBoard,
  compareTasks,
  countAging,
  countBySource,
  matchesScope,
  matchesSource,
  matchesTaskQuery,
  overdueAgingKey,
  scopeName,
  sortPeopleBoard,
} from '../lib/tasks.js'

function toneValueClass(tone) {
  if (tone === 'bad') return 'text-red-600 dark:text-red-400'
  if (tone === 'warn') return 'text-amber-600 dark:text-amber-400'
  return 'text-ink'
}

function filterBuckets(bucketMap, keep) {
  return Object.fromEntries(Object.entries(bucketMap).map(([key, rows]) => [key, rows.filter(keep)]))
}

function TasksSkeleton() {
  return (
    <div className="animate-pulse space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[1, 2, 3].map((key) => (
          <div key={key} className="h-[4.5rem] rounded-xl border border-surface-border bg-surface-raised" />
        ))}
      </div>
      <div className="h-80 rounded-xl border border-surface-border bg-surface-raised" />
    </div>
  )
}

function emptyCopy(bucket, name, agingFilter = 'all', source = 'all') {
  const where = source === 'all' ? '' : ` in ${SOURCE_LABELS[source]}`
  if (bucket === 'overdue' && agingFilter !== 'all') {
    const band = AGING_BANDS.find((item) => item.key === agingFilter)
    return `Nothing overdue in the ${band?.label ?? 'selected'} band for ${name}${where}.`
  }
  const phrases = {
    overdue: `Nothing overdue for ${name}${where}.`,
    due_next_week: `Nothing due in the next 7 days for ${name}${where}.`,
    done: `Nothing completed recently for ${name}${where}.`,
    no_due_date: `No open tasks without a due date for ${name}${where}.`,
  }
  return phrases[bucket] ?? `No tasks for ${name}${where}.`
}

export default function TasksPage() {
  // Shared with the Report page (TasksDataContext), so switching views doesn't refetch.
  const { report, error, loading, window_, setWindow, refresh } = useTasksData()
  const [scope, setScope] = useState('all')
  const [bucket, setBucket] = useState('overdue')
  const [sort, setSort] = useState('due_asc')
  const [query, setQuery] = useState('')
  const [agingFilter, setAgingFilter] = useState('all')
  const [source, setSource] = useState('all')
  const [plannerDismissed, setPlannerDismissed] = useState(false)

  const buckets = report?.buckets ?? { done: [], overdue: [], due_next_week: [] }
  const excluded = report?.excluded ?? {}
  const sources = report?.sources ?? {}

  const allTasks = useMemo(
    () => ({
      overdue: buckets.overdue ?? [],
      due_next_week: buckets.due_next_week ?? [],
      done: buckets.done ?? [],
      no_due_date: report?.no_due_date ?? [],
    }),
    [buckets, report],
  )

  // Person first, then source: the per-source counts on the cards and filter
  // chips describe the chosen person's tasks before the source cut.
  const personScoped = useMemo(() => filterBuckets(allTasks, (task) => matchesScope(task, scope)), [allTasks, scope])
  const scoped = useMemo(
    () => filterBuckets(personScoped, (task) => matchesSource(task, source)),
    [personScoped, source],
  )

  // Unfiltered roster for names only — a chosen person keeps their name even
  // when the source filter leaves them nothing to show.
  const roster = useMemo(() => buildPeopleBoard(allTasks), [allTasks])
  const peopleBoard = useMemo(
    () => sortPeopleBoard(buildPeopleBoard(filterBuckets(allTasks, (task) => matchesSource(task, source))), bucket),
    [allTasks, source, bucket],
  )

  const listed = useMemo(() => {
    return (scoped[bucket] ?? [])
      .filter((task) => matchesTaskQuery(task, query))
      .filter((task) => bucket !== 'overdue' || agingFilter === 'all' || overdueAgingKey(task) === agingFilter)
      .sort((a, b) => compareTasks(a, b, sort))
  }, [scoped, bucket, query, sort, agingFilter])

  const agingCounts = useMemo(() => countAging(scoped.overdue ?? []), [scoped])

  const tabs = useMemo(() => {
    const anyNoDue = (report?.no_due_date ?? []).length > 0
    return BUCKET_TABS.filter((tab) => !tab.optional || anyNoDue || bucket === 'no_due_date')
  }, [report, bucket])

  const plannerOff = sources.planner && sources.planner.ok === false
  // Source splits and the filter only mean something with both systems in.
  const plannerConnected = sources.planner?.ok === true
  const hubspotFailed = sources.hubspot && sources.hubspot.ok === false
  const olderOverdue =
    source === 'all'
      ? (excluded.overdue_beyond_window ?? 0)
      : (excluded.overdue_beyond_window_by_source?.[source] ?? 0)
  const who = scopeName(scope, roster)
  const overall = scope === 'all'
  const bucketSplit = countBySource(personScoped[bucket] ?? [])

  function selectScope(next) {
    setScope(next)
    setQuery('')
    setAgingFilter('all')
  }

  function selectBucket(next) {
    setBucket(next)
    setAgingFilter('all')
  }

  const olderOverdueNote =
    bucket === 'overdue' && window_ === 'actionable' && olderOverdue > 0 ? (
      <p className="text-xs text-ink-subtle">
        ~{olderOverdue} more are overdue by over {excluded.overdue_lookback_days ?? 90} days and aren&apos;t shown.{' '}
        <button
          type="button"
          onClick={() => setWindow('all')}
          className="font-medium text-sky-700 underline-offset-2 hover:underline dark:text-sky-300"
        >
          Show everything
        </button>
      </p>
    ) : null

  const activeMeta = BUCKET_META[bucket] ?? BUCKET_META.overdue
  const scopedCount = scoped[bucket]?.length ?? 0
  const blurb = query.trim()
    ? `${listed.length} of ${scopedCount} match “${query.trim()}”`
    : bucket === 'done'
      ? `Completed in the last ${excluded.completed_lookback_days ?? 30} days`
      : activeMeta.blurb

  const hasPersonFilters = query.trim() !== '' || agingFilter !== 'all' || sort !== 'due_asc'

  return (
    <div className="min-h-screen px-6 pb-10">
      <AppHeader title="Tasks" onRefresh={refresh} loading={loading} />

      <div className="mx-auto max-w-6xl">
        {error && (
          <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {hubspotFailed && (
          <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-700 dark:text-rose-300">
            HubSpot tasks failed to load: {sources.hubspot.reason}
          </div>
        )}

        {plannerOff && !plannerDismissed && (
          <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
            <p className="flex min-w-0 items-center gap-2">
              <AlertTriangleIcon />
              <span className="truncate">
                {sources.planner.reason === 'disabled'
                  ? "HubSpot only — Planner isn't connected on this server."
                  : `Planner tasks failed to load: ${sources.planner.reason}`}
              </span>
            </p>
            <button
              type="button"
              onClick={() => setPlannerDismissed(true)}
              className="shrink-0 rounded-md px-2 py-0.5 font-medium text-amber-800 transition hover:bg-amber-500/15 dark:text-amber-200"
            >
              Dismiss
            </button>
          </div>
        )}

        {loading && !report ? (
          <>
            <TasksSubNav />
            <TasksSkeleton />
          </>
        ) : (
          <>
            {/* Unified compact control bar */}
            <section
              aria-label="Tasks controls"
              className="mb-4 rounded-xl border border-surface-border bg-surface-raised shadow-panel"
            >
              {/* Row 1: Sub-view tabs, Who / Person picker, Source filter & Range toggle */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <TasksSubNav embedded />
                  <TaskScopePicker
                    scope={scope}
                    scopeLabel={overall ? null : who}
                    people={peopleBoard}
                    bucket={bucket}
                    onChange={selectScope}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {plannerConnected && (
                    <TaskSourceFilter
                      value={source}
                      onChange={setSource}
                      counts={{ all: personScoped[bucket]?.length ?? 0, ...bucketSplit }}
                    />
                  )}

                  <div role="group" aria-label="Task range" className={segmentedTrackClass}>
                    <button
                      type="button"
                      aria-pressed={window_ === 'actionable'}
                      onClick={() => setWindow('actionable')}
                      className={segmentedButtonClass(window_ === 'actionable')}
                    >
                      Actionable ({excluded.overdue_lookback_days ?? 90}d)
                    </button>
                    <button
                      type="button"
                      aria-pressed={window_ === 'all'}
                      onClick={() => setWindow('all')}
                      className={segmentedButtonClass(window_ === 'all')}
                    >
                      Everything
                    </button>
                  </div>
                </div>
              </div>

              {/* Row 2 (Person view): Aging chips, search tasks, sort & back to team */}
              {!overall && (
                <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-b-xl border-t border-surface-border/60 bg-surface/60 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {bucket === 'overdue' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setAgingFilter('all')}
                          aria-pressed={agingFilter === 'all'}
                          className={filterChipClass(agingFilter === 'all')}
                        >
                          <span>All overdue</span>
                          <span className="rounded-full bg-ink/[0.05] px-1.5 py-px text-[11px] font-semibold tabular-nums">
                            {agingCounts.overdue_90 + agingCounts.overdue_31_90 + agingCounts.overdue_1_30}
                          </span>
                        </button>
                        {AGING_BANDS.map((band) => (
                          <button
                            key={band.key}
                            type="button"
                            onClick={() => setAgingFilter(band.key)}
                            aria-pressed={agingFilter === band.key}
                            className={filterChipClass(agingFilter === band.key)}
                          >
                            <span>{band.label}</span>
                            <span className="rounded-full bg-ink/[0.05] px-1.5 py-px text-[11px] font-semibold tabular-nums">
                              {agingCounts[band.key]}
                            </span>
                          </button>
                        ))}
                      </>
                    ) : (
                      <p className="text-xs text-ink-muted">
                        Showing <span className="font-semibold text-ink">{who}</span>
                        {source !== 'all' && ` · ${SOURCE_LABELS[source]} only`} · assigned to, not created by
                      </p>
                    )}
                  </div>

                  <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                    <div className="relative w-full sm:w-52 lg:w-60">
                      <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-ink-subtle">
                        <SearchIcon />
                      </span>
                      <input
                        type="text"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="Search task name or description…"
                        aria-label="Search tasks"
                        className="h-8 w-full rounded-lg border border-surface-border bg-surface-raised pl-8 pr-7 text-xs text-ink placeholder:text-ink-subtle transition-colors focus:border-[#007dc5] focus:outline-none dark:focus:border-sky-400"
                      />
                      {query && (
                        <button
                          type="button"
                          onClick={() => setQuery('')}
                          aria-label="Clear task search"
                          className="absolute inset-y-0 right-1.5 my-auto inline-flex h-5 w-5 items-center justify-center rounded-md text-ink-subtle transition hover:bg-ink/[0.05] hover:text-ink"
                        >
                          <CloseIcon />
                        </button>
                      )}
                    </div>

                    <div className="relative">
                      <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-ink-subtle">
                        <SortIcon />
                      </span>
                      <select
                        value={sort}
                        onChange={(event) => setSort(event.target.value)}
                        aria-label="Sort tasks"
                        className={selectControlClass(sort !== 'due_asc', true)}
                      >
                        {TASK_SORT_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {hasPersonFilters && (
                      <button
                        type="button"
                        onClick={() => {
                          setQuery('')
                          setAgingFilter('all')
                          setSort('due_asc')
                        }}
                        className="inline-flex h-8 items-center rounded-lg px-2 text-xs font-medium text-[#007dc5] transition hover:bg-[#007dc5]/10 dark:text-sky-300 dark:hover:bg-sky-400/10"
                      >
                        Reset
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => selectScope('all')}
                      className="inline-flex h-8 items-center rounded-lg border border-surface-border bg-surface-raised px-2.5 text-xs font-medium text-ink-muted transition hover:bg-ink/[0.04] hover:text-ink"
                    >
                      Back to team
                    </button>
                  </div>
                </div>
              )}
            </section>

            <div className={`mb-4 grid grid-cols-1 gap-3 ${tabs.length > 3 ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>
              {tabs.map((tab) => {
                const count = scoped[tab.key]?.length ?? 0
                const split = countBySource(personScoped[tab.key] ?? [])
                const active = tab.key === bucket
                return (
                  <button
                    key={tab.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => selectBucket(tab.key)}
                    className={`rounded-xl border px-4 py-3 text-left shadow-panel transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                      active
                        ? 'border-[#007dc5] bg-[#007dc5]/[0.06] ring-1 ring-[#007dc5]/40 dark:border-sky-400 dark:bg-sky-400/10 dark:ring-sky-400/40'
                        : 'border-surface-border bg-surface-raised hover:border-slate-400 hover:bg-ink/[0.03] dark:hover:border-slate-600'
                    }`}
                  >
                    <p className="text-xs font-medium text-ink-muted">{tab.title}</p>
                    <p className={`mt-1 text-2xl font-semibold tabular-nums tracking-tight ${toneValueClass(tab.tone)}`}>
                      {count}
                    </p>
                    {plannerConnected &&
                      (source === 'all' ? (
                        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-subtle">
                          {SOURCE_KEYS.map((key) => (
                            <span key={key} className="inline-flex items-center gap-1.5">
                              <SourceDot source={key} />
                              <span className="font-medium tabular-nums text-ink-muted">{split[key]}</span>
                              {SOURCE_LABELS[key]}
                            </span>
                          ))}
                        </p>
                      ) : (
                        <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-ink-subtle">
                          <SourceDot source={source} />
                          {SOURCE_LABELS[source]} only
                        </p>
                      ))}
                  </button>
                )
              })}
            </div>

            {overall ? (
              <>
                <TaskPeopleBoard rows={peopleBoard} bucket={bucket} onSelect={selectScope} />
                {olderOverdueNote ? <div className="mt-3 px-1">{olderOverdueNote}</div> : null}
              </>
            ) : (
              <TaskBucketSection
                title={`${who} · ${activeMeta.title}${source === 'all' ? '' : ` · ${SOURCE_LABELS[source]}`}`}
                blurb={blurb}
                tasks={listed}
                tone={BUCKET_TABS.find((tab) => tab.key === bucket)?.tone ?? 'default'}
                empty={emptyCopy(bucket, who, agingFilter, source)}
                showAssignee={false}
                footer={
                  olderOverdueNote ? (
                    <div className="mt-3 border-t border-surface-border pt-3">{olderOverdueNote}</div>
                  ) : null
                }
              />
            )}
          </>
        )}
      </div>
    </div>
  )
}

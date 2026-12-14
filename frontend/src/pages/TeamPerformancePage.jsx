import { useMemo, useState } from 'react'
import AppHeader from '../components/AppHeader.jsx'
import RepWonDealsModal from '../components/RepWonDealsModal.jsx'
import StatCard from '../components/StatCard.jsx'
import TeamRepList from '../components/TeamRepList.jsx'
import {
  CloseIcon,
  SearchIcon,
  segmentedButtonClass,
  segmentedTrackClass,
} from '../components/ToolbarIcons.jsx'
import { useDashboardData } from '../context/DashboardDataContext.jsx'
import { isRevenueStage } from '../lib/deals.js'
import { sumAmountsByCurrency } from '../lib/format.js'

function compactUsd(value) {
  if (value == null) return null
  const amount = Number(value)
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(2)}M`
  if (amount >= 10_000) return `$${Math.round(amount / 1000)}K`
  if (amount >= 1_000) return `$${(amount / 1000).toFixed(1)}K`
  return `$${Math.round(amount).toLocaleString()}`
}

function compareRows(a, b, sort) {
  switch (sort) {
    case 'won_revenue_desc':
      return b.wonRevenueUsd - a.wonRevenueUsd
    case 'open_pipeline_desc':
      return b.openPipelineUsd - a.openPipelineUsd
    case 'win_rate_desc':
      return (b.winRate ?? -1) - (a.winRate ?? -1)
    case 'name_asc':
      return a.name.localeCompare(b.name)
    default:
      return 0
  }
}

const TEAM_SORT_OPTIONS = [
  { key: 'won_revenue_desc', label: 'Won revenue' },
  { key: 'open_pipeline_desc', label: 'Open pipeline' },
  { key: 'win_rate_desc', label: 'Win rate' },
  { key: 'name_asc', label: 'Name A–Z' },
]

export default function TeamPerformancePage() {
  const { summary, error, loading, refresh } = useDashboardData()
  const deals = summary?.deals ?? []
  const [sort, setSort] = useState('won_revenue_desc')
  const [query, setQuery] = useState('')
  const [selectedRep, setSelectedRep] = useState(null)

  const unassignedCount = deals.filter((deal) => !deal.owner).length

  const rows = useMemo(() => {
    const byOwner = new Map()

    for (const deal of deals) {
      const key = deal.owner?.id ?? 'unassigned'
      if (!byOwner.has(key)) {
        byOwner.set(key, {
          id: key,
          name: deal.owner?.name ?? deal.owner?.email ?? (deal.owner ? `Owner ${deal.owner.id}` : 'Unassigned'),
          won: [],
          lost: [],
          open: [],
          revenue: [],
        })
      }
      const bucket = byOwner.get(key)
      if (deal.is_won) bucket.won.push(deal)
      else if (deal.is_closed) bucket.lost.push(deal)
      else bucket.open.push(deal)
      if (isRevenueStage(deal)) bucket.revenue.push(deal)
    }

    return [...byOwner.values()].map((bucket) => {
      const revenueByCurrency = sumAmountsByCurrency(
        bucket.revenue,
        (deal) => deal.amount,
        (deal) => deal.currency,
        'USD',
      )
      const openByCurrency = sumAmountsByCurrency(bucket.open, (deal) => deal.amount, (deal) => deal.currency, 'USD')

      const revenueUsd = bucket.revenue.filter((deal) => deal.currency === 'USD' && deal.amount != null)
      const avgDealSize =
        revenueUsd.length > 0 ? revenueUsd.reduce((sum, deal) => sum + deal.amount, 0) / revenueUsd.length : null

      const closed = bucket.won.length + bucket.lost.length

      return {
        id: bucket.id,
        name: bucket.name,
        wonCount: bucket.won.length,
        lostCount: bucket.lost.length,
        openCount: bucket.open.length,
        closedCount: closed,
        wonDealCount: bucket.revenue.length,
        winRate: closed > 0 ? Math.round((bucket.won.length / closed) * 100) : null,
        avgDealSizeLabel: avgDealSize != null ? `${compactUsd(avgDealSize)} USD` : null,
        revenueByCurrency,
        openByCurrency,
        wonRevenueUsd: revenueByCurrency.USD ?? 0,
        openPipelineUsd: openByCurrency.USD ?? 0,
        revenueDeals: bucket.revenue,
      }
    })
  }, [deals])

  const sortedRows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const filtered = needle ? rows.filter((row) => row.name.toLowerCase().includes(needle)) : rows
    const ranked = filtered.slice().sort((a, b) => compareRows(a, b, sort))
    if (sort === 'name_asc') return ranked
    const assigned = ranked.filter((row) => row.id !== 'unassigned')
    const unassigned = ranked.filter((row) => row.id === 'unassigned')
    return [...assigned, ...unassigned]
  }, [rows, sort, query])

  const repCount = rows.filter((row) => row.id !== 'unassigned').length
  const maxWonUsd = Math.max(1, ...rows.map((row) => row.wonRevenueUsd))
  const hasActiveFilters = query.trim() !== '' || sort !== 'won_revenue_desc'

  return (
    <div className="min-h-screen px-6 pb-10">
      <AppHeader title="Team Performance" onRefresh={refresh} loading={loading} />

      <div className="mx-auto max-w-6xl">
        {error && (
          <div className="mb-5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="mb-4 flex flex-wrap gap-3">
          <StatCard compact label="Reps with Deals" value={repCount} />
          <StatCard
            compact
            label="Unassigned Deals"
            value={unassignedCount}
            tone={unassignedCount > 0 ? 'warn' : 'default'}
          />
        </div>

        {/* Compact controls bar */}
        <section
          aria-label="Team performance controls"
          className="mb-4 overflow-hidden rounded-xl border border-surface-border bg-surface-raised shadow-panel"
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Sort reps by" className={segmentedTrackClass}>
                {TEAM_SORT_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    aria-pressed={sort === opt.key}
                    onClick={() => setSort(opt.key)}
                    className={segmentedButtonClass(sort === opt.key)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-56">
                <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-ink-subtle">
                  <SearchIcon />
                </span>
                <input
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Find a rep…"
                  aria-label="Search reps"
                  className="h-8 w-full rounded-lg border border-surface-border bg-surface/60 pl-8 pr-7 text-xs text-ink placeholder:text-ink-subtle transition-colors focus:border-[#007dc5] focus:bg-surface-raised focus:outline-none dark:focus:border-sky-400"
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

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('')
                    setSort('won_revenue_desc')
                  }}
                  className="inline-flex h-8 items-center rounded-lg px-2 text-xs font-medium text-[#007dc5] transition hover:bg-[#007dc5]/10 dark:text-sky-300 dark:hover:bg-sky-400/10"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-border/60 bg-surface/60 px-3 py-1.5 text-xs text-ink-subtle">
            <span>
              Won counts confirmed-sale stages only (Ready to ship → Completed). Click a rep to inspect deals.
            </span>
            <span className="tabular-nums">
              Showing <span className="font-semibold text-ink">{sortedRows.length}</span> of {rows.length}
            </span>
          </div>
        </section>

        <TeamRepList
          rows={sortedRows}
          sort={sort}
          onSort={setSort}
          onSelect={setSelectedRep}
          maxWonUsd={maxWonUsd}
        />
      </div>

      {selectedRep && <RepWonDealsModal rep={selectedRep} onClose={() => setSelectedRep(null)} />}
    </div>
  )
}

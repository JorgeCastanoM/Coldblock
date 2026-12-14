import { useMemo, useState } from 'react'
import { parseFishbowlDate } from '../lib/format.js'
import { personLabel } from '../lib/qualifiedOpportunities.js'
import {
  CloseIcon,
  RefreshIcon,
  SearchIcon,
  UserIcon,
  segmentedButtonClass,
  segmentedTrackClass,
  selectControlClass,
} from './ToolbarIcons.jsx'

function formatShortDate(value) {
  const dt = parseFishbowlDate(value)
  if (!dt) return '—'
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function daysAgo(value) {
  const dt = parseFishbowlDate(value)
  if (!dt) return null
  return Math.max(0, Math.floor((Date.now() - dt.getTime()) / (24 * 60 * 60 * 1000)))
}

export default function EngagedContactsTable({ data, loading, error, onRefresh }) {
  const [bucket, setBucket] = useState('all') // 'all' | 'engaged_target' | 'conference'
  const [ownerFilter, setOwnerFilter] = useState('all')
  const [conferenceFilter, setConferenceFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [query, setQuery] = useState('')

  const contacts = data?.contacts ?? []
  const counts = data?.counts ?? { total: 0, engaged_targets: 0, conference_leads: 0 }
  const year = data?.year ?? new Date().getFullYear()

  const owners = useMemo(
    () =>
      [...new Set(contacts.map((c) => (c.owner ? personLabel(c.owner) : 'Unassigned')))].sort((a, b) =>
        a === 'Unassigned' ? -1 : b === 'Unassigned' ? 1 : a.localeCompare(b),
      ),
    [contacts],
  )

  const conferences = useMemo(
    () => [...new Set(contacts.map((c) => c.conference).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [contacts],
  )

  const leadStatuses = useMemo(
    () => [...new Set(contacts.map((c) => c.lead_status).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [contacts],
  )

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return contacts.filter((c) => {
      if (bucket === 'engaged_target' && !c.is_engaged_target) return false
      if (bucket === 'conference' && !c.is_conference_lead) return false
      const ownerName = c.owner ? personLabel(c.owner) : 'Unassigned'
      if (ownerFilter !== 'all' && ownerName !== ownerFilter) return false
      if (conferenceFilter !== 'all' && c.conference !== conferenceFilter) return false
      if (statusFilter !== 'all' && c.lead_status !== statusFilter) return false
      if (needle) {
        const hay = [
          c.name,
          c.email,
          c.company,
          c.job_title,
          c.country,
          c.conference,
          c.source,
          c.lead_status,
          ownerName,
          ...(c.subsectors ?? []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }, [contacts, bucket, ownerFilter, conferenceFilter, statusFilter, query])

  if (error) {
    return (
      <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
        {error}
      </div>
    )
  }

  if (loading && !data) {
    return (
      <div className="animate-pulse space-y-3">
        <div className="h-16 rounded-xl border border-surface-border bg-surface-raised" />
        <div className="h-64 rounded-xl border border-surface-border bg-surface-raised" />
      </div>
    )
  }

  const hasActiveFilters =
    bucket !== 'all' || ownerFilter !== 'all' || conferenceFilter !== 'all' || statusFilter !== 'all' || query.trim() !== ''

  const resetFilters = () => {
    setBucket('all')
    setOwnerFilter('all')
    setConferenceFilter('all')
    setStatusFilter('all')
    setQuery('')
  }

  return (
    <div className="space-y-3">
      <section
        aria-label="Engaged contacts filters"
        className="overflow-hidden rounded-xl border border-surface-border bg-surface-raised shadow-panel"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2">
          <div role="group" aria-label="Contact bucket" className={segmentedTrackClass}>
            {[
              { key: 'all', label: 'All without deal', count: counts.total },
              { key: 'engaged_target', label: 'Engaged Targets / SQL', count: counts.engaged_targets },
              { key: 'conference', label: `${year} Conferences`, count: counts.conference_leads },
            ].map((opt) => (
              <button
                key={opt.key}
                type="button"
                aria-pressed={bucket === opt.key}
                onClick={() => setBucket(opt.key)}
                className={segmentedButtonClass(bucket === opt.key)}
              >
                <span>{opt.label}</span>
                <span className="rounded-full bg-ink/[0.05] px-1.5 py-px text-[11px] font-semibold tabular-nums text-current">
                  {opt.count}
                </span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2.5">
            <span className="text-xs tabular-nums text-ink-subtle">
              Showing <span className="font-semibold text-ink">{filtered.length}</span> of {contacts.length}
            </span>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-surface-border bg-surface/60 px-2.5 text-xs font-medium text-ink-muted transition hover:bg-ink/[0.04] hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshIcon spinning={loading} />
              <span>{loading ? 'Refreshing…' : 'Refresh contacts'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-surface-border/60 bg-surface/60 px-3 py-2">
          <div className="relative w-full sm:w-64 lg:w-72">
            <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-ink-subtle">
              <SearchIcon />
            </span>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, company, email, conference…"
              aria-label="Search engaged contacts"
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
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value)}
              aria-label="Contact owner"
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

          {conferences.length > 0 && (
            <select
              value={conferenceFilter}
              onChange={(e) => setConferenceFilter(e.target.value)}
              aria-label="Conference"
              className={selectControlClass(conferenceFilter !== 'all')}
            >
              <option value="all">All conferences</option>
              {conferences.map((conf) => (
                <option key={conf} value={conf}>
                  {conf}
                </option>
              ))}
            </select>
          )}

          {leadStatuses.length > 0 && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Lead status"
              className={selectControlClass(statusFilter !== 'all')}
            >
              <option value="all">All lead statuses</option>
              {leadStatuses.map((st) => (
                <option key={st} value={st}>
                  {st}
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
        </div>
      </section>

      <div className="overflow-x-auto rounded-xl border border-surface-border bg-surface-raised shadow-panel">
        <table className="w-full min-w-[960px] border-collapse text-left text-xs">
          <thead className="border-b border-surface-border bg-surface/80 text-[11px] font-semibold uppercase tracking-wide text-ink-subtle">
            <tr>
              <th className="px-4 py-2.5">Contact</th>
              <th className="px-3 py-2.5">Company</th>
              <th className="px-3 py-2.5">Type / Source</th>
              <th className="px-3 py-2.5">Owner</th>
              <th className="px-3 py-2.5">Lead status</th>
              <th className="px-3 py-2.5">ICP · Country</th>
              <th className="px-3 py-2.5">Sector / Digestion</th>
              <th className="px-3 py-2.5 text-right">Created</th>
              <th className="px-4 py-2.5 text-right">Last contact</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-border/70">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-10 text-center text-sm text-ink-subtle">
                  No contacts without deals match these filters.
                </td>
              </tr>
            ) : (
              filtered.map((c) => {
                const contactDays = daysAgo(c.last_contacted_date)
                return (
                  <tr key={c.contact_id} className="transition-colors hover:bg-ink/[0.025]">
                    <td className="px-4 py-2.5 align-top">
                      <p className="font-medium text-ink">{c.name || 'Unnamed contact'}</p>
                      {c.job_title && <p className="text-[11px] text-ink-subtle">{c.job_title}</p>}
                      {c.email && (
                        <a
                          href={`mailto:${c.email}`}
                          className="block truncate text-[11px] text-sky-700 hover:underline dark:text-sky-300"
                        >
                          {c.email}
                        </a>
                      )}
                      {c.phone && <p className="text-[11px] text-ink-muted">{c.phone}</p>}
                    </td>
                    <td className="px-3 py-2.5 align-top font-medium text-ink">{c.company || '—'}</td>
                    <td className="px-3 py-2.5 align-top">
                      <div className="flex flex-wrap gap-1">
                        {c.is_engaged_target && (
                          <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-sky-700 dark:text-sky-300">
                            Engaged Target
                          </span>
                        )}
                        {c.is_conference_lead && (
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                            Conference
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-ink-subtle">
                        {c.conference || c.source || '—'}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      {c.owner ? (
                        <span className="text-ink">{personLabel(c.owner)}</span>
                      ) : (
                        <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-rose-700 dark:text-rose-300">
                          Unassigned
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      {c.lead_status ? (
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            c.lead_status.toLowerCase().includes('connected')
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : c.lead_status.toLowerCase().includes('new')
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-ink/[0.05] text-ink-muted'
                          }`}
                        >
                          {c.lead_status}
                        </span>
                      ) : (
                        <span className="text-ink-subtle">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <p className="text-ink">{c.country || '—'}</p>
                      {c.icp_tier && <p className="text-[11px] text-ink-subtle">{c.icp_tier}</p>}
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <p className="text-ink">{(c.subsectors ?? []).join(', ') || '—'}</p>
                      {c.digestion_systems?.length > 0 && (
                        <p className="text-[11px] text-ink-subtle">{c.digestion_systems.join(', ')}</p>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right align-top tabular-nums text-ink-muted">
                      {formatShortDate(c.create_date)}
                    </td>
                    <td className="px-4 py-2.5 text-right align-top tabular-nums">
                      {contactDays == null ? (
                        <span className="font-medium text-rose-700 dark:text-rose-300">Never contacted</span>
                      ) : (
                        <span className={contactDays >= 30 ? 'text-amber-700 dark:text-amber-300' : 'text-ink-muted'}>
                          {contactDays}d ago
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

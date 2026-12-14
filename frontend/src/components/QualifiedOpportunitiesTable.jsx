import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { daysInCurrentStage, daysSinceLastActivity } from '../lib/deals.js'
import { parseFishbowlDate, sumAmountsByCurrency } from '../lib/format.js'
import {
  PRE_PIPELINE_STAGES,
  PRE_PIPELINE_STAGE_BY_KEY,
  PRE_PIPELINE_STAGE_ORDER,
  PRE_PIPELINE_TONES,
  contactSilenceSeverity,
  daysSinceLastContactOnly,
  dealSourceInfo,
  effectiveCountry,
  effectiveDigestionMethods,
  effectiveIcpTier,
  effectiveSectors,
  isNeverContacted,
  isUnassignedDeal,
  isWebsiteFormDeal,
  meetingSummaryOf,
  personLabel,
  prePipelineAgingSeverity,
  primaryContactOf,
  unitsForDeal,
} from '../lib/qualifiedOpportunities.js'

const COLUMNS = [
  {
    key: 'account',
    label: 'Account / Deal',
    width: 245,
    sortValue: ({ deal }) => deal.name?.toLowerCase() || null,
  },
  {
    key: 'contact',
    label: 'Contact',
    width: 185,
    sortValue: ({ deal }) => primaryContactOf(deal)?.name?.toLowerCase() || null,
  },
  {
    key: 'source',
    label: 'Lead source',
    width: 155,
    sortValue: ({ deal }) => dealSourceInfo(deal).primary.toLowerCase(),
  },
  {
    key: 'owner',
    label: 'Owner',
    width: 150,
    sortValue: ({ deal }) => (isUnassignedDeal(deal) ? '0_unassigned' : personLabel(deal.owner).toLowerCase()),
  },
  {
    key: 'stage',
    label: 'Stage',
    width: 205,
    sortValue: ({ stageKey }) => PRE_PIPELINE_STAGE_ORDER.get(stageKey) ?? null,
  },
  {
    key: 'icp',
    label: 'ICP Tier',
    width: 95,
    sortValue: ({ deal }) => effectiveIcpTier(deal)?.toLowerCase() || null,
  },
  {
    key: 'sector',
    label: 'Sector / App',
    width: 155,
    sortValue: ({ deal }) => effectiveSectors(deal).join(', ').toLowerCase() || null,
  },
  {
    key: 'country',
    label: 'Country',
    width: 120,
    sortValue: ({ deal }) => effectiveCountry(deal)?.toLowerCase() || null,
  },
  {
    key: 'tech_fit',
    label: 'Tech fit',
    width: 145,
    sortValue: ({ deal }) => deal.samples_per_day ?? (effectiveDigestionMethods(deal).length ? 0 : null),
  },
  {
    key: 'unit_value',
    label: 'Unit & Est. $',
    align: 'right',
    width: 155,
    sortValue: ({ deal }) => deal.amount ?? null,
  },
  {
    key: 'days_in_stage',
    label: 'Days in stage',
    align: 'right',
    width: 110,
    sortValue: ({ deal }) => daysInCurrentStage(deal),
  },
  {
    key: 'last_contact',
    label: 'Last contact',
    align: 'right',
    width: 145,
    sortValue: ({ deal }) => (isNeverContacted(deal) ? 99999 : daysSinceLastContactOnly(deal)),
  },
  {
    key: 'next_step',
    label: 'Next step & tasks',
    width: 210,
    sortValue: ({ deal }) => deal.overdue_tasks_count ?? 0,
  },
  {
    key: 'notes',
    label: 'Notes',
    width: 250,
  },
]

const SHEET_WIDTH = 44 + COLUMNS.reduce((total, col) => total + col.width, 0)
const ZOOM_KEY = 'coldblock-qualified-opp-zoom'
const MEETING_VIEW_KEY = 'coldblock-qualified-opp-meeting-view'

function initialZoom() {
  try {
    const value = Number(localStorage.getItem(ZOOM_KEY))
    return value >= 50 && value <= 150 ? value : 100
  } catch {
    return 100
  }
}

export function sortQualifiedRows(rows, sort) {
  const column = COLUMNS.find((col) => col.key === sort.key)
  if (!column?.sortValue) return rows
  const dir = sort.dir === 'asc' ? 1 : -1
  return rows.slice().sort((a, b) => {
    const av = column.sortValue(a)
    const bv = column.sortValue(b)
    if (av == null && bv == null) return 0
    if (av == null) return 1
    if (bv == null) return -1
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir
    return String(av).localeCompare(String(bv)) * dir
  })
}

export function compactTotal(byCurrency) {
  const entries = Object.entries(byCurrency).filter(([, amount]) => amount != null)
  if (entries.length === 0) return '$0 USD'
  const ordered = [
    ...entries.filter(([c]) => c === 'USD'),
    ...entries.filter(([c]) => c === 'CAD'),
    ...entries.filter(([c]) => c !== 'USD' && c !== 'CAD').sort(([a], [b]) => a.localeCompare(b)),
  ]
  return ordered
    .map(([currency, amount]) => {
      if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(2)}M ${currency}`
      if (amount >= 10_000) return `$${Math.round(amount / 1000)}K ${currency}`
      if (amount >= 1_000) return `$${(amount / 1000).toFixed(1)}K ${currency}`
      return `$${Math.round(amount).toLocaleString()} ${currency}`
    })
    .join(' + ')
}

function formatAmount(amount, currency) {
  if (amount == null) return null
  return `$${Math.round(Number(amount)).toLocaleString()} ${currency || 'USD'}`
}

function formatShortDate(date) {
  if (!date) return null
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function NoteInput({ dealId, savedText, onSave }) {
  const [draft, setDraft] = useState(savedText)
  const [status, setStatus] = useState(null)
  const ref = useRef(null)

  useEffect(() => {
    setDraft(savedText)
  }, [savedText])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [draft])

  function commit() {
    if (draft === savedText) return
    const ok = onSave(dealId, draft)
    setStatus(ok ? 'saved' : 'failed')
    setTimeout(() => setStatus(null), 1800)
  }

  return (
    <div className="relative">
      <textarea
        ref={ref}
        rows={1}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setDraft(savedText)
            e.currentTarget.blur()
          }
        }}
        placeholder="Add follow-up note…"
        className="w-full resize-none rounded border border-transparent bg-transparent px-1.5 py-1 text-xs leading-snug text-ink placeholder:text-ink-subtle/70 hover:border-surface-border focus:border-sky-500 focus:bg-surface focus:outline-none"
      />
      {status === 'saved' && (
        <span className="pointer-events-none absolute right-1 top-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
          Saved
        </span>
      )}
    </div>
  )
}

function columnLetter(index) {
  return String.fromCharCode(65 + index)
}

export default function QualifiedOpportunitiesTable({ groups, notes, onSaveNote, sort, onSort }) {
  const [zoom, setZoom] = useState(initialZoom)
  const [meetingView, setMeetingView] = useState(() => {
    try {
      return localStorage.getItem(MEETING_VIEW_KEY) === 'true'
    } catch {
      return false
    }
  })

  function changeZoom(next) {
    const clamped = Math.max(50, Math.min(150, next))
    setZoom(clamped)
    try {
      localStorage.setItem(ZOOM_KEY, String(clamped))
    } catch {
      // ignore storage errors
    }
  }

  function toggleMeetingView() {
    setMeetingView((prev) => {
      const next = !prev
      try {
        localStorage.setItem(MEETING_VIEW_KEY, String(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }

  function handleHeaderSort(key) {
    if (!COLUMNS.find((col) => col.key === key)?.sortValue) return
    onSort((prev) => ({
      key,
      dir: prev.key === key && prev.dir === 'asc' ? 'desc' : 'asc',
    }))
  }

  const totalRows = groups.reduce((sum, g) => sum + g.rows.length, 0)
  const stageCounts = new Map()
  for (const g of groups) {
    for (const r of g.rows) {
      stageCounts.set(r.stageKey, (stageCounts.get(r.stageKey) ?? 0) + 1)
    }
  }

  let rowNum = 0

  return (
    <div className={meetingView ? 'meeting-sheet' : ''}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-surface-border bg-surface-raised px-3 py-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleMeetingView}
            aria-pressed={meetingView}
            className={`rounded-md border px-2.5 py-1 font-medium transition ${
              meetingView
                ? 'border-sky-600 bg-sky-600 text-white'
                : 'border-surface-border bg-surface text-ink-muted hover:text-ink'
            }`}
          >
            {meetingView ? 'Meeting view: ON' : 'Meeting view'}
          </button>
          <span className="text-ink-subtle">
            {totalRows} {totalRows === 1 ? 'opportunity' : 'opportunities'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-ink-muted">
          <span className="text-[11px] uppercase tracking-wide text-ink-subtle">Zoom</span>
          <button
            type="button"
            onClick={() => changeZoom(zoom - 10)}
            className="rounded border border-surface-border bg-surface px-1.5 py-0.5 text-xs hover:text-ink"
          >
            −
          </button>
          <span className="w-10 text-center tabular-nums">{zoom}%</span>
          <button
            type="button"
            onClick={() => changeZoom(zoom + 10)}
            className="rounded border border-surface-border bg-surface px-1.5 py-0.5 text-xs hover:text-ink"
          >
            +
          </button>
          {zoom !== 100 && (
            <button
              type="button"
              onClick={() => changeZoom(100)}
              className="ml-1 text-[11px] text-sky-700 hover:underline dark:text-sky-300"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {meetingView && (
        <div className="meeting-legend mb-2 flex flex-wrap items-center rounded-lg border border-surface-border">
          <span className="meeting-legend-title">STAGES</span>
          {PRE_PIPELINE_STAGES.filter((s) => stageCounts.get(s.key)).map((stage) => (
            <span key={stage.key} data-stage={stage.key} className="meeting-legend-item">
              <span className="meeting-swatch" />
              {stage.label}
              <span className="meeting-legend-count">{stageCounts.get(stage.key)}</span>
            </span>
          ))}
        </div>
      )}

      {totalRows === 0 ? (
        <div className="rounded-xl border border-dashed border-surface-border bg-surface-raised px-6 py-12 text-center text-sm text-ink-subtle">
          No pre-pipeline opportunities match your current filters.
        </div>
      ) : (
        <div className="overflow-auto rounded-xl border border-surface-border bg-surface-raised shadow-panel" style={{ maxHeight: '72vh' }}>
          <div style={{ zoom: `${zoom}%`, width: SHEET_WIDTH }}>
            <table className="pipeline-sheet w-full border-collapse text-left text-xs">
              <colgroup>
                <col style={{ width: 44 }} />
                {COLUMNS.map((col) => (
                  <col key={col.key} style={{ width: col.width }} />
                ))}
              </colgroup>
              <thead>
                <tr className="sheet-letters">
                  <th className="sheet-corner" />
                  {COLUMNS.map((col, idx) => (
                    <th key={col.key} className={col.key === 'account' ? 'sheet-account' : ''}>
                      {columnLetter(idx)}
                    </th>
                  ))}
                </tr>
                <tr className="sheet-headings">
                  <th className="sheet-row-number">#</th>
                  {COLUMNS.map((col) => {
                    const sortable = Boolean(col.sortValue)
                    const active = sort.key === col.key
                    return (
                      <th
                        key={col.key}
                        className={`px-2 font-semibold text-ink ${col.align === 'right' ? 'text-right' : 'text-left'} ${
                          col.key === 'account' ? 'sheet-account' : ''
                        }`}
                      >
                        {sortable ? (
                          <button
                            type="button"
                            onClick={() => handleHeaderSort(col.key)}
                            className={`inline-flex items-center gap-1 hover:text-sky-600 dark:hover:text-sky-300 ${
                              col.align === 'right' ? 'ml-auto' : ''
                            }`}
                          >
                            {col.label}
                            {active && <span className="text-[10px]">{sort.dir === 'asc' ? '▲' : '▼'}</span>}
                          </button>
                        ) : (
                          col.label
                        )}
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => {
                  if (group.rows.length === 0) return null
                  const groupByCurr = sumAmountsByCurrency(
                    group.rows.map((r) => r.deal),
                    (d) => d.amount,
                    (d) => d.currency,
                    'USD',
                  )
                  return (
                    <Fragment key={group.key}>
                      <tr className="bg-surface/90">
                        <td className="sheet-row-number border-b border-surface-border" />
                        <td
                          colSpan={COLUMNS.length}
                          className="border-b border-surface-border px-3 py-1.5 text-xs font-semibold text-ink"
                        >
                          <span>{group.title}</span>
                          {group.subtitle && (
                            <span className="ml-2 font-normal text-ink-subtle">{group.subtitle}</span>
                          )}
                          <span className="ml-2 rounded-full bg-ink/[0.06] px-2 py-0.5 text-[11px] font-medium tabular-nums text-ink-muted">
                            {group.rows.length} {group.rows.length === 1 ? 'deal' : 'deals'}
                          </span>
                          {Object.keys(groupByCurr).length > 0 && (
                            <span className="ml-2 text-[11px] font-normal tabular-nums text-ink-subtle">
                              {compactTotal(groupByCurr)}
                            </span>
                          )}
                        </td>
                      </tr>

                      {group.rows.map(({ deal, stageKey }) => {
                        rowNum += 1
                        const stageMeta = PRE_PIPELINE_STAGE_BY_KEY.get(stageKey)
                        const tone = PRE_PIPELINE_TONES[stageMeta?.tone ?? 'rose']
                        const contact = primaryContactOf(deal)
                        const source = dealSourceInfo(deal)
                        const unassigned = isUnassignedDeal(deal)
                        const neverContacted = isNeverContacted(deal)
                        const contactDays = daysSinceLastContactOnly(deal)
                        const activityDays = daysSinceLastActivity(deal)
                        const daysInStage = daysInCurrentStage(deal)
                        const agingSev = prePipelineAgingSeverity(deal, stageKey)
                        const contactSev = contactSilenceSeverity(deal)
                        const country = effectiveCountry(deal)
                        const countryFromContact = !deal.country && Boolean(country)
                        const sectors = effectiveSectors(deal)
                        const icp = effectiveIcpTier(deal)
                        const digestion = effectiveDigestionMethods(deal)
                        const units = unitsForDeal(deal)
                        const meetings = meetingSummaryOf(deal, stageKey)
                        const overdue = deal.overdue_tasks_count ?? 0
                        const createdDate = parseFishbowlDate(deal.create_date)

                        return (
                          <tr key={deal.deal_id} data-stage={stageKey}>
                            <td className="sheet-row-number">{rowNum}</td>

                            {/* Account / Deal */}
                            <td className="sheet-cell sheet-account px-2.5 py-2 align-top">
                              <p className="font-medium text-ink" title={deal.name || 'Untitled deal'}>
                                {deal.name || 'Untitled deal'}
                              </p>
                              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-subtle">
                                {deal.company && <span>{deal.company}</span>}
                                {createdDate && <span>· {formatShortDate(createdDate)}</span>}
                              </p>
                            </td>

                            {/* Primary Contact */}
                            <td className="sheet-cell px-2.5 py-2 align-top">
                              {contact ? (
                                <div className="space-y-0.5">
                                  <p className="font-medium text-ink">{contact.name || 'Unnamed contact'}</p>
                                  {contact.job_title && (
                                    <p className="text-[11px] text-ink-subtle">{contact.job_title}</p>
                                  )}
                                  {contact.email && (
                                    <a
                                      href={`mailto:${contact.email}`}
                                      className="meeting-link block truncate text-[11px] text-sky-700 hover:underline dark:text-sky-300"
                                      title={contact.email}
                                    >
                                      {contact.email}
                                    </a>
                                  )}
                                  {contact.phone && <p className="text-[11px] text-ink-muted">{contact.phone}</p>}
                                </div>
                              ) : (
                                <span className="text-ink-subtle">—</span>
                              )}
                            </td>

                            {/* Lead Source */}
                            <td className="sheet-cell px-2.5 py-2 align-top">
                              <span
                                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                  isWebsiteFormDeal(deal)
                                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                    : source.kind === 'conference'
                                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-ink/[0.05] text-ink-muted'
                                }`}
                              >
                                {source.primary}
                              </span>
                              {source.detail && (
                                <p className="mt-0.5 text-[11px] text-ink-subtle">{source.detail}</p>
                              )}
                            </td>

                            {/* Owner */}
                            <td className="sheet-cell px-2.5 py-2 align-top">
                              {unassigned ? (
                                <span className="meeting-badge-bad inline-flex items-center rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                                  Unassigned
                                </span>
                              ) : (
                                <span className="text-ink">{personLabel(deal.owner)}</span>
                              )}
                            </td>

                            {/* Stage */}
                            <td className="sheet-cell px-2.5 py-2 align-top">
                              <span
                                title={stageMeta?.hint}
                                className={`meeting-stage-label inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${tone.pill}`}
                              >
                                {stageMeta?.shortLabel ?? deal.stage}
                              </span>
                            </td>

                            {/* ICP Tier */}
                            <td className="sheet-cell px-2.5 py-2 align-top">
                              {icp ? (
                                <span
                                  className={`inline-flex rounded px-1.5 py-0.5 text-[11px] font-medium ${
                                    icp.toLowerCase().includes('1')
                                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-ink/[0.05] text-ink-muted'
                                  }`}
                                >
                                  {icp}
                                </span>
                              ) : (
                                <span className="text-ink-subtle">—</span>
                              )}
                            </td>

                            {/* Sector / Application */}
                            <td className="sheet-cell px-2.5 py-2 align-top">
                              {sectors.length > 0 ? (
                                <span className="text-ink">{sectors.join(', ')}</span>
                              ) : (
                                <span className="text-ink-subtle">—</span>
                              )}
                            </td>

                            {/* Country */}
                            <td className="sheet-cell px-2.5 py-2 align-top">
                              {country ? (
                                <span
                                  className="text-ink"
                                  title={countryFromContact ? 'From associated contact' : undefined}
                                >
                                  {country}
                                </span>
                              ) : (
                                <span className="text-ink-subtle">—</span>
                              )}
                            </td>

                            {/* Technical Fit */}
                            <td className="sheet-cell px-2.5 py-2 align-top">
                              {digestion.length > 0 || deal.samples_per_day != null ? (
                                <div className="space-y-0.5">
                                  {digestion.length > 0 && (
                                    <p className="text-ink">{digestion.join(', ')}</p>
                                  )}
                                  {deal.samples_per_day != null && (
                                    <p className="text-[11px] tabular-nums text-ink-subtle">
                                      {deal.samples_per_day} samples/day
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <span className="text-ink-subtle">—</span>
                              )}
                            </td>

                            {/* Expected Unit & Est. Amount */}
                            <td className="sheet-cell px-2.5 py-2 text-right align-top">
                              <div className="space-y-0.5">
                                <p className="font-medium tabular-nums text-ink">
                                  {formatAmount(deal.amount, deal.currency) ?? '—'}
                                </p>
                                {units.length > 0 && (
                                  <p className="text-[11px] text-ink-subtle">{units.join(', ')}</p>
                                )}
                              </div>
                            </td>

                            {/* Days in Stage (SLA) */}
                            <td className="sheet-cell px-2.5 py-2 text-right align-top">
                              {daysInStage != null ? (
                                <span
                                  className={
                                    agingSev === 'bad'
                                      ? 'meeting-badge-bad font-semibold tabular-nums text-rose-700 dark:text-rose-300'
                                      : agingSev === 'warn'
                                        ? 'meeting-badge-warn font-medium tabular-nums text-amber-700 dark:text-amber-300'
                                        : 'tabular-nums text-ink-muted'
                                  }
                                  title={
                                    stageMeta?.sla
                                      ? `SLA: warn ${stageMeta.sla.warnAt}d · overdue ${stageMeta.sla.badAt}d`
                                      : undefined
                                  }
                                >
                                  {daysInStage}d
                                </span>
                              ) : (
                                <span className="text-ink-subtle">—</span>
                              )}
                            </td>

                            {/* Last Contact & Meetings */}
                            <td className="sheet-cell px-2.5 py-2 text-right align-top">
                              {neverContacted ? (
                                <span className="meeting-badge-bad font-semibold text-rose-700 dark:text-rose-300">
                                  Never contacted
                                </span>
                              ) : (
                                <span
                                  className={
                                    contactSev === 'bad'
                                      ? 'meeting-badge-bad font-semibold tabular-nums text-rose-700 dark:text-rose-300'
                                      : contactSev === 'warn'
                                        ? 'meeting-badge-warn font-medium tabular-nums text-amber-700 dark:text-amber-300'
                                        : 'tabular-nums text-ink-muted'
                                  }
                                >
                                  {contactDays != null ? `${contactDays}d ago` : '—'}
                                </span>
                              )}
                              {meetings.nextMeeting && (
                                <p className="mt-0.5 text-[11px] text-emerald-700 dark:text-emerald-400">
                                  Next mtg: {formatShortDate(meetings.nextMeeting.date)}
                                </p>
                              )}
                              {!meetings.nextMeeting && activityDays != null && activityDays !== contactDays && (
                                <p className="mt-0.5 text-[11px] tabular-nums text-ink-subtle">
                                  Act: {activityDays}d ago
                                </p>
                              )}
                            </td>

                            {/* Next step & overdue tasks */}
                            <td className="sheet-cell px-2.5 py-2 align-top">
                              <div className="space-y-1">
                                {overdue > 0 && (
                                  <span className="meeting-badge-bad inline-flex items-center rounded-full bg-rose-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-rose-700 dark:text-rose-300">
                                    {overdue} overdue {overdue === 1 ? 'task' : 'tasks'}
                                  </span>
                                )}
                                {deal.next_step ? (
                                  <p className="text-ink">{deal.next_step}</p>
                                ) : overdue === 0 ? (
                                  <span className="text-ink-subtle">—</span>
                                ) : null}
                              </div>
                            </td>

                            {/* Notes */}
                            <td className="sheet-cell px-1.5 py-1 align-top">
                              <NoteInput
                                dealId={deal.deal_id}
                                savedText={notes[deal.deal_id]?.text ?? ''}
                                onSave={onSaveNote}
                              />
                            </td>
                          </tr>
                        )
                      })}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { daysInCurrentStage } from '../lib/deals.js'
import { sumAmountsByCurrency } from '../lib/format.js'
import {
  POST_SALE_STAGES,
  POST_SALE_STAGE_BY_KEY,
  POST_SALE_STAGE_ORDER,
  POST_SALE_TONES,
  closeDateOf,
  contactSilenceSeverity,
  daysSinceLastContact,
  meetingSummaryOf,
  parsePostSaleDate,
  personLabel,
  postSaleAgingSeverity,
  primaryContactOf,
  shippedDateOf,
  stageEnteredDateOf,
  trialStatusOf,
  unitsForDeal,
} from '../lib/postSalePipeline.js'

function meetingSortValue({ deal, stageKey }) {
  const summary = meetingSummaryOf(deal, stageKey)
  if (summary.nextMeeting) return summary.nextMeeting.date.getTime()
  if (summary.lastMeeting) return summary.lastMeeting.date.getTime()
  return summary.needsTrainingCall ? 0 : null
}

const COLUMNS = [
  {
    key: 'account',
    label: 'Account',
    width: 245,
    sortValue: ({ deal }) => deal.name?.toLowerCase() || null,
  },
  {
    key: 'contact',
    label: 'Contact',
    width: 175,
    sortValue: ({ deal }) => primaryContactOf(deal)?.name?.toLowerCase() || null,
  },
  {
    key: 'unit',
    label: 'Unit',
    width: 170,
    sortValue: ({ deal }) => unitsForDeal(deal).join(', ').toLowerCase() || null,
  },
  {
    key: 'owner',
    label: 'Sales owner',
    width: 155,
    sortValue: ({ deal }) => personLabel(deal.owner).toLowerCase(),
  },
  {
    key: 'transaction',
    label: 'Transaction',
    width: 155,
    sortValue: ({ deal }) => deal.purchase_type?.toLowerCase() || null,
  },
  {
    key: 'amount',
    label: 'Amount',
    align: 'right',
    width: 120,
    sortValue: ({ deal }) => deal.amount ?? null,
  },
  {
    key: 'country',
    label: 'Country',
    width: 125,
    sortValue: ({ deal }) => deal.country?.toLowerCase() || null,
  },
  {
    key: 'application',
    label: 'Application',
    width: 145,
    sortValue: ({ deal }) => deal.sectors?.join(', ').toLowerCase() || null,
  },
  {
    key: 'stage',
    label: 'Stage',
    width: 245,
    sortValue: ({ stageKey }) => POST_SALE_STAGE_ORDER.get(stageKey) ?? null,
  },
  {
    key: 'dates',
    label: 'Purchase date',
    width: 115,
    sortValue: ({ deal }) => closeDateOf(deal)?.getTime() ?? null,
  },
  {
    key: 'days_in_stage',
    label: 'Days in stage',
    align: 'right',
    width: 110,
    sortValue: ({ deal }) => daysInCurrentStage(deal),
  },
  {
    key: 'training_meetings',
    label: 'Training / Meetings',
    width: 195,
    sortValue: meetingSortValue,
  },
  {
    key: 'last_contact',
    label: 'Last contact',
    align: 'right',
    width: 105,
    sortValue: ({ deal }) => daysSinceLastContact(deal),
  },
  {
    key: 'next_step',
    label: 'Next step & tasks',
    width: 215,
    sortValue: ({ deal }) => deal.overdue_tasks_count ?? 0,
  },
  {
    key: 'notes',
    label: 'Notes',
    width: 260,
  },
]

const SHEET_WIDTH = 44 + COLUMNS.reduce((total, column) => total + column.width, 0)
const ZOOM_KEY = 'coldblock-post-sale-sheet-zoom'
const MEETING_VIEW_KEY = 'coldblock-post-sale-meeting-view'

function initialZoom() {
  try {
    const value = Number(localStorage.getItem(ZOOM_KEY))
    return value >= 50 && value <= 150 ? value : 100
  } catch {
    return 100
  }
}

// Blanks always sink to the bottom, whichever way the column is sorted.
export function sortPostSaleRows(rows, sort) {
  const column = COLUMNS.find((col) => col.key === sort.key)
  if (!column?.sortValue) return rows
  const direction = sort.dir === 'desc' ? -1 : 1
  return [...rows].sort((a, b) => {
    const left = column.sortValue(a)
    const right = column.sortValue(b)
    if (left == null && right == null) return 0
    if (left == null) return 1
    if (right == null) return -1
    if (left < right) return -direction
    if (left > right) return direction
    return 0
  })
}

function wholeDollars(value, currency) {
  if (value == null) return '—'
  const amount = Number(value).toLocaleString(undefined, { maximumFractionDigits: 0 })
  return currency && currency !== 'USD' ? `$${amount} ${currency}` : `$${amount}`
}

export function compactTotal(byCurrency) {
  const entries = Object.entries(byCurrency)
    .filter(([, amount]) => amount)
    .sort(([a], [b]) => (a === 'USD' ? -1 : b === 'USD' ? 1 : a.localeCompare(b)))
  const parts = entries.map(([currency, amount]) => {
    const value =
      amount >= 1_000_000
        ? `$${(amount / 1_000_000).toFixed(2)}M`
        : amount >= 1_000
          ? `$${Math.round(amount / 1000)}K`
          : `$${Math.round(amount)}`
    return `${value} ${currency}`
  })
  return parts.length ? parts.join(' + ') : '$0'
}

function formatShortDate(date, withYear = false) {
  if (!date) return '—'
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  })
}

function StagePill({ stageKey, label }) {
  const tone = POST_SALE_TONES[POST_SALE_STAGE_BY_KEY.get(stageKey)?.tone]
  return (
    <span
      className={`meeting-stage-label inline-block max-w-full truncate rounded-full px-2 py-0.5 text-[12.5px] font-medium ring-1 ring-inset ${tone?.pill ?? ''}`}
      title={label}
    >
      {label}
    </span>
  )
}

function ProductChips({ products }) {
  if (!products?.length) return <span className="text-ink-subtle">—</span>
  const shown = products.slice(0, 2)
  const rest = products.length - shown.length
  return (
    <div className="flex flex-nowrap items-center gap-1 overflow-hidden" title={products.join(', ')}>
      {shown.map((product) => (
        <span
          key={product}
          className="truncate rounded bg-ink/[0.05] px-1.5 py-0 text-[12px] font-medium text-ink-muted"
        >
          {product}
        </span>
      ))}
      {rest > 0 && <span className="shrink-0 text-[12px] text-ink-subtle">+{rest}</span>}
    </div>
  )
}

function ContactCell({ deal }) {
  const contacts = deal.contacts ?? []
  const primary = primaryContactOf(deal)
  if (!primary) return <span className="text-ink-subtle">—</span>

  const allContactsTooltip = contacts
    .map((c) => [c.name, c.job_title, c.email, c.phone].filter(Boolean).join(' · '))
    .join('\n')

  return (
    <div className="flex items-center gap-1.5 overflow-hidden" title={allContactsTooltip}>
      <span className="truncate text-ink">{primary.name || primary.email}</span>
      {contacts.length > 1 && (
        <span className="shrink-0 rounded bg-ink/[0.05] px-1 text-[11px] font-medium text-ink-subtle">
          +{contacts.length - 1}
        </span>
      )}
    </div>
  )
}

function TransactionCell({ deal }) {
  const trial = trialStatusOf(deal)
  if (!deal.purchase_type && !trial) return <span className="text-ink-subtle">—</span>

  const trialTone =
    trial?.severity === 'bad'
      ? 'meeting-badge-bad text-rose-700 dark:text-rose-400'
      : trial?.severity === 'warn'
        ? 'meeting-badge-warn text-amber-700 dark:text-amber-400'
        : 'text-ink-subtle'

  let trialTag = null
  let trialTooltip = deal.purchase_type ?? 'Trial'
  if (trial?.endDate) {
    trialTag = trial.daysRemaining < 0 ? `${Math.abs(trial.daysRemaining)}d over` : `${trial.daysRemaining}d left`
    trialTooltip = `${deal.purchase_type ?? 'Trial'} · Ends ${formatShortDate(trial.endDate, true)} (${trialTag})`
  }

  return (
    <div className="flex items-center gap-1.5 overflow-hidden" title={trialTooltip}>
      <span className="truncate">{deal.purchase_type ?? 'Trial'}</span>
      {trialTag && <span className={`shrink-0 text-[11.5px] font-medium ${trialTone}`}>· {trialTag}</span>}
    </div>
  )
}

function DatesCell({ deal }) {
  const close = closeDateOf(deal)
  const entered = stageEnteredDateOf(deal)
  const shipped = shippedDateOf(deal)
  const tipParts = [
    close ? `Purchase / close date: ${formatShortDate(close, true)}` : null,
    entered ? `Entered current stage: ${formatShortDate(entered, true)}` : null,
    shipped ? `Shipped: ${formatShortDate(shipped, true)}` : null,
  ].filter(Boolean)

  return (
    <span className="block truncate tabular-nums" title={tipParts.join('\n') || undefined}>
      {close ? formatShortDate(close, true) : <span className="text-ink-subtle">—</span>}
    </span>
  )
}

function TrainingMeetingsCell({ deal, stageKey }) {
  const summary = meetingSummaryOf(deal, stageKey)
  const installDate = parsePostSaleDate(deal.installation_date)
  const followupDate = parsePostSaleDate(deal.followup_date)

  const tooltipLines = summary.allMeetings.map((m) => {
    const outcome = m.outcome ? ` (${m.outcome.toLowerCase()})` : ''
    return `${formatShortDate(m.date, true)}${m.title ? ` · ${m.title}` : ''}${outcome}`
  })
  if (installDate) tooltipLines.push(`Installation date: ${formatShortDate(installDate, true)}`)
  if (followupDate) tooltipLines.push(`Follow-up date: ${formatShortDate(followupDate, true)}`)

  return (
    <div className="truncate" title={tooltipLines.join('\n') || undefined}>
      {summary.nextMeeting ? (
        <span className="meeting-badge-ok inline-flex max-w-full items-center truncate rounded bg-emerald-500/15 px-1.5 py-0 text-[12px] font-semibold text-emerald-700 dark:text-emerald-300">
          Upcoming · {formatShortDate(summary.nextMeeting.date)}
        </span>
      ) : summary.lastMeeting ? (
        <span className="tabular-nums text-ink">
          Last: {formatShortDate(summary.lastMeeting.date, true)}
          {summary.count > 1 && <span className="ml-1 text-[11.5px] text-ink-subtle">({summary.count})</span>}
        </span>
      ) : summary.needsTrainingCall ? (
        <span className="meeting-badge-warn inline-flex items-center rounded bg-amber-500/15 px-1.5 py-0 text-[12px] font-semibold text-amber-800 dark:text-amber-300">
          No meeting yet
        </span>
      ) : (
        <span className="text-[12px] text-ink-subtle">Not scheduled</span>
      )}
    </div>
  )
}

function NextStepCell({ deal }) {
  const overdue = deal.overdue_tasks_count ?? 0
  if (!overdue && !deal.next_step) return <span className="text-ink-subtle">—</span>

  const tip = [
    overdue > 0 ? `${overdue} overdue HubSpot ${overdue === 1 ? 'task' : 'tasks'}` : null,
    deal.next_step || null,
  ]
    .filter(Boolean)
    .join('\n')

  return (
    <div className="flex items-center gap-1.5 overflow-hidden" title={tip}>
      {overdue > 0 && (
        <span className="meeting-badge-bad shrink-0 rounded bg-rose-500/15 px-1.5 py-0 text-[11.5px] font-semibold text-rose-700 dark:text-rose-300">
          {overdue} overdue
        </span>
      )}
      {deal.next_step && <span className="truncate text-ink">{deal.next_step}</span>}
    </div>
  )
}

function OwnerCell({ deal }) {
  const salesName = personLabel(deal.owner)
  return (
    <span className="block truncate" title={salesName}>
      {salesName}
    </span>
  )
}

function NoteCell({ dealId, note, onSave }) {
  const [draft, setDraft] = useState(note?.text ?? '')
  const [status, setStatus] = useState(null)
  const textareaRef = useRef(null)
  const timerRef = useRef(null)
  const pendingRef = useRef(null)

  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 72)}px`
  }, [draft])

  const flush = () => {
    clearTimeout(timerRef.current)
    if (pendingRef.current == null) return
    const text = pendingRef.current
    pendingRef.current = null
    setStatus(onSave(dealId, text) ? 'saved' : 'error')
  }

  useEffect(() => flush, [])

  const handleChange = (event) => {
    setDraft(event.target.value)
    pendingRef.current = event.target.value
    setStatus('saving')
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(flush, 500)
  }

  const editedAt = note?.updated_at ? new Date(note.updated_at) : null

  return (
    <div>
      <textarea
        ref={textareaRef}
        value={draft}
        onChange={handleChange}
        onBlur={flush}
        rows={1}
        placeholder="Add a note…"
        aria-label="Post-sale note"
        className="block min-h-[1.35rem] w-full resize-y overflow-auto rounded border border-transparent bg-ink/[0.03] px-1.5 py-0.5 text-[12.5px] text-ink placeholder:text-ink-subtle hover:border-surface-border focus:border-sky-500 focus:bg-surface-raised focus:outline-none"
      />
      <p className="empty:hidden mt-0.5 px-1.5 text-[11px] text-ink-subtle">
        {status === 'saving' && 'Saving…'}
        {status === 'error' && <span className="text-rose-600 dark:text-rose-400">Couldn’t save on this device</span>}
        {(status === 'saved' || status == null) &&
          editedAt &&
          `Edited ${editedAt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`}
      </p>
    </div>
  )
}

function SortHeader({ column, sort, onSort }) {
  if (!column.sortValue) return column.label
  const active = sort.key === column.key
  const arrow = active ? (sort.dir === 'asc' ? '↑' : '↓') : ''
  return (
    <button
      type="button"
      onClick={() => onSort(column.key)}
      className={`inline-flex items-center gap-1 rounded uppercase tracking-wide hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
        active ? 'text-ink' : ''
      } ${column.align === 'right' ? 'flex-row-reverse' : ''}`}
    >
      {column.label}
      <span className="w-2 text-[10px]">{arrow}</span>
    </button>
  )
}

function GroupHeader({ group }) {
  const total = sumAmountsByCurrency(
    group.rows.map((row) => row.deal),
    (deal) => deal.amount,
    (deal) => deal.currency,
    'USD',
  )
  const dotClass = group.tone ? POST_SALE_TONES[group.tone]?.bar : null

  return (
    <tr>
      <td colSpan={COLUMNS.length + 1} className="border-b border-surface-border bg-surface p-0">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 px-2 py-1">
          {dotClass && <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />}
          <span className="text-[13.5px] font-semibold text-ink">{group.title}</span>
          {group.subtitle && <span className="text-[12px] text-ink-subtle">{group.subtitle}</span>}
          <span className="text-[12.5px] text-ink-muted">
            {group.rows.length} {group.rows.length === 1 ? 'deal' : 'deals'}
            {group.rows.length > 0 && (
              <>
                {' '}
                · <span className="font-semibold tabular-nums">{compactTotal(total)}</span>
              </>
            )}
          </span>
        </div>
      </td>
    </tr>
  )
}

function DealRow({ row, note, onSaveNote, rowNumber }) {
  const { deal, stageKey } = row
  const daysInStage = daysInCurrentStage(deal)
  const agingSeverity = postSaleAgingSeverity(deal, stageKey)
  const stageMeta = POST_SALE_STAGE_BY_KEY.get(stageKey)
  const daysSinceContact = daysSinceLastContact(deal)
  const silenceSeverity = contactSilenceSeverity(deal)
  const bar = POST_SALE_TONES[stageMeta?.tone]?.bar ?? ''

  const agingClass =
    agingSeverity === 'bad'
      ? 'meeting-badge-bad font-semibold text-rose-700 dark:text-rose-400'
      : agingSeverity === 'warn'
        ? 'meeting-badge-warn font-medium text-amber-700 dark:text-amber-400'
        : ''

  const silenceClass =
    silenceSeverity === 'bad'
      ? 'meeting-badge-bad font-semibold text-rose-700 dark:text-rose-400'
      : silenceSeverity === 'warn'
        ? 'meeting-badge-warn font-medium text-amber-700 dark:text-amber-400'
        : ''

  const cells = {
    account: (
      <div>
        <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${bar}`} />
        <p className="truncate font-medium text-ink" title={deal.name ?? ''}>
          {deal.name || 'Untitled deal'}
        </p>
        {deal.company && deal.company !== deal.name && (
          <p className="truncate text-[12px] text-ink-subtle" title={deal.company}>
            {deal.company}
          </p>
        )}
      </div>
    ),
    contact: <ContactCell deal={deal} />,
    unit: <ProductChips products={unitsForDeal(deal)} />,
    transaction: <TransactionCell deal={deal} />,
    amount: <span className="font-medium">{wholeDollars(deal.amount, deal.currency)}</span>,
    country: (
      <span className="block truncate" title={deal.shipping_address || deal.country || undefined}>
        {deal.country ?? <span className="text-ink-subtle">—</span>}
      </span>
    ),
    application: deal.sectors?.length ? (
      <span className="block truncate" title={deal.sectors.join(', ')}>
        {deal.sectors.join(', ')}
      </span>
    ) : (
      <span className="text-ink-subtle">—</span>
    ),
    stage: <StagePill stageKey={stageKey} label={deal.stage} />,
    dates: <DatesCell deal={deal} />,
    days_in_stage: (
      <span
        className={agingClass}
        title={
          stageMeta?.sla
            ? `Days in ${stageMeta.label} (warn at ${stageMeta.sla.warnAt}d, alert at ${stageMeta.sla.badAt}d)`
            : 'Days in current stage'
        }
      >
        {daysInStage == null ? '—' : `${daysInStage.toLocaleString()}d`}
      </span>
    ),
    training_meetings: <TrainingMeetingsCell deal={deal} stageKey={stageKey} />,
    last_contact: (
      <span
        className={silenceClass}
        title={
          daysSinceContact == null
            ? 'No HubSpot contact or activity recorded'
            : `${daysSinceContact} full days since last HubSpot contact/activity (warn ≥14d, alert ≥30d)`
        }
      >
        {daysSinceContact == null ? '—' : daysSinceContact === 0 ? 'Today' : `${daysSinceContact.toLocaleString()}d`}
      </span>
    ),
    next_step: <NextStepCell deal={deal} />,
    owner: <OwnerCell deal={deal} />,
    notes: <NoteCell dealId={deal.deal_id} note={note} onSave={onSaveNote} />,
  }

  return (
    <tr className="group align-middle" data-stage={stageKey}>
      <th scope="row" className="sheet-row-number">
        {rowNumber}
      </th>
      {COLUMNS.map((column) => (
        <td
          key={column.key}
          className={`sheet-cell relative px-2 py-1 text-[12.5px] text-ink ${
            column.key === 'account' ? 'sheet-account' : ''
          } ${column.align === 'right' ? 'text-right tabular-nums' : ''}`}
        >
          {cells[column.key]}
        </td>
      ))}
    </tr>
  )
}

export default function PostSaleTable({ groups, sort, onSort, notes, onSaveNote, grouped = true }) {
  const [zoom, setZoom] = useState(initialZoom)
  const [maximized, setMaximized] = useState(false)
  const [meetingView, setMeetingView] = useState(() => {
    try {
      return localStorage.getItem(MEETING_VIEW_KEY) !== 'false'
    } catch {
      return true
    }
  })

  const toggleMeetingView = () => {
    const next = !meetingView
    setMeetingView(next)
    try {
      localStorage.setItem(MEETING_VIEW_KEY, String(next))
    } catch {
      /* Optional preference. */
    }
  }

  useEffect(() => {
    if (!maximized) return
    const handleKey = (event) => {
      if (event.key === 'Escape') setMaximized(false)
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [maximized])

  const viewportRef = useRef(null)
  const visibleGroups = groups.filter((group) => group.rows.length > 0)
  const rowCount = visibleGroups.reduce((total, group) => total + group.rows.length, 0)

  const updateZoom = (value) => {
    const next = Math.max(50, Math.min(150, Math.round(value)))
    setZoom(next)
    try {
      localStorage.setItem(ZOOM_KEY, String(next))
    } catch {
      /* Storage may be unavailable. */
    }
  }

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const handleWheel = (event) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      setZoom((current) => {
        const next = Math.max(50, Math.min(150, current + (event.deltaY < 0 ? 10 : -10)))
        try {
          localStorage.setItem(ZOOM_KEY, String(next))
        } catch {
          /* Optional preference. */
        }
        return next
      })
    }
    viewport.addEventListener('wheel', handleWheel, { passive: false })
    return () => viewport.removeEventListener('wheel', handleWheel)
  }, [])

  // Only list stages that actually have visible deals ("ignora las que estan en 0").
  const legendStages = POST_SALE_STAGES.map((stage) => ({
    stage,
    count: visibleGroups.reduce(
      (total, group) => total + group.rows.filter((row) => row.stageKey === stage.key).length,
      0,
    ),
  })).filter(({ count }) => count > 0)

  let rowOffset = 0
  return (
    <div
      className={`${meetingView ? 'meeting-sheet' : ''} ${
        maximized ? 'fixed inset-0 z-50' : 'relative min-h-[12rem] min-w-0 flex-1 rounded-lg'
      } flex flex-col overflow-hidden border border-surface-border bg-surface-raised shadow-panel`}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-surface-border bg-surface px-3 py-1.5 text-[13px] text-ink-muted">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-ink">
            {meetingView ? 'Meeting view' : 'Post-sale worksheet'}
          </span>
          {meetingView && <span>Row colors follow the current post-sale HubSpot stage</span>}
        </div>
        <button
          type="button"
          aria-pressed={meetingView}
          onClick={toggleMeetingView}
          className="rounded border border-surface-border px-3 py-1 font-medium hover:bg-ink/[0.05]"
        >
          {meetingView ? 'Standard view' : 'Meeting view'}
        </button>
      </div>

      <div ref={viewportRef} className="min-h-0 flex-1 overflow-auto" aria-label="Post-sale pipeline worksheet" tabIndex={0}>
        <table
          className="pipeline-sheet table-fixed border-separate border-spacing-0 text-left"
          style={{ width: SHEET_WIDTH, zoom: zoom / 100 }}
        >
          <caption className="sr-only">
            Post-sale pipeline from Ready to ship through Monthly Followup. Use the zoom controls below to resize the worksheet. Notes are editable.
          </caption>
          <colgroup>
            <col style={{ width: 44 }} />
            {COLUMNS.map((column) => (
              <col key={column.key} style={{ width: column.width }} />
            ))}
          </colgroup>
          <thead>
            <tr className="sheet-letters" aria-hidden="true">
              <th className="sheet-corner">▦</th>
              {COLUMNS.map((column, index) => (
                <th key={column.key}>{String.fromCharCode(65 + index)}</th>
              ))}
            </tr>
            <tr className="sheet-headings text-ink-muted">
              <th className="sheet-row-number" aria-label="Row number">
                #
              </th>
              {COLUMNS.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={
                    sort.key === column.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined
                  }
                  className={`px-2 text-xs font-semibold ${column.key === 'account' ? 'sheet-account' : ''} ${
                    column.align === 'right' ? 'text-right' : ''
                  }`}
                >
                  <SortHeader column={column} sort={sort} onSort={onSort} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleGroups.length === 0 ? (
              <tr>
                <td colSpan={COLUMNS.length + 1} className="border-b border-surface-border/60 p-0">
                  <p className="sticky left-0 w-max px-3 py-6 text-sm text-ink-subtle">
                    No post-sale deals match these filters.
                  </p>
                </td>
              </tr>
            ) : (
              visibleGroups.map((group) => {
                const startRow = rowOffset + 1
                rowOffset += group.rows.length
                return (
                  <GroupRows
                    key={group.key}
                    group={group}
                    grouped={grouped}
                    notes={notes}
                    onSaveNote={onSaveNote}
                    startRow={startRow}
                  />
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {meetingView && legendStages.length > 0 && (
        <div
          className="meeting-legend flex shrink-0 flex-wrap items-center gap-3 border-t border-surface-border px-3 py-1.5 text-xs"
          aria-label="Stage color legend"
        >
          <span className="meeting-legend-title">STAGE KEY</span>
          {legendStages.map(({ stage, count }) => (
            <span key={stage.key} className="meeting-legend-item" data-stage={stage.key}>
              <span aria-hidden="true" className="meeting-swatch" />
              <span>{stage.label}</span>
              <span className="meeting-legend-count" aria-label={`${count} visible deals`}>
                {count}
              </span>
            </span>
          ))}
        </div>
      )}

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-surface-border bg-surface px-3 py-2 text-[13px] text-ink-muted">
        <div className="flex items-center gap-4">
          <span className="border-b-2 border-emerald-500 px-2 py-1 font-semibold text-ink">
            Post-sale Pipeline
          </span>
          <span>
            {rowCount} {rowCount === 1 ? 'deal' : 'deals'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-pressed={maximized}
            onClick={() => setMaximized((value) => !value)}
            className="rounded border border-surface-border px-2 py-1 hover:bg-ink/[0.05]"
            title="Press Escape to restore"
          >
            {maximized ? 'Restore view' : 'Maximize sheet'}
          </button>
          <button
            type="button"
            className="rounded border border-surface-border px-2 py-1 hover:bg-ink/[0.05]"
            onClick={() => updateZoom((viewportRef.current.clientWidth / SHEET_WIDTH) * 100)}
          >
            Fit columns
          </button>
          <button
            type="button"
            onClick={() => updateZoom(100)}
            className="px-2 py-1"
            title="Reset zoom to 100%"
          >
            Reset
          </button>
          <button
            type="button"
            aria-label="Zoom out"
            disabled={zoom <= 50}
            onClick={() => updateZoom(zoom - 10)}
            className="px-2 py-1 disabled:opacity-30"
          >
            −
          </button>
          <input
            aria-label="Worksheet zoom"
            type="range"
            min="50"
            max="150"
            step="5"
            value={zoom}
            onChange={(event) => updateZoom(Number(event.target.value))}
            className="w-28 accent-emerald-500"
          />
          <button
            type="button"
            aria-label="Zoom in"
            disabled={zoom >= 150}
            onClick={() => updateZoom(zoom + 10)}
            className="px-2 py-1 disabled:opacity-30"
          >
            +
          </button>
          <output className="w-10 text-right tabular-nums" aria-live="polite">
            {zoom}%
          </output>
        </div>
      </div>
    </div>
  )
}

function GroupRows({ group, grouped, notes, onSaveNote, startRow }) {
  return (
    <>
      {grouped && <GroupHeader group={group} />}
      {group.rows.map((row, index) => (
        <DealRow
          key={row.deal.deal_id}
          row={row}
          rowNumber={startRow + index}
          note={notes[row.deal.deal_id]}
          onSaveNote={onSaveNote}
        />
      ))}
    </>
  )
}

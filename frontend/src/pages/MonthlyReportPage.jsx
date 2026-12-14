import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import AppHeader from '../components/AppHeader.jsx'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  HashIcon,
  NoteIcon,
  PrinterIcon,
  UploadIcon,
  UserIcon,
  segmentedButtonClass,
  segmentedTrackClass,
  selectControlClass,
} from '../components/ToolbarIcons.jsx'
import RepReportSheet from '../components/monthly-report/RepReportSheet.jsx'
import TeamSummarySheet from '../components/monthly-report/TeamSummarySheet.jsx'
import {
  defaultReportMonth,
  emptyMonthDraft,
  getRepDraft,
  loadMonthDraft,
  saveMonthDraft,
} from '../lib/monthlyReportDraft.js'
import { getMonthlyReport } from '../services/api.js'

function shiftMonth(ym, delta) {
  const [y, m] = String(ym || '').split('-').map(Number)
  if (!y || !m) return ym
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function Skeleton() {
  return (
    <div className="mx-auto max-w-[856px] animate-pulse space-y-4">
      <div className="h-28 rounded-lg border border-surface-border bg-surface-raised" />
      <div className="h-64 rounded-lg border border-surface-border bg-surface-raised" />
      <div className="h-48 rounded-lg border border-surface-border bg-surface-raised" />
    </div>
  )
}

export default function MonthlyReportPage() {
  const [month, setMonth] = useState(defaultReportMonth)
  const [report, setReport] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [view, setView] = useState('rep') // 'rep' | 'team' | 'pack'
  const [selectedRepId, setSelectedRepId] = useState(null)
  const [chartCurrency, setChartCurrency] = useState('USD')
  const [showIds, setShowIds] = useState(false)
  const [monthDraft, setMonthDraft] = useState(() => loadMonthDraft(defaultReportMonth()))
  const [draftMessage, setDraftMessage] = useState(null)
  const fileInputRef = useRef(null)

  const fetchReport = useCallback(async (targetMonth) => {
    setLoading(true)
    setError(null)
    try {
      const data = await getMonthlyReport(targetMonth)
      setReport(data)
      setSelectedRepId((prev) => {
        if (prev && data.reps?.some((r) => r.repId === prev)) return prev
        return data.reps?.[0]?.repId ?? null
      })
    } catch (err) {
      const detail = err?.response?.data?.detail
      setError(typeof detail === 'string' ? detail : 'Could not load Monthly Sales Report from HubSpot.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    setMonthDraft(loadMonthDraft(month))
    fetchReport(month)
  }, [month, fetchReport])

  const handleUpdateRepDraft = useCallback(
    (repId, nextRepDraft) => {
      setMonthDraft((prev) => {
        const next = {
          ...(prev || emptyMonthDraft()),
          reps: {
            ...(prev?.reps || {}),
            [repId]: nextRepDraft,
          },
        }
        saveMonthDraft(month, next)
        return next
      })
    },
    [month],
  )

  const handleUpdateTeamSummary = useCallback(
    (text) => {
      setMonthDraft((prev) => {
        const next = {
          ...(prev || emptyMonthDraft()),
          teamSummary: text,
        }
        saveMonthDraft(month, next)
        return next
      })
    },
    [month],
  )

  const handleExportDraft = () => {
    const payload = {
      month,
      exportedAt: new Date().toISOString(),
      draft: monthDraft,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `ColdBlock-Monthly-Report-Draft-${month}.json`
    link.click()
    URL.revokeObjectURL(url)
    setDraftMessage('Draft exported as JSON')
    setTimeout(() => setDraftMessage(null), 2200)
  }

  const handleImportDraft = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text())
      const imported = parsed?.draft && typeof parsed.draft === 'object' ? parsed.draft : parsed
      if (!imported || typeof imported !== 'object') throw new Error('Invalid draft file')
      const next = {
        reps: imported.reps && typeof imported.reps === 'object' ? imported.reps : {},
        teamSummary: typeof imported.teamSummary === 'string' ? imported.teamSummary : '',
      }
      saveMonthDraft(month, next)
      setMonthDraft(next)
      setDraftMessage('Draft imported into this browser')
      setTimeout(() => setDraftMessage(null), 2500)
    } catch {
      setDraftMessage('Could not import file — expected a Monthly Report draft JSON')
      setTimeout(() => setDraftMessage(null), 3500)
    }
  }

  const selectedRep = useMemo(
    () => report?.reps?.find((r) => r.repId === selectedRepId) ?? report?.reps?.[0] ?? null,
    [report, selectedRepId],
  )

  const sourceWarnings = useMemo(() => {
    if (!report?.sources) return []
    return Object.entries(report.sources)
      .filter(([, info]) => info && info.ok === false)
      .map(([name, info]) => ({ name, reason: info.reason || 'Unavailable' }))
  }, [report])

  return (
    <div className="min-h-screen px-6 pb-12 print:min-h-0 print:bg-white print:p-0">
      <AppHeader
        title="Monthly Report"
        onRefresh={() => fetchReport(month)}
        loading={loading}
      />

      <div className="mx-auto max-w-5xl print:max-w-none">
        {/* Unified 2-tier controls bar (hidden on print) */}
        <section
          aria-label="Monthly report controls"
          className="mb-4 overflow-hidden rounded-xl border border-surface-border bg-surface-raised shadow-panel print:hidden"
        >
          {/* Row 1: Period stepper, View switcher, Sales rep selector, Currency toggle & Print/PDF */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              {/* Month stepper */}
              <div className="inline-flex h-8 items-center rounded-lg border border-surface-border bg-surface/70 p-0.5">
                <button
                  type="button"
                  onClick={() => setMonth((m) => shiftMonth(m, -1))}
                  aria-label="Previous month"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition hover:bg-surface-raised hover:text-ink"
                >
                  <ChevronLeftIcon />
                </button>
                <input
                  type="month"
                  value={month}
                  aria-label="Report month"
                  onChange={(e) => e.target.value && setMonth(e.target.value)}
                  className="h-7 cursor-pointer rounded-md bg-transparent px-1.5 text-xs font-semibold tabular-nums text-ink focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setMonth((m) => shiftMonth(m, 1))}
                  aria-label="Next month"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition hover:bg-surface-raised hover:text-ink"
                >
                  <ChevronRightIcon />
                </button>
              </div>

              {/* View segmented control */}
              <div role="tablist" aria-label="Report view" className={segmentedTrackClass}>
                {[
                  { key: 'rep', label: 'Rep report' },
                  { key: 'team', label: 'Team summary' },
                  { key: 'pack', label: 'Full pack (PDF)' },
                ].map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    role="tab"
                    aria-selected={view === opt.key}
                    onClick={() => setView(opt.key)}
                    className={segmentedButtonClass(view === opt.key)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {view === 'rep' && report?.reps?.length > 0 && (
                <div className="relative">
                  <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-ink-subtle">
                    <UserIcon />
                  </span>
                  <select
                    aria-label="Sales rep"
                    value={selectedRep?.repId ?? ''}
                    onChange={(e) => setSelectedRepId(e.target.value)}
                    className={selectControlClass(false, true)}
                  >
                    {report.reps.map((r) => (
                      <option key={r.repId} value={r.repId}>
                        {r.meta.rep}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div role="group" aria-label="Chart currency" className={segmentedTrackClass}>
                {['USD', 'CAD'].map((curr) => (
                  <button
                    key={curr}
                    type="button"
                    aria-pressed={chartCurrency === curr}
                    onClick={() => setChartCurrency(curr)}
                    className={segmentedButtonClass(chartCurrency === curr)}
                  >
                    {curr}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => window.print()}
                disabled={loading || !report}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#007dc5] px-3 text-xs font-medium text-white shadow-sm transition hover:bg-[#0069a6] focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <PrinterIcon />
                <span>Print / Save PDF</span>
              </button>
            </div>
          </div>

          {/* Row 2: Draft persistence info + draft tools & Field IDs toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-border/60 bg-surface/60 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-subtle">
              <span className="inline-flex items-center gap-1.5">
                <NoteIcon />
                <span>Typed notes, ratings, and sign-offs are saved locally in this browser.</span>
              </span>
              {draftMessage && (
                <span className="rounded-full bg-[#007dc5]/10 px-2 py-0.5 text-[11px] font-medium text-[#007dc5] dark:bg-sky-400/15 dark:text-sky-300">
                  {draftMessage}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowIds((v) => !v)}
                aria-pressed={showIds}
                className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                  showIds
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-900 dark:border-amber-400/50 dark:bg-amber-400/20 dark:text-amber-200'
                    : 'border-surface-border bg-surface-raised text-ink-muted hover:bg-ink/[0.04] hover:text-ink'
                }`}
              >
                <HashIcon />
                <span>{showIds ? 'Hide field IDs' : 'Field IDs'}</span>
              </button>

              <button
                type="button"
                onClick={handleExportDraft}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-surface-border bg-surface-raised px-2.5 text-xs font-medium text-ink-muted transition hover:bg-ink/[0.04] hover:text-ink"
                title="Download typed comments, ratings, and sign-offs as a JSON draft"
              >
                <DownloadIcon />
                <span>Export draft</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-surface-border bg-surface-raised px-2.5 text-xs font-medium text-ink-muted transition hover:bg-ink/[0.04] hover:text-ink"
                title="Load a shared Monthly Report draft JSON"
              >
                <UploadIcon />
                <span>Import draft</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json"
                onChange={handleImportDraft}
                className="hidden"
              />
            </div>
          </div>
        </section>

        {error && (
          <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300 print:hidden">
            {error}
          </div>
        )}

        {sourceWarnings.length > 0 && (
          <div className="mb-4 rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 print:hidden">
            <strong className="font-semibold">HubSpot source notice:</strong>{' '}
            {sourceWarnings.map((w) => `${w.name} (${w.reason})`).join(' · ')}
          </div>
        )}

        {loading && !report ? (
          <Skeleton />
        ) : !report ? null : (
          <div className="cbt-report">
            {view === 'rep' && selectedRep && (
              <RepReportSheet
                repData={selectedRep}
                draft={getRepDraft(monthDraft, selectedRep.repId)}
                onDraftChange={(next) => handleUpdateRepDraft(selectedRep.repId, next)}
                chartCurrency={chartCurrency}
                showIds={showIds}
              />
            )}

            {view === 'team' && (
              <TeamSummarySheet
                meta={report.meta}
                team={report.team}
                monthDraft={monthDraft}
                onTeamSummaryChange={handleUpdateTeamSummary}
                onSelectRep={(repId) => {
                  setSelectedRepId(repId)
                  setView('rep')
                }}
                chartCurrency={chartCurrency}
                showIds={showIds}
              />
            )}

            {view === 'pack' && (
              <>
                <TeamSummarySheet
                  meta={report.meta}
                  team={report.team}
                  monthDraft={monthDraft}
                  onTeamSummaryChange={handleUpdateTeamSummary}
                  chartCurrency={chartCurrency}
                  showIds={showIds}
                />
                {report.reps.map((repData) => (
                  <RepReportSheet
                    key={repData.repId}
                    repData={repData}
                    draft={getRepDraft(monthDraft, repData.repId)}
                    onDraftChange={(next) => handleUpdateRepDraft(repData.repId, next)}
                    chartCurrency={chartCurrency}
                    showIds={showIds}
                  />
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

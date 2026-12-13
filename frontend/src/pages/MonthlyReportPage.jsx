import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import AppHeader from '../components/AppHeader.jsx'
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
        {/* Controls bar (hidden on print) */}
        <div className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-surface-border bg-surface-raised p-4 shadow-panel print:hidden">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-subtle">Month</span>
            <input
              type="month"
              value={month}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
              className="rounded-lg border border-surface-border bg-surface px-3 py-1.5 text-sm text-ink focus:border-sky-500 focus:outline-none"
            />
          </label>

          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-subtle">View</span>
            <div className="inline-flex rounded-lg border border-surface-border bg-surface p-0.5 text-sm">
              {[
                { key: 'rep', label: 'Rep report' },
                { key: 'team', label: 'Team summary' },
                { key: 'pack', label: 'Full pack (PDF)' },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setView(opt.key)}
                  className={`rounded-md px-3 py-1 font-medium transition-colors ${
                    view === opt.key
                      ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {view === 'rep' && report?.reps?.length > 0 && (
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-subtle">Sales rep</span>
              <select
                value={selectedRep?.repId ?? ''}
                onChange={(e) => setSelectedRepId(e.target.value)}
                className="rounded-lg border border-surface-border bg-surface px-3 py-1.5 text-sm text-ink focus:border-sky-500 focus:outline-none"
              >
                {report.reps.map((r) => (
                  <option key={r.repId} value={r.repId}>
                    {r.meta.rep}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-subtle">Charts</span>
            <div className="inline-flex rounded-lg border border-surface-border bg-surface p-0.5 text-xs">
              {['USD', 'CAD'].map((curr) => (
                <button
                  key={curr}
                  type="button"
                  onClick={() => setChartCurrency(curr)}
                  className={`rounded-md px-2.5 py-1.5 font-semibold transition-colors ${
                    chartCurrency === curr
                      ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {curr}
                </button>
              ))}
            </div>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowIds((v) => !v)}
              aria-pressed={showIds}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                showIds
                  ? 'border-amber-400 bg-amber-200 text-amber-950'
                  : 'border-surface-border bg-surface text-ink-muted hover:text-ink'
              }`}
            >
              {showIds ? 'Hide field IDs' : 'Show field IDs'}
            </button>

            <button
              type="button"
              onClick={handleExportDraft}
              className="rounded-lg border border-surface-border bg-surface px-3 py-1.5 text-xs font-medium text-ink-muted transition hover:text-ink"
              title="Download typed comments, ratings, and sign-offs as a JSON draft"
            >
              Export draft
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="rounded-lg border border-surface-border bg-surface px-3 py-1.5 text-xs font-medium text-ink-muted transition hover:text-ink"
              title="Load a shared Monthly Report draft JSON"
            >
              Import draft
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              onChange={handleImportDraft}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => window.print()}
              disabled={loading || !report}
              className="rounded-lg bg-[#007dc5] px-4 py-1.5 text-sm font-medium text-white transition hover:bg-[#0068a5] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Print / Save PDF
            </button>
          </div>
        </div>

        {/* Stateless draft note & feedback (hidden on print) */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-ink-subtle print:hidden">
          <span>
            Restricted view (Craig West · Akash Kapoor · Jorge Castaño). Typed notes, ratings, and sign-offs are saved
            locally in this browser until shared database storage is added.
          </span>
          {draftMessage && <span className="font-medium text-sky-700 dark:text-sky-300">{draftMessage}</span>}
        </div>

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

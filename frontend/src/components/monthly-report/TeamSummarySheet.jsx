import { Fragment } from 'react'
import {
  compactMoney,
  formatMetric,
  formatMoney,
  getRepDraft,
  repWorkflowLabel,
} from '../../lib/monthlyReportDraft.js'
import BulletBar from './BulletBar.jsx'

function Fid({ id, show }) {
  if (!show) return null
  return <span className="cbt-fid">{id}</span>
}

function formatDualCompact(byCurrency = {}) {
  const usd = byCurrency.USD ?? 0
  const cad = byCurrency.CAD ?? 0
  const others = Object.entries(byCurrency).filter(([k, v]) => k !== 'USD' && k !== 'CAD' && v)
  const parts = []
  if (usd > 0 || cad === 0) parts.push(`${compactMoney(usd, 'USD')} USD`)
  if (cad > 0) parts.push(`${compactMoney(cad, 'CAD')} CAD`)
  for (const [curr, val] of others) {
    parts.push(`${compactMoney(val, curr)} ${curr}`)
  }
  return parts.join(' · ')
}

export default function TeamSummarySheet({
  meta,
  team,
  monthDraft,
  onTeamSummaryChange,
  onSelectRep,
  chartCurrency = 'USD',
  showIds = false,
}) {
  const kpis = team?.kpis ?? []
  const rows = team?.byRep ?? []
  const maxRepPo = Math.max(1, ...rows.map((r) => Number(r.poValue?.[chartCurrency]) || 0))

  return (
    <article className="cbt-sheet" id="exec-summary">
      <header className="cbt-hdr">
        <img
          className="cbt-logo"
          src="/coldblock-logo-colour.png"
          alt="ColdBlock Technologies Inc."
        />
        <div>
          <h1>Sales team summary</h1>
          <div className="cbt-sub">For the executive team · all reps · USD &amp; CAD separate</div>
        </div>
        <div className="cbt-meta">
          <b>{meta.month}</b>
          <br />
          Prepared by {meta.manager}
        </div>
      </header>

      {/* X1. Team results */}
      <section className="cbt-sec" style={{ marginTop: 0 }}>
        <h2>
          Team results <small>bars show actual, black tick shows target</small>
          <Fid id="X1" show={showIds} />
        </h2>
        <div className="cbt-scroll overflow-x-auto">
          <table>
            <thead>
              <tr>
                <th>Metric</th>
                <th className="cbt-num">This month</th>
                <th className="cbt-num">Target</th>
                <th style={{ width: '44%' }}>Actual vs target</th>
              </tr>
            </thead>
            <tbody>
              {kpis.map((kpi) => {
                if (kpi.unit === 'money') {
                  const otherEntries = Object.entries(kpi.other_currencies || {}).filter(([, v]) => v)
                  return (
                    <Fragment key={kpi.id}>
                      {['USD', 'CAD'].map((curr) => {
                        const vals = kpi.by_currency?.[curr] ?? {}
                        return (
                          <tr key={`${kpi.id}-${curr}`}>
                            <td>
                              {kpi.label} ({curr})
                            </td>
                            <td className="cbt-num">
                              <strong>{formatMetric(vals.actual, 'money', curr)}</strong>
                            </td>
                            <td className="cbt-num">{formatMetric(vals.target, 'money', curr)}</td>
                            <td>
                              <BulletBar
                                actual={vals.actual}
                                target={vals.target}
                                unit="money"
                                currency={curr}
                                maxFallback={Math.max(vals.actual || 0, 1)}
                              />
                            </td>
                          </tr>
                        )
                      })}
                      {otherEntries.length > 0 && (
                        <tr className="cbt-subrow">
                          <td colSpan={4}>
                            Other currencies:{' '}
                            {otherEntries
                              .map(([curr, val]) => formatMoney(val, curr, { showCode: true }))
                              .join(' · ')}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                }
                return (
                  <tr key={kpi.id}>
                    <td>{kpi.label}</td>
                    <td className="cbt-num">
                      <strong>{formatMetric(kpi.actual, kpi.unit)}</strong>
                    </td>
                    <td className="cbt-num">{formatMetric(kpi.target, kpi.unit)}</td>
                    <td>
                      <BulletBar
                        actual={kpi.actual}
                        target={kpi.target}
                        unit={kpi.unit}
                        maxFallback={Math.max(kpi.actual || 0, 1)}
                      />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* X2. By rep */}
      <section className="cbt-sec">
        <h2>
          By rep <small>click a rep to open their 2-page report · bar shows {chartCurrency}</small>
          <Fid id="X2" show={showIds} />
        </h2>
        <div className="cbt-scroll overflow-x-auto">
          <table>
            <thead>
              <tr>
                <th>Rep</th>
                <th className="cbt-num">PO value</th>
                <th>vs target ({chartCurrency})</th>
                <th className="cbt-num">Won</th>
                <th className="cbt-num">Win rate</th>
                <th className="cbt-num">Pipeline</th>
                <th className="cbt-num">Calls + mtgs</th>
                <th className="cbt-num">Notes</th>
                <th className="cbt-num">Stuck</th>
                <th className="cbt-num">Rating</th>
                <th>Report</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const repDraft = getRepDraft(monthDraft, r.repId)
                const rating = repDraft.m5 ?? r.rating
                const statusLabel = repWorkflowLabel(repDraft)
                return (
                  <tr
                    key={r.repId}
                    onClick={() => onSelectRep?.(r.repId)}
                    style={{ cursor: onSelectRep ? 'pointer' : 'default' }}
                    title={onSelectRep ? `Open ${r.rep}'s monthly report` : undefined}
                  >
                    <td>
                      <strong>{r.rep}</strong>
                    </td>
                    <td className="cbt-num">{formatDualCompact(r.poValue)}</td>
                    <td>
                      <BulletBar
                        actual={r.poValue?.[chartCurrency] ?? 0}
                        target={r.poTarget?.[chartCurrency] ?? null}
                        unit="money"
                        currency={chartCurrency}
                        maxFallback={maxRepPo}
                      />
                    </td>
                    <td className="cbt-num">{r.won}</td>
                    <td className="cbt-num">{formatMetric(r.winRate, 'pct')}</td>
                    <td className="cbt-num">{formatDualCompact(r.pipeline)}</td>
                    <td className="cbt-num">
                      {r.callsMeetTarget != null ? `${r.callsMeet} / ${r.callsMeetTarget}` : r.callsMeet}
                    </td>
                    <td className="cbt-num">{formatMetric(r.notesPct, 'pct')}</td>
                    <td className="cbt-num">{r.stuck}</td>
                    <td className="cbt-num">{rating ?? '—'}</td>
                    <td>{statusLabel}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* X3. Sales manager's summary */}
      <section className="cbt-sec">
        <h2>
          Sales manager&apos;s summary <span className="cbt-who mgr">Manager writes</span>
          <Fid id="X3" show={showIds} />
        </h2>
        <textarea
          className="cbt-inp"
          style={{ minHeight: '6em' }}
          placeholder="Team themes, key wins and risks, decisions needed from the executive team"
          value={monthDraft?.teamSummary ?? ''}
          onChange={(e) => onTeamSummaryChange(e.target.value)}
        />
      </section>

      <p style={{ fontSize: 12.5, color: 'var(--cbt-mute)', marginTop: 14 }}>
        Each rep&apos;s full 2-page report is attached behind this summary.
      </p>
      <div className="cbt-foot">
        <span>Team summary</span>
        <span>Generated {meta.generated}</span>
      </div>
    </article>
  )
}

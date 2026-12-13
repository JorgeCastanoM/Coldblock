import { Fragment } from 'react'
import { formatMetric, formatMoney } from '../../lib/monthlyReportDraft.js'
import BulletBar from './BulletBar.jsx'
import MonthlyTrendChart from './MonthlyTrendChart.jsx'
import SalesMixBars from './SalesMixBars.jsx'
import WeeklySparkBars from './WeeklySparkBars.jsx'

function Fid({ id, show }) {
  if (!show) return null
  return <span className="cbt-fid">{id}</span>
}

function summarizeTotalsByCurrency(deals) {
  const totals = {}
  for (const deal of deals) {
    if (deal.value == null) continue
    const curr = deal.currency || 'USD'
    totals[curr] = (totals[curr] || 0) + Number(deal.value)
  }
  const order = ['USD', 'CAD', ...Object.keys(totals).filter((c) => c !== 'USD' && c !== 'CAD').sort()]
  const parts = order
    .filter((curr) => totals[curr] != null)
    .map((curr) => formatMoney(totals[curr], curr, { showCode: true }))
  return parts.length > 0 ? parts.join(' · ') : '—'
}

function OtherCurrenciesRow({ otherCurrencies, colSpan, includeYtd = false }) {
  const entries = Object.entries(otherCurrencies || {}).filter(([, v]) => v && (v.actual || v.prior || v.lastYear || v.ytd))
  if (entries.length === 0) return null
  return (
    <tr className="cbt-subrow">
      <td colSpan={colSpan}>
        Other currencies:{' '}
        {entries
          .map(([curr, vals]) => {
            const parts = [formatMoney(vals.actual, curr, { showCode: true })]
            if (includeYtd && vals.ytd) parts.push(`YTD ${formatMoney(vals.ytd, curr, { showCode: true })}`)
            return parts.join(' · ')
          })
          .join(' | ')}
      </td>
    </tr>
  )
}

export default function RepReportSheet({
  repData,
  draft,
  onDraftChange,
  chartCurrency = 'USD',
  showIds = false,
}) {
  const { meta, status, sales, pipeline, trend, mix, activity, won, lost, stuck } = repData
  const lastYearNum = trend?.lastYearNumber ?? (meta.year - 1)

  const updateField = (key, value) => {
    onDraftChange({ ...draft, [key]: value })
  }

  const updateNested = (bucket, dealKey, value) => {
    onDraftChange({
      ...draft,
      [bucket]: {
        ...(draft[bucket] || {}),
        [dealKey]: value,
      },
    })
  }

  const toggleStep = (stepKey) => {
    if (stepKey === 'generated') return
    onDraftChange({
      ...draft,
      steps: {
        ...(draft.steps || {}),
        [stepKey]: !draft.steps?.[stepKey],
      },
    })
  }

  return (
    <div className="cbt-rep-pack">
      {/* ======================= PAGE 1 OF 2 ======================= */}
      <article className="cbt-sheet">
        <header className="cbt-hdr">
          <img
            className="cbt-logo"
            src="/coldblock-logo-colour.png"
            alt="ColdBlock Technologies Inc."
          />
          <div>
            <h1>Sales monthly report</h1>
            <div className="cbt-sub">Monthly performance review · USD &amp; CAD reported separately</div>
          </div>
          <div className="cbt-meta">
            <b>{meta.rep}</b>
            <Fid id="H1" show={showIds} />
            <br />
            Manager: {meta.manager}
            <Fid id="H2" show={showIds} />
            <br />
            {meta.month}
            <Fid id="H3" show={showIds} />
          </div>
        </header>

        <div className="cbt-steps">
          {status.map((step) => {
            const isDone = step.key === 'generated' ? true : Boolean(draft.steps?.[step.key])
            return (
              <button
                key={step.key}
                type="button"
                onClick={() => toggleStep(step.key)}
                className={`cbt-step${isDone ? ' done' : ''}`}
                title={step.key === 'generated' ? 'Generated from HubSpot' : 'Click to toggle step completion'}
              >
                <b>
                  {isDone ? '✓ ' : ''}
                  {step.step}
                  {step.key === 'generated' && <Fid id="H4" show={showIds} />}
                </b>
                {step.note}
              </button>
            )
          })}
        </div>

        {/* A. Sales results */}
        <section className="cbt-sec">
          <h2>
            Sales results{' '}
            <small>USD &amp; CAD kept separate · bars show actual, black tick shows target</small>
            <Fid id="A" show={showIds} />
          </h2>
          <div className="cbt-scroll overflow-x-auto">
            <table>
              <thead>
                <tr>
                  <th>Metric</th>
                  <th className="cbt-num">This month</th>
                  <th className="cbt-num">Target</th>
                  <th>Actual vs target</th>
                  <th className="cbt-num">Prior month</th>
                  <th className="cbt-num">Same month {lastYearNum}</th>
                  <th className="cbt-num">Year to date</th>
                  <th className="cbt-num">YTD target</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((row) => {
                  if (row.unit === 'money') {
                    return (
                      <Fragment key={row.id}>
                        {['USD', 'CAD'].map((curr) => {
                          const vals = row.by_currency?.[curr] ?? {}
                          return (
                            <tr key={`${row.id}-${curr}`}>
                              <td>
                                {row.label} ({curr})
                                {curr === 'USD' && <Fid id={row.id} show={showIds} />}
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
                                  maxFallback={Math.max(vals.prior || 0, vals.lastYear || 0, vals.actual || 0)}
                                />
                              </td>
                              <td className="cbt-num">{formatMetric(vals.prior, 'money', curr)}</td>
                              <td className="cbt-num">{formatMetric(vals.lastYear, 'money', curr)}</td>
                              <td className="cbt-num">{formatMetric(vals.ytd, 'money', curr)}</td>
                              <td className="cbt-num">{formatMetric(vals.ytdTarget, 'money', curr)}</td>
                            </tr>
                          )
                        })}
                        <OtherCurrenciesRow otherCurrencies={row.other_currencies} colSpan={8} includeYtd />
                      </Fragment>
                    )
                  }
                  return (
                    <tr key={row.id}>
                      <td>
                        {row.label}
                        <Fid id={row.id} show={showIds} />
                      </td>
                      <td className="cbt-num">
                        <strong>{formatMetric(row.actual, row.unit)}</strong>
                      </td>
                      <td className="cbt-num">{formatMetric(row.target, row.unit)}</td>
                      <td>
                        <BulletBar
                          actual={row.actual}
                          target={row.target}
                          unit={row.unit}
                          maxFallback={row.unit === 'pct' ? 100 : Math.max(row.prior || 0, row.lastYear || 0, row.actual || 0)}
                        />
                      </td>
                      <td className="cbt-num">{formatMetric(row.prior, row.unit)}</td>
                      <td className="cbt-num">{formatMetric(row.lastYear, row.unit)}</td>
                      <td className="cbt-num">{formatMetric(row.ytd, row.unit)}</td>
                      <td className="cbt-num">{formatMetric(row.ytdTarget, row.unit)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* C1 & D1/D2 Charts */}
        <section className="cbt-sec cbt-two">
          <div>
            <h2>
              PO value by month{' '}
              <small>
                {meta.year} vs {lastYearNum} ({chartCurrency})
              </small>
              <Fid id="C1" show={showIds} />
            </h2>
            <MonthlyTrendChart trend={trend} currency={chartCurrency} />
          </div>
          <div>
            <h2>
              Sales mix <small>PO value this month ({chartCurrency})</small>
              <Fid id="D" show={showIds} />
            </h2>
            <SalesMixBars mix={mix} currency={chartCurrency} showIds={showIds} />
          </div>
        </section>

        {/* B. Pipeline */}
        <section className="cbt-sec">
          <h2>
            Pipeline <small>month-end snapshot via HubSpot stage history</small>
            <Fid id="B" show={showIds} />
          </h2>
          <div className="cbt-scroll overflow-x-auto">
            <table>
              <thead>
                <tr>
                  <th>Metric</th>
                  <th className="cbt-num">This month</th>
                  <th className="cbt-num">Target</th>
                  <th>Actual vs target</th>
                  <th className="cbt-num">Prior month</th>
                  <th className="cbt-num">Same month {lastYearNum}</th>
                </tr>
              </thead>
              <tbody>
                {pipeline.map((row) => {
                  if (row.unit === 'money') {
                    return (
                      <Fragment key={row.id}>
                        {['USD', 'CAD'].map((curr) => {
                          const vals = row.by_currency?.[curr] ?? {}
                          return (
                            <tr key={`${row.id}-${curr}`}>
                              <td>
                                {row.label} ({curr})
                                {curr === 'USD' && <Fid id={row.id} show={showIds} />}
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
                                  maxFallback={Math.max(vals.prior || 0, vals.lastYear || 0, vals.actual || 0)}
                                />
                              </td>
                              <td className="cbt-num">{formatMetric(vals.prior, 'money', curr)}</td>
                              <td className="cbt-num">{formatMetric(vals.lastYear, 'money', curr)}</td>
                            </tr>
                          )
                        })}
                        <OtherCurrenciesRow otherCurrencies={row.other_currencies} colSpan={6} />
                      </Fragment>
                    )
                  }
                  return (
                    <tr key={row.id}>
                      <td>
                        {row.label}
                        <Fid id={row.id} show={showIds} />
                      </td>
                      <td className="cbt-num">
                        <strong>{formatMetric(row.actual, row.unit)}</strong>
                      </td>
                      <td className="cbt-num">{formatMetric(row.target, row.unit)}</td>
                      <td>
                        <BulletBar
                          actual={row.actual}
                          target={row.target}
                          unit={row.unit}
                          maxFallback={Math.max(row.prior || 0, row.lastYear || 0, row.actual || 0)}
                        />
                      </td>
                      <td className="cbt-num">{formatMetric(row.prior, row.unit)}</td>
                      <td className="cbt-num">{formatMetric(row.lastYear, row.unit)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* E. Activity in HubSpot */}
        <section className="cbt-sec">
          <h2>
            Activity in HubSpot{' '}
            <small>
              weekly average = month total ÷ {Number(meta.weeksInMonth).toFixed(2)} weeks
            </small>
            <Fid id="E" show={showIds} />
          </h2>
          <div className="cbt-scroll overflow-x-auto">
            <table>
              <thead>
                <tr>
                  <th>Metric</th>
                  <th className="cbt-num">Month total</th>
                  <th className="cbt-num">Weekly avg</th>
                  <th className="cbt-num">Target</th>
                  <th>Actual vs target</th>
                  <th>Week by week</th>
                </tr>
              </thead>
              <tbody>
                {activity.map((row) => {
                  const isPct = row.unit === 'pct'
                  return (
                    <Fragment key={row.id}>
                      <tr>
                        <td>
                          {row.label}
                          <Fid id={row.id} show={showIds} />
                          {isPct && (
                            <div style={{ fontSize: 11, color: 'var(--cbt-mute)' }}>
                              notes ÷ (calls + meetings)
                            </div>
                          )}
                          {row.available === false && (
                            <div style={{ fontSize: 11, color: '#b45309' }}>
                              {row.unavailableReason || 'HubSpot scope required'}
                            </div>
                          )}
                        </td>
                        <td className="cbt-num">
                          <strong>
                            {row.available === false ? 'N/A' : formatMetric(row.total, row.unit)}
                          </strong>
                        </td>
                        <td className="cbt-num">
                          {isPct || row.available === false ? '—' : formatMetric(row.weeklyAvg, 'dec')}
                        </td>
                        <td className="cbt-num">{formatMetric(row.target, row.unit)}</td>
                        <td>
                          {row.available === false ? (
                            <span style={{ fontSize: 11, color: 'var(--cbt-mute)' }}>—</span>
                          ) : (
                            <BulletBar
                              actual={row.total}
                              target={row.target}
                              unit={row.unit}
                              maxFallback={isPct ? 100 : Math.max(10, row.total || 0)}
                            />
                          )}
                        </td>
                        <td>
                          <WeeklySparkBars
                            values={row.weekly}
                            weekLabels={meta.weeks}
                            isPct={isPct}
                          />
                        </td>
                      </tr>
                      {row.withLab != null && (
                        <tr className="cbt-subrow">
                          <td colSpan={6}>
                            With lab {row.withLab}
                            <Fid id={`${row.id}a`} show={showIds} /> · Without lab {row.withoutLab}
                            <Fid id={`${row.id}b`} show={showIds} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>

        <div className="cbt-foot">
          <span>Page 1 of 2 · numbers filled in automatically from HubSpot</span>
          <span>Generated {meta.generated}</span>
        </div>
      </article>

      {/* ======================= PAGE 2 OF 2 ======================= */}
      <article className="cbt-sheet">
        {/* F. Deals won */}
        <section className="cbt-sec" style={{ marginTop: 0 }}>
          <h2>
            Deals won <span className="cbt-who auto">HubSpot</span>
            <span className="cbt-who rep">Rep writes</span>
            <Fid id="F · R1" show={showIds} />
          </h2>
          <div className="cbt-scroll overflow-x-auto">
            <table>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Sector</th>
                  <th>Product</th>
                  <th className="cbt-num">Value</th>
                  <th>Closed</th>
                  <th>What worked</th>
                </tr>
              </thead>
              <tbody>
                {won.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ color: 'var(--cbt-mute)', fontStyle: 'italic' }}>
                      No won deals closed in {meta.month}.
                    </td>
                  </tr>
                ) : (
                  won.map((d) => (
                    <tr key={d.dealId}>
                      <td>
                        {d.customer}
                        {!d.poReceived && (
                          <div style={{ fontSize: 10.5, color: '#b45309' }}>Closed Won · awaiting PO</div>
                        )}
                      </td>
                      <td>{d.sector}</td>
                      <td>{d.product}</td>
                      <td className="cbt-num">{formatMoney(d.value, d.currency, { showCode: true })}</td>
                      <td>{d.closed || '—'}</td>
                      <td>
                        <textarea
                          className="cbt-inp"
                          rows={2}
                          placeholder="Why we won"
                          value={draft.r1?.[d.dealId] ?? ''}
                          onChange={(e) => updateNested('r1', d.dealId, e.target.value)}
                        />
                      </td>
                    </tr>
                  ))
                )}
                <tr>
                  <td colSpan={3}>
                    <strong>
                      Total, {won.length} {won.length === 1 ? 'deal' : 'deals'}
                    </strong>
                  </td>
                  <td className="cbt-num">
                    <strong>{summarizeTotalsByCurrency(won)}</strong>
                  </td>
                  <td colSpan={2} />
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* G. Deals lost */}
        <section className="cbt-sec">
          <h2>
            Deals lost <span className="cbt-who auto">HubSpot</span>
            <span className="cbt-who rep">Rep writes</span>
            <Fid id="G · R2" show={showIds} />
          </h2>
          <div className="cbt-scroll overflow-x-auto">
            <table>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Sector</th>
                  <th>Product</th>
                  <th className="cbt-num">Value</th>
                  <th>Lost reason</th>
                  <th>Competitor / method</th>
                  <th>Why it didn&apos;t work out</th>
                </tr>
              </thead>
              <tbody>
                {lost.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ color: 'var(--cbt-mute)', fontStyle: 'italic' }}>
                      No lost deals closed in {meta.month}.
                    </td>
                  </tr>
                ) : (
                  lost.map((d) => (
                    <tr key={d.dealId}>
                      <td>{d.customer}</td>
                      <td>{d.sector}</td>
                      <td>{d.product}</td>
                      <td className="cbt-num">{formatMoney(d.value, d.currency, { showCode: true })}</td>
                      <td>{d.reason}</td>
                      <td>{d.competitor}</td>
                      <td>
                        <textarea
                          className="cbt-inp"
                          rows={2}
                          placeholder="What we learned"
                          value={draft.r2?.[d.dealId] ?? ''}
                          onChange={(e) => updateNested('r2', d.dealId, e.target.value)}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* H. Stuck deals */}
        <section className="cbt-sec">
          <h2>
            Stuck deals <small>open more than 90 days</small>
            <span className="cbt-who auto">HubSpot</span>
            <span className="cbt-who rep">Rep writes</span>
            <Fid id="H · R3" show={showIds} />
          </h2>
          <div className="cbt-scroll overflow-x-auto">
            <table>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Stage</th>
                  <th className="cbt-num">Value</th>
                  <th className="cbt-num">Days open</th>
                  <th>Last activity</th>
                  <th>Plan to move or close</th>
                </tr>
              </thead>
              <tbody>
                {stuck.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ color: 'var(--cbt-mute)', fontStyle: 'italic' }}>
                      No open deals older than 90 days at month-end.
                    </td>
                  </tr>
                ) : (
                  stuck.map((d) => (
                    <tr key={d.dealId}>
                      <td>{d.customer}</td>
                      <td>{d.stage}</td>
                      <td className="cbt-num">{formatMoney(d.value, d.currency, { showCode: true })}</td>
                      <td className="cbt-num">{d.days}</td>
                      <td>{d.lastActivity}</td>
                      <td>
                        <textarea
                          className="cbt-inp"
                          rows={2}
                          placeholder="Next step and date, or close out"
                          value={draft.r3?.[d.dealId] ?? ''}
                          onChange={(e) => updateNested('r3', d.dealId, e.target.value)}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* R4–R6 Rep's review */}
        <section className="cbt-sec">
          <h2>
            Rep&apos;s review of the month <span className="cbt-who rep">Rep writes</span>
          </h2>
          <div className="cbt-boxes">
            <div>
              <label>
                Highlights and obstacles
                <Fid id="R4" show={showIds} />
              </label>
              <textarea
                className="cbt-inp"
                placeholder="What went well, what got in the way"
                value={draft.r4 ?? ''}
                onChange={(e) => updateField('r4', e.target.value)}
              />
            </div>
            <div>
              <label>
                Top 3 priorities next month
                <Fid id="R5" show={showIds} />
              </label>
              <textarea
                className="cbt-inp"
                placeholder={'1. \n2. \n3.'}
                value={draft.r5 ?? ''}
                onChange={(e) => updateField('r5', e.target.value)}
              />
            </div>
            <div>
              <label>
                Support needed
                <Fid id="R6" show={showIds} />
              </label>
              <textarea
                className="cbt-inp"
                placeholder="From manager, lab, operations"
                value={draft.r6 ?? ''}
                onChange={(e) => updateField('r6', e.target.value)}
              />
            </div>
          </div>
        </section>

        {/* M1–M5 Manager's review */}
        <section className="cbt-sec">
          <h2>
            Manager&apos;s review <span className="cbt-who mgr">Manager writes</span>
          </h2>
          <div className="cbt-boxes">
            <div>
              <label>
                Strengths
                <Fid id="M1" show={showIds} />
              </label>
              <textarea
                className="cbt-inp"
                placeholder="What to keep doing"
                value={draft.m1 ?? ''}
                onChange={(e) => updateField('m1', e.target.value)}
              />
            </div>
            <div>
              <label>
                Areas to improve
                <Fid id="M2" show={showIds} />
              </label>
              <textarea
                className="cbt-inp"
                placeholder="Where to focus"
                value={draft.m2 ?? ''}
                onChange={(e) => updateField('m2', e.target.value)}
              />
            </div>
            <div>
              <label>
                Actions for next month
                <Fid id="M3" show={showIds} />
              </label>
              <textarea
                className="cbt-inp"
                placeholder="Agreed actions, owners"
                value={draft.m3 ?? ''}
                onChange={(e) => updateField('m3', e.target.value)}
              />
            </div>
          </div>

          <div style={{ marginTop: 12 }}>
            <label
              style={{
                fontWeight: 500,
                fontSize: 12.5,
                display: 'block',
                marginBottom: 4,
                color: 'var(--cbt-ink)',
              }}
            >
              Team input summary{' '}
              <small style={{ color: 'var(--cbt-mute)', fontWeight: 400 }}>
                manager summarizes feedback gathered from colleagues; no direct quotes
              </small>
              <Fid id="M4" show={showIds} />
            </label>
            <textarea
              className="cbt-inp"
              style={{ minHeight: '4.5em' }}
              placeholder="Themes from lab, operations and sales colleagues"
              value={draft.m4 ?? ''}
              onChange={(e) => updateField('m4', e.target.value)}
            />
          </div>

          <div className="cbt-rate" role="group" aria-label="Overall rating">
            <strong>Overall rating</strong>
            <Fid id="M5" show={showIds} />
            {[1, 2, 3, 4, 5].map((score) => (
              <button
                key={score}
                type="button"
                aria-pressed={draft.m5 === score}
                onClick={() => updateField('m5', draft.m5 === score ? null : score)}
              >
                {score}
              </button>
            ))}
            <small>1 well below expectations · 3 meets · 5 well above</small>
          </div>
        </section>

        {/* S1–S3 Sign-off */}
        <div className="cbt-sign">
          <div className="cbt-sign-item">
            <input
              type="text"
              className="cbt-sign-input"
              placeholder={`${meta.rep} · YYYY-MM-DD`}
              value={draft.s1 ?? ''}
              onChange={(e) => updateField('s1', e.target.value)}
            />
            Rep acknowledgement · name and date
            <Fid id="S1" show={showIds} />
          </div>
          <div className="cbt-sign-item">
            <input
              type="text"
              className="cbt-sign-input"
              placeholder={`${meta.manager} · YYYY-MM-DD`}
              value={draft.s2 ?? ''}
              onChange={(e) => updateField('s2', e.target.value)}
            />
            Manager sign-off · name and date
            <Fid id="S2" show={showIds} />
          </div>
          <div className="cbt-sign-item">
            <input
              type="text"
              className="cbt-sign-input"
              placeholder="YYYY-MM-DD"
              value={draft.s3 ?? ''}
              onChange={(e) => updateField('s3', e.target.value)}
            />
            Sent to executive team · date
            <Fid id="S3" show={showIds} />
          </div>
        </div>

        <div className="cbt-foot">
          <span>Page 2 of 2</span>
          <span>Generated {meta.generated}</span>
        </div>
      </article>
    </div>
  )
}

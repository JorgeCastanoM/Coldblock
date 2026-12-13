import { compactMoney, formatMoney } from '../../lib/monthlyReportDraft.js'

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function niceAxisMax(rawMax) {
  if (!rawMax || rawMax <= 0) return 100_000
  const stepCandidates = [10_000, 25_000, 50_000, 100_000, 150_000, 200_000, 250_000, 500_000, 1_000_000]
  const target = rawMax * 1.15
  for (const step of stepCandidates) {
    const max = Math.ceil(target / step) * step
    if (max / step <= 4) return max
  }
  return Math.ceil(target / 500_000) * 500_000
}

/**
 * C1 — PO value by month: 12 months this year vs last year + dashed monthly target line.
 * Drawn in SVG percentages so it scales crisply at any viewport width and in print.
 */
export default function MonthlyTrendChart({ trend, currency = 'USD' }) {
  const series = trend?.by_currency?.[currency] ?? { thisYear: [], lastYear: [], target: null }
  const thisYear = series.thisYear ?? []
  const lastYear = series.lastYear ?? []
  const target = series.target
  const months = trend?.months ?? ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']
  const yearNum = trend?.year ?? new Date().getFullYear()
  const lastYearNum = trend?.lastYearNumber ?? yearNum - 1

  const allVals = [
    ...thisYear.filter((v) => v != null),
    ...lastYear.filter((v) => v != null),
    ...(target != null ? [target] : []),
  ]
  const maxVal = niceAxisMax(Math.max(0, ...allVals))
  const tickCount = 3
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) => (maxVal / tickCount) * i)

  const l = 13
  const r = 1.5
  const t = 5
  const b = 14
  const iw = 100 - l - r
  const ih = 100 - t - b
  const P = (v) => `${v.toFixed(2)}%`
  const y = (v) => t + ih - (v / maxVal) * ih
  const gw = iw / 12
  const bw = gw * 0.36

  return (
    <div>
      <div className="cbt-fig">
        <svg role="img" aria-label={`Monthly PO value (${currency}), ${yearNum} versus ${lastYearNum}`}>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={P(l)} x2={P(100 - r)} y1={P(y(v))} y2={P(y(v))} stroke="var(--cbt-line)" />
              <text x={P(l - 1.5)} y={P(y(v) + 2.5)} textAnchor="end">
                {v === 0 ? '0' : compactMoney(v, currency)}
              </text>
            </g>
          ))}

          {months.map((letter, idx) => {
            const x = l + idx * gw + gw / 2
            const ly = lastYear[idx]
            const ty = thisYear[idx]
            return (
              <g key={`${letter}-${idx}`}>
                {ly != null && ly > 0 && (
                  <rect
                    x={P(x - bw - 0.3)}
                    y={P(y(ly))}
                    width={P(bw)}
                    height={P(y(0) - y(ly))}
                    fill="var(--cbt-ly)"
                  >
                    <title>{`${MONTH_NAMES[idx]} ${lastYearNum}: ${formatMoney(ly, currency, { showCode: true })}`}</title>
                  </rect>
                )}
                {ty != null && ty > 0 && (
                  <rect
                    x={P(x + 0.3)}
                    y={P(y(ty))}
                    width={P(bw)}
                    height={P(y(0) - y(ty))}
                    fill="var(--cbt-s1)"
                  >
                    <title>{`${MONTH_NAMES[idx]} ${yearNum}: ${formatMoney(ty, currency, { showCode: true })}`}</title>
                  </rect>
                )}
                <text x={P(x)} y="97%" textAnchor="middle">
                  {letter}
                </text>
              </g>
            )
          })}

          {target != null && target > 0 && (
            <line
              x1={P(l)}
              x2={P(100 - r)}
              y1={P(y(target))}
              y2={P(y(target))}
              stroke="var(--cbt-ink)"
              strokeWidth="1.5"
              strokeDasharray="5 4"
            >
              <title>{`Monthly target: ${formatMoney(target, currency, { showCode: true })}`}</title>
            </line>
          )}
        </svg>
      </div>
      <div className="cbt-key">
        <span>
          <i style={{ background: 'var(--cbt-s1)' }} />
          {yearNum} ({currency})
        </span>
        <span>
          <i style={{ background: 'var(--cbt-ly)' }} />
          {lastYearNum}
        </span>
        {target != null && target > 0 && (
          <span>
            <i className="tgt" />
            Monthly target ({compactMoney(target, currency)})
          </span>
        )}
      </div>
    </div>
  )
}

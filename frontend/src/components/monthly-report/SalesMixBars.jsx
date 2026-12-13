import { compactMoney, formatMoney } from '../../lib/monthlyReportDraft.js'

const COLORS = ['var(--cbt-s1)', 'var(--cbt-s2)', 'var(--cbt-s3)', 'var(--cbt-s4)']

function MixBar({ title, fieldId, rows, currency, showIds }) {
  const total = rows.reduce((sum, r) => sum + (Number(r.value) || 0), 0)
  return (
    <div className="cbt-mix">
      <h3>
        {title}
        {showIds && <span className="cbt-fid">{fieldId}</span>}
      </h3>
      <div className="cbt-stk">
        {total > 0 &&
          rows.map((row, idx) =>
            row.value > 0 ? (
              <span
                key={row.name}
                style={{
                  width: `${(row.value / total) * 100}%`,
                  background: COLORS[idx % COLORS.length],
                }}
                title={`${row.name}: ${formatMoney(row.value, currency, { showCode: true })} (${Math.round((row.value / total) * 100)}%)`}
              />
            ) : null,
          )}
      </div>
      <div className="cbt-key">
        {rows.map((row, idx) => (
          <span key={row.name}>
            <i style={{ background: COLORS[idx % COLORS.length] }} />
            {row.name}{' '}
            <strong style={{ color: 'var(--cbt-ink)', fontWeight: 500 }}>
              {row.value > 0 ? compactMoney(row.value, currency) : '$0'}
            </strong>
          </span>
        ))}
      </div>
    </div>
  )
}

export default function SalesMixBars({ mix, currency = 'USD', showIds = false }) {
  const currMix = mix?.by_currency?.[currency] ?? { sector: [], product: [] }
  return (
    <div>
      <MixBar title="By sector" fieldId="D1" rows={currMix.sector ?? []} currency={currency} showIds={showIds} />
      <MixBar title="By product" fieldId="D2" rows={currMix.product ?? []} currency={currency} showIds={showIds} />
    </div>
  )
}

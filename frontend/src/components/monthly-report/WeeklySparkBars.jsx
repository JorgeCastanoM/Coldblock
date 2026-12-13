export default function WeeklySparkBars({ values = [], weekLabels = [], isPct = false }) {
  const nums = values.map((v) => (v == null ? null : Number(v)))
  const nonNull = nums.filter((v) => v != null)
  const max = Math.max(1, ...nonNull)

  return (
    <div className="cbt-wk">
      {nums.map((v, idx) => {
        const label = weekLabels[idx] ?? `Week ${idx + 1}`
        if (v == null) {
          return <span key={label} className="empty" style={{ height: '15%' }} title={`${label}: —`} />
        }
        const heightPct = v <= 0 ? 8 : Math.max(12, Math.min(100, (v / max) * 100))
        const formatted = isPct ? `${Math.round(v)}%` : v
        return (
          <span
            key={label}
            style={{ height: `${heightPct}%` }}
            title={`${label}: ${formatted}`}
          />
        )
      })}
    </div>
  )
}

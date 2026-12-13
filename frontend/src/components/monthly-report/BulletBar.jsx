import { formatMetric } from '../../lib/monthlyReportDraft.js'

/**
 * CBT Bullet Bar: blue actual bar + black vertical target tick.
 * Scale = max(actual, target) * 1.15. % of target appears on hover only (per spec).
 * When target is null (not yet configured), shows actual scaled cleanly with a
 * neutral tooltip instead of dividing by zero.
 */
export default function BulletBar({ actual, target, unit = 'n', currency = 'USD', maxFallback = null }) {
  if (actual == null) {
    return <span className="text-xs text-[var(--cbt-mute)]">—</span>
  }
  const a = Math.max(0, Number(actual) || 0)
  const hasTarget = target != null && Number(target) > 0
  const t = hasTarget ? Number(target) : 0
  const scale = hasTarget
    ? Math.max(a, t) * 1.15 || 1
    : Math.max(a, Number(maxFallback) || 0) * 1.15 || 1

  const actualPct = Math.min(100, (a / scale) * 100)
  const targetPct = hasTarget ? Math.min(100, (t / scale) * 100) : null
  const pctOfTarget = hasTarget ? Math.round((a / t) * 100) : null

  const tooltip = hasTarget
    ? `${formatMetric(a, unit, currency)} actual vs ${formatMetric(t, unit, currency)} target (${pctOfTarget}% of target)`
    : `${formatMetric(a, unit, currency)} actual · target not set`

  return (
    <div className="cbt-bul" title={tooltip} aria-label={tooltip}>
      <i style={{ width: `${actualPct}%` }} />
      {targetPct != null && <b style={{ left: `${targetPct}%` }} />}
    </div>
  )
}

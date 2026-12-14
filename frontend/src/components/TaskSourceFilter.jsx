import { SOURCE_KEYS, SOURCE_LABELS, SOURCE_STYLES } from '../lib/tasks.js'
import { segmentedButtonClass, segmentedTrackClass } from './ToolbarIcons.jsx'

export function filterChipClass(active) {
  return `inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
    active
      ? 'border-[#007dc5]/45 bg-[#007dc5]/10 text-[#007dc5] shadow-sm dark:border-sky-400/45 dark:bg-sky-400/15 dark:text-sky-300'
      : 'border-surface-border/80 bg-surface-raised/50 text-ink-subtle hover:border-surface-border hover:bg-surface-raised hover:text-ink'
  }`
}

export function SourceDot({ source }) {
  return <span className={`h-2 w-2 shrink-0 rounded-full ${SOURCE_STYLES[source].dot}`} aria-hidden="true" />
}

/** All / HubSpot / Planner segmented filter. `counts` is `{all, hubspot, planner}`. */
export default function TaskSourceFilter({ value, onChange, counts }) {
  return (
    <div className={segmentedTrackClass} role="group" aria-label="Filter tasks by source">
      <button
        type="button"
        aria-pressed={value === 'all'}
        onClick={() => onChange('all')}
        className={segmentedButtonClass(value === 'all')}
      >
        <span>All</span>
        <span className="rounded-full bg-ink/[0.05] px-1.5 py-px text-[11px] font-semibold tabular-nums text-current">
          {counts.all}
        </span>
      </button>
      {SOURCE_KEYS.map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={segmentedButtonClass(value === key)}
        >
          <SourceDot source={key} />
          <span>{SOURCE_LABELS[key]}</span>
          <span className="rounded-full bg-ink/[0.05] px-1.5 py-px text-[11px] font-semibold tabular-nums text-current">
            {counts[key]}
          </span>
        </button>
      ))}
    </div>
  )
}

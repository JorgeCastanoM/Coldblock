import { useEffect, useMemo, useRef, useState } from 'react'
import { UNASSIGNED_KEY } from '../lib/tasks.js'
import { CloseIcon, SearchIcon, UserIcon } from './ToolbarIcons.jsx'

export default function TaskScopePicker({ scope, scopeLabel, people, bucket, onChange }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)

  // `people` can be narrowed by the source filter, which may leave out the
  // chosen person — `scopeLabel` keeps their name on the chip regardless.
  const selected = people.find((row) => row.key === scope)
  const selectedName = scopeLabel ?? (scope === UNASSIGNED_KEY ? 'Unassigned' : selected?.name)

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return people
    return people.filter((row) => {
      const haystack = `${row.name ?? ''} ${row.email ?? ''}`.toLowerCase()
      return haystack.includes(needle)
    })
  }, [people, query])

  useEffect(() => {
    function handlePointer(event) {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    function handleKey(event) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handlePointer)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handlePointer)
      document.removeEventListener('keydown', handleKey)
    }
  }, [])

  function pick(key) {
    onChange(key)
    setQuery('')
    setOpen(false)
  }

  return (
    <div ref={rootRef} className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => pick('all')}
        aria-pressed={scope === 'all'}
        className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
          scope === 'all'
            ? 'border-[#007dc5]/45 bg-[#007dc5]/10 text-[#007dc5] dark:border-sky-400/45 dark:bg-sky-400/15 dark:text-sky-300'
            : 'border-surface-border bg-surface/60 text-ink-muted hover:bg-ink/[0.04] hover:text-ink'
        }`}
      >
        <UserIcon />
        <span>Overall team</span>
      </button>

      {scope !== 'all' && (
        <button
          type="button"
          onClick={() => pick('all')}
          title="Back to overall team"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#007dc5]/45 bg-[#007dc5]/10 px-2.5 text-xs font-semibold text-[#007dc5] transition hover:bg-[#007dc5]/15 dark:border-sky-400/45 dark:bg-sky-400/15 dark:text-sky-300"
        >
          <span className="max-w-[160px] truncate">{selectedName ?? scope}</span>
          <CloseIcon />
        </button>
      )}

      <div className="relative w-full sm:w-56 lg:w-64">
        <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-ink-subtle">
          <SearchIcon />
        </span>
        <input
          type="text"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          placeholder="Find a person (name or email)…"
          aria-label="Find a person"
          className="h-8 w-full rounded-lg border border-surface-border bg-surface/60 pl-8 pr-7 text-xs text-ink placeholder:text-ink-subtle transition-colors focus:border-[#007dc5] focus:bg-surface-raised focus:outline-none dark:focus:border-sky-400"
          aria-expanded={open}
          aria-haspopup="listbox"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear person search"
            className="absolute inset-y-0 right-1.5 my-auto inline-flex h-5 w-5 items-center justify-center rounded-md text-ink-subtle transition hover:bg-ink/[0.05] hover:text-ink"
          >
            <CloseIcon />
          </button>
        )}
        {open && (
          <ul
            role="listbox"
            className="absolute top-[calc(100%+4px)] z-30 max-h-64 w-full overflow-y-auto rounded-lg border border-surface-border bg-surface-raised py-1 shadow-panel"
          >
            {matches.length === 0 ? (
              <li className="px-3 py-2 text-xs text-ink-subtle">No matching people</li>
            ) : (
              matches.map((row) => {
                const count = row[bucket] ?? 0
                const active = row.key === scope
                return (
                  <li key={row.key}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => pick(row.key)}
                      className={`flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-xs transition hover:bg-ink/[0.04] ${
                        active ? 'bg-[#007dc5]/10 font-semibold text-[#007dc5] dark:bg-sky-400/15 dark:text-sky-300' : 'text-ink'
                      }`}
                    >
                      <span className="min-w-0 truncate">{row.name}</span>
                      <span className="shrink-0 rounded-full bg-ink/[0.05] px-1.5 py-px text-[11px] font-medium tabular-nums text-ink-subtle">
                        {count}
                      </span>
                    </button>
                  </li>
                )
              })
            )}
          </ul>
        )}
      </div>
    </div>
  )
}

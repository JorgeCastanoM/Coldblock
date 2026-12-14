import { NavLink } from 'react-router-dom'
import { segmentedButtonClass, segmentedTrackClass } from './ToolbarIcons.jsx'

/** Switches between the two views of the Tasks section; they share one fetch. */
export default function TasksSubNav({ embedded = false }) {
  return (
    <nav
      aria-label="Tasks views"
      className={`${segmentedTrackClass} ${embedded ? '' : 'mb-4 shadow-panel'}`}
    >
      <NavLink to="/tasks" end className={({ isActive }) => segmentedButtonClass(isActive)}>
        Team board
      </NavLink>
      <NavLink to="/tasks/report" className={({ isActive }) => segmentedButtonClass(isActive)}>
        Report
      </NavLink>
    </nav>
  )
}

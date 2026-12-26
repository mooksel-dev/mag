import React from 'react'
import type { Mark } from '../../shared/status.ts'

type IconProps = { readonly size?: number }

const icon =
  (paths: React.ReactNode): React.FC<IconProps> =>
  (props) => (
    <svg className="ic" width={props.size ?? 14} height={props.size ?? 14} viewBox="0 0 16 16" aria-hidden>
      {paths}
    </svg>
  )

/** A topic: context laid on the context of the topics above it. */
export const LayersIcon = icon(
  <>
    <path className="top" d="M8 2.2 14 5.4 8 8.6 2 5.4Z" />
    <path d="M2.6 8.6 8 11.4l5.4-2.8" />
    <path d="M2.6 11.3 8 14.1l5.4-2.8" />
  </>,
)
export const SearchIcon = icon(
  <>
    <circle cx="7" cy="7" r="4.3" />
    <path d="m10.3 10.3 3.2 3.2" />
  </>,
)
/** Connectors: a plug. */
export const PlugIcon = icon(<path d="M5.500 2.200v3M10.500 2.200v3M3.800 5.200h8.400v2.300a4.200 4.200 0 0 1-8.400 0ZM8 11.700v2.300" />)
export const PencilIcon = icon(<path d="M3 13l.6-2.7 7.2-7.2 2.1 2.1-7.2 7.2Z" />)
export const CloseIcon = icon(<path d="M4 4l8 8M12 4l-8 8" />)
export const OpenOutIcon = icon(
  <path d="M9 3h4v4M13 3 7.5 8.500M7 3.500H4A1.500 1.500 0 0 0 2.500 5v7A1.500 1.500 0 0 0 4 13.500h7a1.500 1.500 0 0 0 1.500-1.500V9" />,
)
export const ExpandIcon = icon(<path d="M9.500 2.500h4v4M13.500 2.500 9 7M6.500 13.500h-4v-4M2.500 13.500 7 9" />)
export const SaveIcon = icon(<path d="M8 2.500v7.500M4.800 7 8 10.200 11.200 7M2.800 13.200h10.400" />)
export const PlusIcon = icon(<path d="M8 3.500v9M3.500 8h9" />)
export const DotsIcon = icon(<path strokeWidth="1.900" d="M3.500 8h.01M8 8h.01M12.500 8h.01" />)
export const PlayIcon = icon(<path d="M5.200 3.300 12.200 8l-7 4.700Z" />)
export const FoldIcon = icon(<path d="M5 3l3 3 3-3M5 13l3-3 3 3" />)
/** The topic's page beside its chat. */
export const PanelIcon = icon(<path d="M3.500 3h9A1.300 1.300 0 0 1 13.800 4.300v7.400A1.300 1.300 0 0 1 12.500 13h-9A1.300 1.300 0 0 1 2.200 11.700V4.300A1.300 1.300 0 0 1 3.500 3ZM9.800 3v10" />)
export const ListIcon = icon(<path d="M2.500 4h.01M5.500 4h8M2.500 8h.01M5.500 8h8M2.500 12h.01M5.500 12h8" />)
export const ArrowUpIcon = icon(<path strokeWidth="1.900" d="M8 13V3.500M4 7l4-4 4 4" />)
/** A session's turn, broken off. */
export const StopIcon = icon(<rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" stroke="none" />)
export const CaretIcon: React.FC = () => (
  <svg className="cv" viewBox="0 0 10 10" aria-hidden>
    <path d="M1.500 3 5 6.800 8.500 3Z" fill="currentColor" />
  </svg>
)
export const HalfIcon = icon(
  <>
    <circle cx="8" cy="8" r="5.200" />
    <path d="M8 2.800a5.200 5.200 0 0 0 0 10.400Z" fill="currentColor" />
  </>,
)

/** A schedule, and a session that goes on by itself: at a time, or when the work it gave is done. */
export const ClockIcon = icon(<path d="M8 2.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11M8 5v3.200l2 1.300" />)

const CheckIcon = icon(<path d="m2.8 8.6 3.4 3.4 7-7.6" />)

const MARK_TITLES: Readonly<Record<Mark, string>> = {
  needs: 'Needs you',
  working: 'Working',
  failed: 'Stopped before it was done',
  unread: 'Not read yet',
  timer: 'Goes on by itself later',
  done: 'Done',
  quiet: '',
}

export const Dot: React.FC<{ readonly mark: Mark }> = (props) => (
  <span className={`dot ${props.mark}`} title={MARK_TITLES[props.mark] || undefined}>
    {props.mark === 'timer' ? <ClockIcon size={13} /> : props.mark === 'done' ? <CheckIcon size={13} /> : null}
  </span>
)

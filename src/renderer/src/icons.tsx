import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Contrast,
  SquareTerminal,
  Copy,
  Download,
  Ellipsis,
  FileText,
  Folder,
  FolderOpen,
  History,
  Hourglass,
  PanelRight,
  ListChevronsDownUp,
  ListChevronsUpDown,
  Maximize2,
  Pencil,
  Plug,
  Plus,
  Reply,
  RotateCw,
  Search,
  Square,
  User,
  X,
  type LucideIcon,
} from "lucide-react";
import React from "react";
import { waitsIn } from "../../shared/results.ts";
import { isWorking, markOf, waitWords, type Mark } from "../../shared/status.ts";
import type { Session } from "../../shared/types.ts";

// Every icon is Lucide's, and each action has one. Four sizes and no others: 12 beside small text, 14 in a row, 16 in a
// button of its own, 22 beside a title. The line keeps its width in pixels, so that they look drawn by one hand.

const STROKES = { 12: 1.25, 14: 1.5, 16: 1.5, 22: 1.75 } as const;

type Size = keyof typeof STROKES;
type IconProps = { readonly size?: Size };

const icon
  = (Drawn: LucideIcon, usual: Size): React.FC<IconProps> =>
    ({ size = usual }) => <Drawn className="ic" size={size} strokeWidth={STROKES[size]} absoluteStrokeWidth aria-hidden />;

/** A topic: it is a folder on the disk too. */
export const TopicIcon = icon(Folder, 14);
export const OpenTopicIcon = icon(FolderOpen, 14);
export const FileIcon = icon(FileText, 14);
/** A schedule, a run of one, a timer: what goes by the clock. */
export const ClockIcon = icon(Clock, 14);
/** A session that waits, and not for the person. */
const WaitsIcon = icon(Hourglass, 14);
/** What only the person can do. */
export const PersonIcon = icon(User, 14);
export const ConnectorsIcon = icon(Plug, 14);
export const SearchIcon = icon(Search, 14);

/** On a message: an answer to it, back to it, the same once more, its text. */
export const ReplyIcon = icon(Reply, 14);
export const BackIcon = icon(History, 14);
export const RetryIcon = icon(RotateCw, 14);
export const CopyIcon = icon(Copy, 14);

export const PlusIcon = icon(Plus, 16);
export const DotsIcon = icon(Ellipsis, 16);
export const CloseIcon = icon(X, 16);
/** Takes a message of the person's into the box again. */
export const EditIcon = icon(Pencil, 16);
export const SaveIcon = icon(Download, 16);
export const ExpandIcon = icon(Maximize2, 16);
export const FoldAllIcon = icon(ListChevronsDownUp, 16);
export const UnfoldAllIcon = icon(ListChevronsUpDown, 16);
export const PanelIcon = icon(PanelRight, 16);
export const ThemeIcon = icon(Contrast, 16);
export const ClaudeIcon = icon(SquareTerminal, 16);

export const CheckIcon = icon(Check, 12);
/** Leads out of mag: to a page in the browser, to a file in its app. */
export const OutIcon = icon(ArrowUpRight, 12);
/** A button that opens a menu. */
export const CaretIcon = icon(ChevronDown, 12);
/** What opens in its place: it points down inside of something `.open`. */
export const ChevronIcon = icon(ChevronRight, 12);

// On the round button the line is heavier, as it stands on a filled ground.
export const SendIcon: React.FC = () => <ArrowUp className="ic" size={16} strokeWidth={2} absoluteStrokeWidth aria-hidden />;
export const StopIcon: React.FC = () => <Square className="ic" size={12} fill="currentColor" aria-hidden />;

export const MARK_TITLES: Readonly<Record<Mark, string>> = {
  needs: "Needs you",
  working: "Working",
  failed: "Stopped before it was done",
  unread: "Not read yet",
  waits: "Waits, and not for you: it goes on by itself",
  done: "Done",
  quiet: "",
};

/** `title`: what this mark is of here, where a list has no room to say it. */
export const Dot: React.FC<{ readonly mark: Mark; readonly title?: string; readonly ringed?: boolean }> = props => (
  <span className={`dot ${props.mark}${props.ringed ? " ringed" : ""}`} title={props.title || MARK_TITLES[props.mark] || undefined}>
    {props.mark === "waits" ? <WaitsIcon /> : props.mark === "done" ? <CheckIcon /> : null}
  </span>
);

/** The mark of a session in a list; one that waits says for what. An answer that was not read stands inside the ring of work while an agent of the session is still at it. */
export const SessionDot: React.FC<{ readonly session: Session; readonly viewed?: boolean }> = (props) => {
  const mark = markOf(props.session, props.viewed);
  const ringed = mark === "unread" && isWorking(props.session);
  const waits = mark === "waits" ? waitsIn(props.session).map(wait => waitWords(wait)).join("\n") : undefined;
  return <Dot mark={mark} ringed={ringed} title={ringed ? "Not read yet, and an agent it sent still works" : waits} />;
};

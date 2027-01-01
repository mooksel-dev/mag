import React from "react";
import type { ChatItem } from "../../shared/transcript.ts";
import type { Session } from "../../shared/types.ts";
import { cancelAim, setAim, useAim, type Aim } from "./drafts.ts";
import { BackIcon, CheckIcon, CloseIcon, CopyIcon, EditIcon, ReplyIcon, RetryIcon } from "./icons.tsx";

// What one can do with a message in the chat: answer it, say one's own in other words or once more, go back to an
// answer, copy it.
// The buttons show under the pointer. What the message being written then is to that one stands in the box above it.
// Nothing happens in the session before that message is sent.

/** What the chat offers on its messages; none where it is only looked at. */
export type Talk = {
  readonly session: string;
  /** The items one can go back to, each with the first message that leaves the conversation then. */
  readonly places: ReadonlyMap<string, string>;
  onReply(text: string): void;
  onEdit(text: string, message: string): void;
  onBack(message: string): void;
  /** The person's last message, when it can be said once more in its own place; "" for none. */
  readonly last: string;
  onRetry(text: string, message: string): void;
  /** Of a last turn the usage limit broke off: when it goes on by itself, or why it does not, and until when the limit stands. */
  readonly limit: Pick<Session, "goesOn" | "leftAtLimit" | "failed" | "refusedUntil" | "info">;
  /** It is not to go on by itself. */
  onDont(): void;
  onTerminal(): void;
  /** Asks Claude to try again after an error that ended its turn; not there while it would not be heard. */
  onAgain?(): void;
  /** The message the quoted words in this one are from; "" for none. */
  quoted(quote: string, item: string): string;
  onGo(item: string): void;
};

export const TalkContext = React.createContext<Talk | null>(null);

const COPIED_MS = 1500;

/** What of the message the person has marked; "" for nothing. */
const markedIn = (message: Element | null): string => {
  const selection = window.getSelection();
  return message && selection && !selection.isCollapsed && message.contains(selection.anchorNode) && message.contains(selection.focusNode) ? selection.toString() : "";
};

const CopyButton: React.FC<{ readonly text: string }> = (props) => {
  const [copied, setCopied] = React.useState(false);
  React.useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const label = copied ? "Copied" : "Copy";
  return (
    <button title={label} aria-label={label} onClick={() => void navigator.clipboard.writeText(props.text).then(() => setCopied(true))}>
      {copied ? <CheckIcon /> : <CopyIcon />}
    </button>
  );
};

type ActsProps = {
  readonly item: Extract<ChatItem, { readonly kind: "user" | "assistant" }>;
  /** Its words as the chat shows them. */
  readonly text: string;
  /** The person wrote it, not an agent or mag. */
  readonly mine?: boolean;
};

export const Acts: React.FC<ActsProps> = ({ item, text, mine }) => {
  const talk = React.useContext(TalkContext);
  if (!talk) return null;
  const message = talk.places.get(item.id);
  return (
    // Pressed, a button leaves what is marked as it is.
    <span className="msg-acts" onMouseDown={e => e.preventDefault()}>
      <button title="Reply" aria-label="Reply" onClick={e => talk.onReply(markedIn(e.currentTarget.closest("[data-item]")) || text || item.text)}>
        <ReplyIcon />
      </button>
      {mine && message
        ? (
            <button title="Edit" aria-label="Edit" onClick={() => talk.onEdit(item.text, message)}>
              <EditIcon size={14} />
            </button>
          )
        : null}
      {mine && message && talk.last === item.id
        ? (
            <button title="Send it again: the answer to it leaves the chat" aria-label="Retry" onClick={() => talk.onRetry(item.text, message)}>
              <RetryIcon />
            </button>
          )
        : null}
      {item.kind === "assistant" && message
        ? (
            <button title="Go back to here" aria-label="Go back to here" onClick={() => talk.onBack(message)}>
              <BackIcon />
            </button>
          )
        : null}
      {text ? <CopyButton text={text} /> : null}
    </span>
  );
};

const wordsOf = (aim: Aim): React.ReactNode => {
  if (aim.kind === "reply") {
    return (
      <>
        <b>Reply to</b>
        {" "}
        {aim.quote}
      </>
    );
  }
  return (
    <>
      <b>{aim.kind === "edit" ? "Editing your message" : "Going back to this answer"}</b>
      {" "}
      What came after it leaves the chat when you send
    </>
  );
};

/** In the box, above what is being written: what that is to an earlier message. */
export const AimLine: React.FC<{ readonly draftKey: string; readonly hasFiles: boolean }> = ({ draftKey, hasFiles }) => {
  const aim = useAim(draftKey);
  if (!aim) return null;
  const off = aim.kind === "reply" ? "Do not reply to it" : "Leave the chat as it is";
  return (
    <div className="aim">
      <div>
        {aim.kind === "reply" ? <ReplyIcon /> : aim.kind === "edit" ? <EditIcon size={14} /> : <BackIcon />}
        <span title={aim.kind === "reply" ? aim.quote : undefined}>{wordsOf(aim)}</span>
        <button title={`${off}  esc`} aria-label={off} onClick={() => cancelAim(draftKey)}>
          <CloseIcon size={12} />
        </button>
      </div>
      {aim.kind !== "reply" && hasFiles
        ? (
            <label title="As they were then. Only what Claude changed with its own tools: what a command changed stays.">
              <input type="checkbox" checked={aim.files} onChange={e => setAim(draftKey, { ...aim, files: e.target.checked })} />
              Put the files back too
            </label>
          )
        : null}
      {aim.kind !== "reply" && aim.why ? <p>{aim.why}</p> : null}
    </div>
  );
};

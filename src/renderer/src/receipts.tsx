import React from "react";
import { api } from "../../preload/api.ts";
import { flatten } from "../../shared/tree.ts";
import type { BriefNote, Receipt, Topic } from "../../shared/types.ts";
import { Around } from "./around.ts";
import { readAgain } from "./read-again.ts";
import { reasonOf } from "./reason.ts";
import type { FileHow } from "./file-acts.ts";

// Under the person's message: what mag wrote down from it, in the words it was written with, and what became of it since.
// It asks nothing: a wrong one is changed or taken back right here.

const DONE: Readonly<Record<Receipt["kind"], string>> = { force: "Recorded", dropped: "Turned down", leaning: "Leaning" };

const LATER: Readonly<Record<Exclude<Receipt["state"], "there">, string>> = {
  amended: "changed in a part by a later one",
  edited: "changed by hand since",
  replaced: "replaced later",
  gone: "not in the file any more",
  undone: "taken back",
  unreadable: "its file cannot be read now",
};

type LeadProps = { readonly title?: string; readonly open?: boolean; onOpen(): void; readonly children: React.ReactNode };

/** Words that open something. No <button>: that is a box of its own, and a long decision would not flow with the rest of the line. */
const Lead: React.FC<LeadProps> = props => (
  <span
    className="lead"
    role="button"
    tabIndex={0}
    title={props.title}
    aria-expanded={props.open}
    onClick={props.onOpen}
    onKeyDown={(e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      props.onOpen();
    }}
  >
    {props.children}
  </span>
);

type ReceiptViewProps = {
  readonly receipt: Receipt;
  /** The topic of the session it is shown in. */
  readonly topic: string;
  readonly tree: Topic;
  onFile(path: string, how?: FileHow): void;
};

const ReceiptView: React.FC<ReceiptViewProps> = (props) => {
  const { receipt } = props;
  const [editing, setEditing] = React.useState(false);
  const [failure, setFailure] = React.useState("");
  const run = async (work: Promise<void>) => {
    setFailure("");
    try {
      await work;
      setEditing(false);
    } catch (e) {
      setFailure(reasonOf(e));
    }
    readAgain();
  };
  if (editing) {
    return <ReceiptForm {...props} failure={failure} onCancel={() => setEditing(false)} onSave={(words, topic) => void run(api().invoke("decision:edit", receipt.change, words, topic))} />;
  }
  const stands = receipt.state === "there" || receipt.state === "amended" || receipt.state === "edited";
  return (
    <div className={`receipt ${stands || receipt.state === "unreadable" ? "" : "past"}`}>
      <p>
        <b>{DONE[receipt.kind]}</b>
        {receipt.mine ? <span className="in" title="Claude decided this itself; your word goes before it">by Claude</span> : null}
        {receipt.topic === props.topic
          ? null
          : (
              <span className="in">
                in
                {" "}
                {receipt.title}
              </span>
            )}
        <Lead title={`${receipt.text.replace(/\*\*/g, "")}\n\nOpen the file`} onOpen={() => props.onFile(receipt.file)}>
          {receipt.lead}
        </Lead>
      </p>
      {receipt.replaced.length > 0
        ? (
            <p className="old">
              instead of:
              {" "}
              {receipt.replaced.join(" ")}
            </p>
          )
        : null}
      {receipt.amended.map(a => (
        <p key={a.now} className="old" title={`Before: ${a.before}\n\nNow: ${a.now}`}>
          also changed
          {a.topic === props.topic ? "" : ` in ${a.title}`}
          :
          {" "}
          {a.lead}
        </p>
      ))}
      {receipt.against.map(a => (
        <p key={a.lead} className="old">
          only here; elsewhere “
          {a.lead}
          ” holds, from
          {" "}
          {a.title}
        </p>
      ))}
      {receipt.choice
        ? (
            <p className="acts pick">
              <button className="link" title="It stays an exception of this topic" onClick={() => void run(api().invoke("decision:only-here", receipt.change))}>
                Only here
              </button>
              <button className="link" title={`It takes the place of “${receipt.against[0]?.lead ?? ""}”, for every topic under ${receipt.against[0]?.title ?? "it"}`} onClick={() => void run(api().invoke("decision:everywhere", receipt.change))}>
                Everywhere
              </button>
            </p>
          )
        : null}
      <p className="acts">
        {receipt.state === "there" ? null : <span title={receipt.now ? receipt.words : undefined}>{receipt.now ? `reads now: ${receipt.now}` : LATER[receipt.state]}</span>}
        {stands
          ? (
              <button className="link" onClick={() => setEditing(true)}>
                Change
              </button>
            )
          : null}
        {receipt.state === "there"
          ? (
              <button
                className="link"
                title={receipt.replaced.length + receipt.amended.length > 0 ? "Takes it out of the file; what it replaced or changed is as before" : "Takes it out of the file"}
                onClick={() => void run(api().invoke("decision:undo", receipt.change))}
              >
                Undo
              </button>
            )
          : null}
      </p>
      {failure ? <p className="bad">{failure}</p> : null}
    </div>
  );
};

type ReceiptFormProps = ReceiptViewProps & {
  readonly failure: string;
  onSave(words: string, topic: string): void;
  onCancel(): void;
};

const ReceiptForm: React.FC<ReceiptFormProps> = (props) => {
  const [words, setWords] = React.useState(props.receipt.words);
  const [topic, setTopic] = React.useState(props.receipt.topic);
  const save = () => words.trim() && props.onSave(words, topic);
  return (
    <div className="receipt form">
      <textarea
        autoFocus
        value={words}
        aria-label="The decision"
        onChange={e => setWords(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            e.stopPropagation();
            props.onCancel();
          }
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            save();
          }
        }}
      />
      <div className="line">
        <label>
          Holds in
          <select value={topic} onChange={e => setTopic(e.target.value)}>
            {flatten(props.tree).map(t => (
              <option key={t.path} value={t.path}>
                {"  ".repeat(t.path === "" ? 0 : t.path.split("/").length)}
                {t.title}
              </option>
            ))}
          </select>
        </label>
        <span className="sp" />
        <button className="btn quiet" onClick={props.onCancel}>
          Cancel
        </button>
        <button className="btn primary" disabled={!words.trim()} onClick={save}>
          Save
        </button>
      </div>
      {props.failure ? <p className="bad">{props.failure}</p> : null}
    </div>
  );
};

/** What changed in a description or a state, in a few words. */
const changedIn = ({ what, came, gone, state }: BriefNote): string => {
  const lines = [came.length > 0 ? `${came.length} new` : "", gone.length > 0 ? `${gone.length} gone` : ""].filter(Boolean).join(", ");
  if (lines) return `${lines} of its lines`;
  if (what === "description") return "its summary changed";
  return state === "there" ? "its lines moved" : "written anew";
};

/** What the topic says of itself or of where its work stands, rewritten: a line, and what came and went when it is asked for. */
const BriefView: React.FC<{ readonly note: BriefNote; readonly topic: string; onFile(path: string, how?: FileHow): void }> = (props) => {
  const { note } = props;
  const [open, setOpen] = React.useState(false);
  const [failure, setFailure] = React.useState("");
  const undo = async () => {
    try {
      await api().invoke("brief:undo", note.change);
    } catch (e) {
      setFailure(reasonOf(e));
    }
    readAgain();
  };
  return (
    <div className={`receipt ${note.state === "undone" ? "past" : ""}`}>
      <p>
        <b>{note.what === "state" ? "State" : "Description"}</b>
        {note.topic === props.topic
          ? null
          : (
              <span className="in">
                of
                {" "}
                {note.title}
              </span>
            )}
        <Lead open={open} onOpen={() => setOpen(!open)}>
          {changedIn(note)}
        </Lead>
      </p>
      {open
        ? (
            <div className="lines">
              {note.gone.map((l, i) => (
                <p key={`-${i}`} className="old">
                  <s>{l}</s>
                </p>
              ))}
              {note.came.map((l, i) => (
                <p key={`+${i}`}>{l}</p>
              ))}
            </div>
          )
        : null}
      <p className="acts">
        {note.state === "there" ? null : <span>{note.state === "undone" ? "taken back" : "changed again since"}</span>}
        <button className="link" onClick={() => props.onFile(note.file)}>
          Open
        </button>
        {note.state === "there"
          ? (
              <button className="link" title={`The ${note.what} is as it was before`} onClick={() => void undo()}>
                Undo
              </button>
            )
          : null}
      </p>
      {failure ? <p className="bad">{failure}</p> : null}
    </div>
  );
};

/** The sessions an agent started on the words of this message, each a way in. */
const StartedFrom: React.FC<{ readonly started: readonly string[]; onSession?(id: string): void }> = ({ started, onSession }) => {
  const { sessions } = React.useContext(Around);
  const found = sessions.filter(s => started.includes(s.id));
  if (found.length === 0) return null;
  return (
    <div className="receipt">
      <p>
        <b>Started from this:</b>
        {found.map(s => (
          <Lead key={s.id} title="Open the session" onOpen={() => onSession?.(s.id)}>
            {s.name}
          </Lead>
        ))}
      </p>
    </div>
  );
};

type ReceiptsProps = {
  readonly receipts: readonly Receipt[];
  readonly briefs: readonly BriefNote[];
  readonly started: readonly string[];
  readonly topic: string;
  readonly tree: Topic;
  onFile(path: string, how?: FileHow): void;
  onSession?(id: string): void;
};

export const Receipts: React.FC<ReceiptsProps> = props =>
  props.receipts.length + props.briefs.length + props.started.length === 0
    ? null
    : (
        <div className="receipts">
          {props.receipts.map(r => (
            <ReceiptView key={r.change} receipt={r} topic={props.topic} tree={props.tree} onFile={props.onFile} />
          ))}
          {props.briefs.map(b => (
            <BriefView key={b.change} note={b} topic={props.topic} onFile={props.onFile} />
          ))}
          {props.started.length > 0 ? <StartedFrom started={props.started} onSession={props.onSession} /> : null}
        </div>
      );

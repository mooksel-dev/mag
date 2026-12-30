import React from "react";
import { contextUsed } from "../../shared/context-used.ts";
import { EMPTY_INFO, modeLabel, tokensLabel, whyItRunsSo } from "../../shared/session-info.ts";
import type { Catalog, Chat, PermissionMode, Picked, Repick, Session } from "../../shared/types.ts";
import { Default, ModelAndEffort, nameOfModel, SessionModel, type Unpicked } from "./model-chips.tsx";
import { Pick, Popover } from "./popover.tsx";

// Model, effort, permission mode and context, under the composer. In a session a pick is shown at once and goes to it as
// the terminal would do it: /model and /effort typed in, Shift+Tab pressed for the mode; from then on what is shown is
// what its hooks and its terminal say. One without a process gets it with its next start. For a new session the picks go
// on its command line. What is not picked for it is shown as it will be: as the session it is started from runs, or as
// the topic and the topics above it have it; Claude Code's own default is what none of them says.

const MODES: readonly PermissionMode[] = ["default", "acceptEdits", "plan", "auto"];

const MODE_NOTES: Readonly<Record<PermissionMode, string>> = {
  default: "Ask before edits and commands",
  acceptEdits: "Edit files without asking",
  plan: "Read and plan, change nothing",
  auto: "Decide on its own, ask when unsure",
  bypassPermissions: "Never ask",
};

const MODE_CLASS: Readonly<Record<PermissionMode, string>> = {
  default: "ask",
  acceptEdits: "edits",
  plan: "plan",
  auto: "auto",
  bypassPermissions: "bypass",
};

type ModeChipProps = {
  readonly mode: PermissionMode | "";
  readonly disabled?: boolean;
  readonly note?: string;
  /** For a new session: the list begins with Default. */
  readonly unpicked?: Unpicked;
  onMode(value: PermissionMode): void;
};

const ModeChip: React.FC<ModeChipProps> = ({ mode, unpicked, ...props }) => {
  // A mode outside the list is shown for a session that has it. A new one is not given it from here.
  const modes = !unpicked && mode && !MODES.includes(mode) ? [...MODES, mode] : MODES;
  return (
    <Popover
      className={`chip ${mode ? MODE_CLASS[mode] : ""}`}
      title={props.disabled ? "Permissions: can be switched while the session runs and asks nothing" : "Permissions"}
      caret
      disabled={props.disabled}
      face={mode ? modeLabel(mode) : "Default permissions"}
    >
      {close => (
        <>
          <h6>Permissions</h6>
          <Default to={unpicked} close={close} />
          {modes.map(m => (
            <Pick
              key={m}
              on={!unpicked?.on && m === mode}
              label={modeLabel(m)}
              note={MODE_NOTES[m]}
              onPick={() => {
                close();
                props.onMode(m);
              }}
            />
          ))}
          {props.note ? <p>{props.note}</p> : null}
        </>
      )}
    </Popover>
  );
};

/** From this share of its room the ring stands out: little room is left. No colour, as nothing here waits for the person. */
const TIGHT_SHARE = 80;
/** Less than this would not be seen. */
const DRAWN_SHARE = 3;

const Ring: React.FC<{ readonly share: number }> = props => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
    <circle cx="8" cy="8" r="6" fill="none" stroke="var(--line-2)" strokeWidth="2" />
    <circle
      cx="8"
      cy="8"
      r="6"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeDasharray={`${(Math.max(DRAWN_SHARE, props.share) / 100) * 37.7} 37.7`}
      transform="rotate(-90 8 8)"
    />
  </svg>
);

type RunBarProps = {
  readonly session: Session;
  readonly catalog: Catalog;
  readonly chat: Chat;
  onCommand(text: string): void;
  onPick(pick: Repick): void;
  onMode(mode: PermissionMode): void;
  /** Compacts the chat; null while the session is busy. */
  readonly onCompact: (() => void) | null;
};

export const RunBar: React.FC<RunBarProps> = (props) => {
  const info = props.session.info ?? EMPTY_INFO;
  const { chat } = props;
  const { status } = props.session;
  const used = contextUsed({ tokens: chat.tokens, compactsAt: chat.compactsAt, contextSize: info.contextSize });
  return (
    <>
      <SessionModel session={props.session} catalog={props.catalog} chat={chat} model={chat.model} why={whyItRunsSo(props.session)} onPick={props.onPick} />
      <ModeChip mode={info.mode} disabled={status !== "working" && status !== "your-turn"} onMode={props.onMode} />
      <span className="sp" />
      {chat.tokens > 0
        ? (
            <Popover
              className={`ring ${used && used.share >= TIGHT_SHARE ? "tight" : ""}`}
              title="Context used"
              align="right"
              face={
                used
                  ? (
                      <>
                        <Ring share={used.share} />
                        {used.share}
                        %
                      </>
                    )
                  : (
                      tokensLabel(chat.tokens)
                    )
              }
            >
              {close => (
                <>
                  <h6>
                    Context ·
                    {" "}
                    {tokensLabel(chat.tokens)}
                    {used ? `${used.compacts ? ", compacts at" : " of"} ${tokensLabel(used.end)}` : ""}
                  </h6>
                  {used
                    ? (
                        <div className="meter">
                          <i style={{ width: `${used.share}%` }} />
                        </div>
                      )
                    : null}
                  <button
                    className="pi"
                    onClick={() => {
                      close();
                      props.onCommand("/context");
                    }}
                  >
                    What fills it
                    <span className="k">/context</span>
                  </button>
                  <button
                    className="pi"
                    disabled={props.onCompact === null}
                    onClick={() => {
                      close();
                      props.onCompact?.();
                    }}
                  >
                    <span>
                      Compact
                      <small>{props.onCompact ? "Sums up what was said" : "After this turn"}</small>
                    </span>
                    <span className="k">/compact</span>
                  </button>
                </>
              )}
            </Popover>
          )
        : null}
    </>
  );
};

/** What a new session has where nothing is picked for it, and whose each of these is, in words ("As in Shop"). */
export type StartBase = { readonly picks: Picked; readonly whose: Readonly<Partial<Record<keyof Picked, string>>> };

type StartBarProps = {
  readonly catalog: Catalog;
  /** What is picked for it. */
  readonly options: Picked;
  onChange(options: Picked): void;
  /** What it starts with where nothing is picked. Left out: Claude Code's own default. */
  readonly base?: StartBase;
  /** What a pick is for. */
  readonly note: string;
};

const without = (options: Picked, key: keyof Picked): Picked => {
  const { [key]: _unpicked, ...others } = options;
  return others;
};

/** The model, effort and permission mode of a session that is not started yet: each shown as it will be. */
export const StartBar: React.FC<StartBarProps> = (props) => {
  const { options, base } = props;
  const nameOf = (value: string): string => nameOfModel(props.catalog, value);
  const has: Picked = { ...base?.picks, ...options };
  const unpicked = (key: keyof Picked, has: string | undefined): Unpicked => ({
    on: options[key] === undefined,
    note: has ? `${base?.whose[key] ?? "As it is above"}: ${has}` : "As Claude Code's settings say",
    pick() {
      props.onChange(without(options, key));
    },
  });
  return (
    <>
      <ModelAndEffort
        catalog={props.catalog}
        model={has.model}
        noModel="Default model"
        effort={has.effort ?? ""}
        modelNote={<p>{props.note}</p>}
        effortNote={props.note}
        onModel={model => props.onChange({ ...options, model: model.value })}
        onEffort={effort => props.onChange({ ...options, effort })}
        unpicked={{
          model: unpicked("model", base?.picks.model && nameOf(base.picks.model)),
          effort: unpicked("effort", base?.picks.effort),
        }}
      />
      <ModeChip
        mode={has.mode ?? ""}
        note={props.note}
        onMode={mode => props.onChange({ ...options, mode })}
        unpicked={unpicked("mode", base?.picks.mode && modeLabel(base.picks.mode))}
      />
      <span className="sp" />
    </>
  );
};

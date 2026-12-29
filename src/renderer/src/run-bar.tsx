import React from "react";
import { EMPTY_INFO, modeLabel, modelLabel, tokensLabel } from "../../shared/session-info.ts";
import type { Catalog, ModelChoice, PermissionMode, Picked, Repick, Session } from "../../shared/types.ts";
import { Pick, Popover } from "./popover.tsx";

// Model, effort, permission mode and context, under the composer. In a session a pick is shown at once and goes to it as
// the terminal would do it: /model and /effort typed in, Shift+Tab pressed for the mode; from then on what is shown is
// what its hooks and its terminal say. One without a process gets it with its next start. For a new session the picks go
// on its command line. What is not picked for it is shown as it will be: as the session it is started from runs, or as
// the topic and the topics above it have it; Claude Code's own default is what none of them says.

const ALL_EFFORTS: readonly string[] = ["low", "medium", "high", "xhigh", "max"];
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

const bare = (model: string): string => model.replace(/\[[^\]]*\]$/, "");

const PROBLEMS: Readonly<Record<NonNullable<Catalog["problem"]>, string>> = {
  missing: "Claude Code was not found on this computer: “claude” has to work in your terminal.",
  silent: "Claude Code did not say which models it has. /model in the chat still works.",
};

/** In the box of a new session: the way back from a pick, and what the session has without one. */
type Unpicked = { readonly on: boolean; readonly note: string; pick(): void };

type ChipsProps = {
  readonly models: readonly ModelChoice[];
  readonly problem: Catalog["problem"];
  /** The model it has: its efforts are the ones to pick from. */
  readonly current: ModelChoice | undefined;
  readonly modelText: string;
  readonly modelNote: string;
  readonly effort: string;
  readonly effortNote?: string;
  readonly mode: PermissionMode | "";
  readonly modeDisabled?: boolean;
  onModel(choice: ModelChoice): void;
  onEffort(value: string): void;
  onMode(value: PermissionMode): void;
  /** For a new session: each list begins with Default, and marks what it has only when that was picked for it. */
  readonly unpicked?: Readonly<Record<keyof Picked, Unpicked>>;
  readonly modeNote?: string;
};

const Default: React.FC<{ readonly to: Unpicked | undefined; close(): void }> = ({ to, close }) =>
  to
    ? (
        <Pick
          on={to.on}
          label="Default"
          note={to.note}
          onPick={() => {
            close();
            to.pick();
          }}
        />
      )
    : null;

const Chips: React.FC<ChipsProps> = (props) => {
  const efforts = props.current?.efforts.length ? props.current.efforts : ALL_EFFORTS;
  // A mode outside the list is shown for a session that has it. A new one is not given it from here.
  const modes = !props.unpicked && props.mode && !MODES.includes(props.mode) ? [...MODES, props.mode] : MODES;
  return (
    <>
      <Popover className="chip" title="Model" caret face={props.modelText}>
        {close => (
          <>
            <h6>Model</h6>
            <Default to={props.unpicked?.model} close={close} />
            {props.models.map(m => (
              <Pick
                key={m.value}
                on={!props.unpicked?.model.on && m === props.current}
                label={m.label}
                note={m.description}
                onPick={() => {
                  close();
                  props.onModel(m);
                }}
              />
            ))}
            <p>{props.problem ? PROBLEMS[props.problem] : props.models.length === 0 ? "Asking Claude Code for its models…" : props.modelNote}</p>
          </>
        )}
      </Popover>
      <Popover className="chip" title="Effort" caret face={props.effort || "Default effort"}>
        {close => (
          <>
            <h6>Effort</h6>
            <Default to={props.unpicked?.effort} close={close} />
            {efforts.map(e => (
              <Pick
                key={e}
                on={!props.unpicked?.effort.on && e === props.effort}
                label={e}
                onPick={() => {
                  close();
                  props.onEffort(e);
                }}
              />
            ))}
            {props.effortNote ? <p>{props.effortNote}</p> : null}
          </>
        )}
      </Popover>
      <Popover
        className={`chip ${props.mode ? MODE_CLASS[props.mode] : ""}`}
        title={props.modeDisabled ? "Permissions: can be switched while the session runs and asks nothing" : "Permissions"}
        caret
        disabled={props.modeDisabled}
        face={props.mode ? modeLabel(props.mode) : "Default permissions"}
      >
        {close => (
          <>
            <h6>Permissions</h6>
            <Default to={props.unpicked?.mode} close={close} />
            {modes.map(m => (
              <Pick
                key={m}
                on={!props.unpicked?.mode.on && m === props.mode}
                label={modeLabel(m)}
                note={MODE_NOTES[m]}
                onPick={() => {
                  close();
                  props.onMode(m);
                }}
              />
            ))}
            {props.modeNote ? <p>{props.modeNote}</p> : null}
          </>
        )}
      </Popover>
    </>
  );
};

/** From this share of the window the ring stands out: little room is left. No colour, as nothing here waits for the person. */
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
  /** Tokens the last request sent. */
  readonly tokens: number;
  /** The model the transcript last shows, while the hooks have not said. */
  readonly model: string;
  onCommand(text: string): void;
  onPick(pick: Repick): void;
  onMode(mode: PermissionMode): void;
  /** Compacts the chat; null while the session is busy. */
  readonly onCompact: (() => void) | null;
};

export const RunBar: React.FC<RunBarProps> = (props) => {
  const info = props.session.info ?? EMPTY_INFO;
  const model = info.model || props.model;
  const models = props.catalog.models.filter(m => m.value !== "default");
  const current = models.find(m => m.model === model) ?? models.find(m => bare(m.model) === bare(model));
  const { status } = props.session;
  const runs = status !== "closed";
  // Claude Code would ask about it first, in its terminal. A pick here is the answer, so it has to be read here.
  const again = props.tokens > 0 ? `The next answer reads the whole chat anew (${tokensLabel(props.tokens)}). ` : "";
  const share = info.contextSize > 0 ? Math.min(100, Math.round((props.tokens / info.contextSize) * 100)) : null;
  return (
    <>
      <Chips
        models={models}
        problem={props.catalog.problem}
        current={current}
        modelText={model ? modelLabel(bare(model)) : "Model"}
        modelNote={again + (runs ? "Also becomes Claude Code's default for new sessions." : "For this session only.")}
        effort={info.effort}
        mode={info.mode}
        modeDisabled={status !== "working" && status !== "your-turn"}
        onModel={model => props.onPick({ model })}
        onEffort={effort => props.onPick({ effort })}
        onMode={props.onMode}
      />
      <span className="sp" />
      {props.tokens > 0
        ? (
            <Popover
              className={`ring ${share !== null && share >= TIGHT_SHARE ? "tight" : ""}`}
              title="Context used"
              align="right"
              face={
                share === null
                  ? (
                      tokensLabel(props.tokens)
                    )
                  : (
                      <>
                        <Ring share={share} />
                        {share}
                        %
                      </>
                    )
              }
            >
              {close => (
                <>
                  <h6>
                    Context ·
                    {" "}
                    {tokensLabel(props.tokens)}
                    {info.contextSize > 0 ? ` of ${tokensLabel(info.contextSize)}` : ""}
                  </h6>
                  {share === null
                    ? null
                    : (
                        <div className="meter">
                          <i style={{ width: `${share}%` }} />
                        </div>
                      )}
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
  const models = props.catalog.models.filter(m => m.value !== "default");
  // A topic keeps a model as /model takes it; a session says the one it runs with in full.
  const choiceOf = (value: string | undefined) => (value ? models.find(m => m.value === value) ?? models.find(m => bare(m.model) === bare(value)) : undefined);
  const nameOf = (value: string): string => modelLabel(bare(choiceOf(value)?.model ?? value));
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
      <Chips
        models={models}
        problem={props.catalog.problem}
        current={choiceOf(has.model)}
        modelText={has.model ? nameOf(has.model) : "Default model"}
        modelNote={props.note}
        effort={has.effort ?? ""}
        effortNote={props.note}
        mode={has.mode ?? ""}
        modeNote={props.note}
        onModel={model => props.onChange({ ...options, model: model.value })}
        onEffort={effort => props.onChange({ ...options, effort })}
        onMode={mode => props.onChange({ ...options, mode })}
        unpicked={{
          model: unpicked("model", base?.picks.model && nameOf(base.picks.model)),
          effort: unpicked("effort", base?.picks.effort),
          mode: unpicked("mode", base?.picks.mode && modeLabel(base.picks.mode)),
        }}
      />
      <span className="sp" />
    </>
  );
};

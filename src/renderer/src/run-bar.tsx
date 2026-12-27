import React from "react";
import { EMPTY_INFO, modeLabel, modelLabel, tokensLabel } from "../../shared/session-info.ts";
import type { Catalog, ModelChoice, PermissionMode, Repick, Session, StartOptions } from "../../shared/types.ts";
import { Pick, Popover } from "./popover.tsx";

// Model, effort, permission mode and context, under the composer. In a session a pick is shown at once and goes to it as
// the terminal would do it: /model and /effort typed in, Shift+Tab pressed for the mode; from then on what is shown is
// what its hooks and its terminal say. One without a process gets it with its next start. For a new session the picks go
// on its command line, and what is not picked stays Claude Code's default; its topic keeps the permission mode for the
// next one.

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

type ChipsProps = {
  readonly models: readonly ModelChoice[];
  readonly problem: Catalog["problem"];
  readonly current: ModelChoice | undefined;
  readonly modelText: string;
  readonly modelNote: string;
  readonly effort: string;
  readonly mode: PermissionMode | "";
  readonly modeDisabled?: boolean;
  onModel(choice: ModelChoice): void;
  onEffort(value: string): void;
  onMode(value: PermissionMode): void;
  /** For a new session: back to what Claude Code's own settings say. */
  onDefaultMode?(): void;
  readonly modeNote?: string;
};

const Chips: React.FC<ChipsProps> = (props) => {
  const efforts = props.current?.efforts.length ? props.current.efforts : ALL_EFFORTS;
  const modes = props.mode && !MODES.includes(props.mode) ? [...MODES, props.mode] : MODES;
  return (
    <>
      <Popover className="chip" title="Model" caret face={props.modelText}>
        {close => (
          <>
            <h6>Model</h6>
            {props.models.map(m => (
              <Pick
                key={m.value}
                on={m === props.current}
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
            {efforts.map(e => (
              <Pick
                key={e}
                on={e === props.effort}
                label={e}
                onPick={() => {
                  close();
                  props.onEffort(e);
                }}
              />
            ))}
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
            {props.onDefaultMode
              ? (
                  <Pick
                    on={props.mode === ""}
                    label="Default"
                    note="As Claude Code's settings say"
                    onPick={() => {
                      close();
                      props.onDefaultMode?.();
                    }}
                  />
                )
              : null}
            {modes.map(m => (
              <Pick
                key={m}
                on={m === props.mode}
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

type StartBarProps = {
  readonly catalog: Catalog;
  readonly options: StartOptions;
  onChange(options: StartOptions): void;
  /** What the picks are for, when not for one new session of a topic. */
  readonly notes?: { readonly model: string; readonly mode: string };
};

export const StartBar: React.FC<StartBarProps> = (props) => {
  const standard = props.catalog.models.find(m => m.value === "default");
  const models = props.catalog.models.filter(m => m.value !== "default");
  const picked = models.find(m => m.value === props.options.model);
  return (
    <>
      <Chips
        models={models}
        problem={props.catalog.problem}
        current={picked}
        modelText={picked ? modelLabel(bare(picked.model)) : standard?.model && standard.model !== "default" ? modelLabel(bare(standard.model)) : "Default model"}
        modelNote={props.notes?.model ?? "For this session only."}
        effort={props.options.effort ?? ""}
        mode={props.options.mode ?? ""}
        onModel={model => props.onChange({ ...props.options, model: model.value })}
        onEffort={effort => props.onChange({ ...props.options, effort })}
        onMode={mode => props.onChange({ ...props.options, mode })}
        onDefaultMode={() => props.onChange({ ...props.options, mode: undefined })}
        modeNote={props.notes?.mode ?? "Kept for this topic's next sessions."}
      />
      <span className="sp" />
    </>
  );
};

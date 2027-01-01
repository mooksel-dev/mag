import React from "react";
import { api } from "../../preload/api.ts";
import { isGoing, noteLabel, runName, runsOf, timesLabel } from "../../shared/schedule.ts";
import { standingLines, waitsIn, waitsWith, whyStopped } from "../../shared/results.ts";
import { briefWait, markOf } from "../../shared/status.ts";
import { clock, dayLabel, timeOf } from "../../shared/time.ts";
import { findTopic } from "../../shared/tree.ts";
import type { Schedule, ScheduleDraft, Session, StartOptions, Topic } from "../../shared/types.ts";
import { DAY_NAMES, draftOf, HOUR_STEPS, nextTimes, parseWhen, textOf, WEEK, whenLabel, whenProblem, type WhenDraft } from "../../shared/when.ts";
import { useCatalog } from "./catalog.ts";
import { Crumbs } from "./crumbs.tsx";
import { ClockIcon, DotsIcon, SessionDot } from "./icons.tsx";
import { StartBar } from "./run-bar.tsx";

// A schedule: the runs there were, by day, and behind a button what they do, when they start and with what. The form is
// the schedule's file; nothing is written until it is saved.

const NEXT_SHOWN = 3;
const RUNS_SHOWN = 20;

type Form = {
  readonly title: string;
  readonly when: WhenDraft;
  readonly recipe: string;
  readonly options: StartOptions;
};

/** Runs start with nobody there to allow things, so a new schedule offers the mode that decides by itself. */
const EMPTY: Form = { title: "", when: { kind: "days", days: [1, 2, 3, 4, 5], time: "09:00" }, recipe: "", options: { mode: "auto" } };

const formOf = (s: Schedule): Form => ({
  title: s.title,
  when: draftOf(s.when),
  recipe: s.recipe,
  options: { ...(s.model && { model: s.model }), ...(s.effort && { effort: s.effort }), ...(s.mode && { mode: s.mode }) },
});

const draftIn = (form: Form): ScheduleDraft => ({
  title: form.title.trim(),
  when: textOf(form.when),
  recipe: form.recipe.trim(),
  ...(form.options.model && { model: form.options.model }),
  ...(form.options.effort && { effort: form.options.effort }),
  ...(form.options.mode && { mode: form.options.mode }),
});

/** What is typed and not saved, kept while the window lives: a look at a run loses nothing. */
const UNSAVED = new Map<string, Form>();

const useForm = (key: string, saved: Form): readonly [Form, (form: Form) => void, () => void] => {
  const [form, setForm] = React.useState<Form | null>(UNSAVED.get(key) ?? null);
  const drop = () => {
    UNSAVED.delete(key);
    setForm(null);
  };
  return [
    form ?? saved,
    (next) => {
      UNSAVED.set(key, next);
      setForm(next);
    },
    drop,
  ];
};

const two = (n: number): string => String(n).padStart(2, "0");

/** An hour from now, for a field that wants a day and a time. */
const inAnHour = (): string => {
  const at = new Date(Date.now() + 3_600_000);
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:00`;
};

type Kind = WhenDraft["kind"];

const KINDS: readonly { readonly kind: Kind; readonly label: string; readonly title: string }[] = [
  { kind: "days", label: "Days", title: "At a time, on the days you pick" },
  { kind: "hours", label: "Hours", title: "Every hour, or every few" },
  { kind: "once", label: "Once", title: "One day, one time" },
  { kind: "cron", label: "Cron", title: "Anything else, as a cron line" },
  { kind: "hand", label: "By hand", title: "No times: only when you press Run now" },
];

const startOf = (kind: Kind, before: WhenDraft): WhenDraft => {
  switch (kind) {
    case "days":
      return { kind, days: [1, 2, 3, 4, 5], time: "09:00" };
    case "hours":
      return { kind, every: 1, minute: 0 };
    case "once":
      return { kind, at: inAnHour() };
    // What was picked before, to go on from.
    case "cron":
      return { kind, text: before.kind === "days" || before.kind === "hours" ? textOf(before) : "" };
    case "hand":
      return { kind };
  }
};

const WhenField: React.FC<{ readonly when: WhenDraft; readonly isOn: boolean; onChange(when: WhenDraft): void }> = (props) => {
  const { when, onChange } = props;
  const text = textOf(when);
  const problem = whenProblem(text);
  const next = problem ? [] : nextTimes(parseWhen(text), new Date(), NEXT_SHOWN);
  const blank = text === "?";
  return (
    <section className="when">
      <h3>When</h3>
      <div className="line">
        <div className="seg big">
          {KINDS.map(k => (
            <button
              key={k.kind}
              type="button"
              className={k.kind === when.kind ? "on" : ""}
              title={k.title}
              onClick={() => k.kind !== when.kind && onChange(startOf(k.kind, when))}
            >
              {k.label}
            </button>
          ))}
        </div>
      </div>
      {when.kind === "days"
        ? (
            <div className="line">
              <div className="days">
                {WEEK.map((d) => {
                  const on = when.days.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      className={on ? "on" : ""}
                      onClick={() => onChange({ ...when, days: WEEK.filter(x => (x === d ? !on : when.days.includes(x))) })}
                    >
                      {DAY_NAMES[d]}
                    </button>
                  );
                })}
              </div>
              <span>at</span>
              <input type="time" aria-label="Time" value={when.time} onChange={e => onChange({ ...when, time: e.target.value })} />
            </div>
          )
        : when.kind === "hours"
          ? (
              <div className="line">
                <select aria-label="How often" value={when.every} onChange={e => onChange({ ...when, every: Number(e.target.value) })}>
                  {HOUR_STEPS.map(n => (
                    <option key={n} value={n}>
                      {n === 1 ? "Every hour" : `Every ${n} hours`}
                    </option>
                  ))}
                </select>
                <span>at minute</span>
                <input
                  type="number"
                  aria-label="Minute"
                  min={0}
                  max={59}
                  value={when.minute}
                  onChange={e => onChange({ ...when, minute: Math.min(59, Math.max(0, Math.floor(Number(e.target.value)) || 0)) })}
                />
              </div>
            )
          : when.kind === "once"
            ? (
                <div className="line">
                  <input type="datetime-local" aria-label="Day and time" value={when.at} onChange={e => onChange({ ...when, at: e.target.value })} />
                </div>
              )
            : when.kind === "cron"
              ? (
                  <div className="line">
                    <input
                      className="cron"
                      aria-label="Cron line"
                      spellCheck={false}
                      value={when.text}
                      placeholder="0 9 1 * *"
                      onChange={e => onChange({ ...when, text: e.target.value })}
                    />
                    <span>minute, hour, day of month, month, day of week</span>
                  </div>
                )
              : null}
      {when.kind === "hand"
        ? (
            <p className="none">It runs when you press Run now, or when you ask a session to run it.</p>
          )
        : problem
          ? (
              <p className={blank ? "none" : "bad"}>{blank ? "Pick when it runs." : problem}</p>
            )
          : next.length === 0
            ? (
                <p className="bad">That time has passed.</p>
              )
            : (
                <p className="none">{timesLabel(next, props.isOn)}</p>
              )}
    </section>
  );
};

/** How it stands, in a sentence under its name. */
const standing = (s: Schedule): string => {
  if (s.problem) return `It cannot run: ${s.problem}.`;
  if (s.held) return "Its file asks for other permissions than when you turned it on, so it does not run. Look at them in its settings, and turn it on again if they are right.";
  if (!s.when) return "It runs only by hand.";
  const passed = nextTimes(parseWhen(s.when), new Date(), 1).length === 0;
  if (passed) return `${whenLabel(s.when)}: that time has passed.`;
  if (!s.on) return `${whenLabel(s.when)}, but it is off.`;
  return s.next ? `${whenLabel(s.when)}. Next run: ${clock(s.next)}, if mag is open then; a run missed while it was closed is made up once.` : `${whenLabel(s.when)}.`;
};

/** What a run came to, or why it stopped, in a line; one the person gave a name of its own says that too. */
const outcomeOf = (schedule: Schedule, run: Session, titleOf: (topic: string) => string): string => {
  const own = run.name === runName(schedule.title, new Date(run.createdAt)) ? "" : run.name;
  const said = (markOf(run) === "needs" && waitsWith(run)) || whyStopped(run, titleOf) || run.lastMessage;
  return [own, ...waitsIn(run).map(briefWait), said].filter(Boolean).join(" · ") || (isGoing(run) ? "At work" : "It said nothing");
};

/** Every run there was, the newest first. */
const Runs: React.FC<{ readonly schedule: Schedule; readonly tree: Topic; readonly sessions: readonly Session[]; onSession(id: string): void }> = (props) => {
  const [all, setAll] = React.useState(false);
  const titleOf = (path: string): string => findTopic(props.tree, path)?.title ?? path;
  const runs = runsOf(props.schedule, props.sessions);
  const shown = all ? runs : runs.slice(0, RUNS_SHOWN);
  const days = [...new Set(shown.map(r => dayLabel(r.createdAt)))];
  return (
    <section className="runs">
      {props.schedule.note ? <p className="none">{noteLabel(props.schedule.note)}</p> : null}
      {runs.length === 0 ? <p className="none">It has not run yet.</p> : null}
      {days.map(day => (
        <React.Fragment key={day}>
          <h3>{day}</h3>
          {shown
            .filter(r => dayLabel(r.createdAt) === day)
            .map((run) => {
              const own = { ...run, hidden: false };
              return (
                <button key={run.id} type="button" className={`prow ${markOf(own)}`} title={standingLines(run, titleOf).join("\n\n") || run.name} onClick={() => props.onSession(run.id)}>
                  <SessionDot session={own} />
                  <span className="x">{outcomeOf(props.schedule, run, titleOf)}</span>
                  <span className="m">
                    {run.hand ? "by hand · " : ""}
                    {timeOf(run.createdAt)}
                  </span>
                </button>
              );
            })}
        </React.Fragment>
      ))}
      {runs.length > shown.length
        ? (
            <button type="button" className="link" onClick={() => setAll(true)}>
              {runs.length - shown.length}
              {" "}
              earlier run
              {runs.length - shown.length === 1 ? "" : "s"}
            </button>
          )
        : null}
    </section>
  );
};

type SchedulePageProps = {
  /** null: a new one. */
  readonly schedule: Schedule | null;
  readonly topic: Topic;
  readonly tree: Topic;
  readonly sessions: readonly Session[];
  onTopic(path: string): void;
  onSession(id: string): void;
  onSaved(id: string): void;
  onRun(id: string): void;
  onMenu(x: number, y: number): void;
};

export const SchedulePage: React.FC<SchedulePageProps> = (props) => {
  const { schedule, topic } = props;
  const saved = schedule ? formOf(schedule) : EMPTY;
  const [form, change, drop] = useForm(schedule?.id ?? `new:${topic.path}`, saved);
  const [failure, setFailure] = React.useState("");
  const [isSetting, setIsSetting] = React.useState(schedule === null || schedule.problem !== "" || schedule.held || UNSAVED.has(schedule.id));
  const catalog = useCatalog("topic", topic.path);

  const draft = draftIn(form);
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftIn(saved));
  const whole = draft.title !== "" && draft.recipe !== "" && whenProblem(draft.when) === "";
  const alone = draft.mode === "auto" || draft.mode === "bypassPermissions";
  const going = schedule !== null && runsOf(schedule, props.sessions).some(isGoing);

  const attempt = async (act: () => Promise<unknown>) => {
    setFailure("");
    try {
      await act();
    } catch (e) {
      setFailure((e as Error).message.replace(/^Error invoking remote method '[^']*': (Error: )?/, ""));
    }
  };
  const save = (on?: boolean) =>
    attempt(async () => {
      const id = await api().invoke("schedule:save", topic.path, draft, schedule?.id, on);
      drop();
      setIsSetting(false);
      props.onSaved(id);
    });

  return (
    <div className="chat on-topic">
      <header className="head">
        <Crumbs tree={props.tree} topic={topic.path} current={schedule?.title ?? "New schedule"} onTopic={props.onTopic} />
        {schedule
          ? (
              <button
                className="iconbtn"
                title="Actions"
                aria-label="Actions"
                onClick={(e) => {
                  const box = e.currentTarget.getBoundingClientRect();
                  props.onMenu(box.right, box.bottom + 4);
                }}
              >
                <DotsIcon />
              </button>
            )
          : null}
      </header>
      <div className="scroll">
        <form
          className="tpage sched"
          onSubmit={(e) => {
            e.preventDefault();
            if (whole && dirty) void save(schedule ? undefined : true);
          }}
        >
          <header>
            <h1>
              <ClockIcon size={22} />
              <input
                autoFocus={!schedule}
                value={form.title}
                placeholder="Name the schedule"
                aria-label="Schedule name"
                spellCheck={false}
                onChange={(e) => {
                  change({ ...form, title: e.target.value });
                  setIsSetting(true);
                }}
              />
            </h1>
            <p className="brief">
              {schedule
                ? standing(schedule)
                : `At the times you pick, mag starts a new session in ${topic.title} with this as its first message. You can also just ask a session to set one up.`}
            </p>
            {schedule
              ? (
                  <div className="btns">
                    <button
                      type="button"
                      className="btn"
                      disabled={dirty || !schedule.recipe.trim()}
                      title={dirty ? "Save or discard the changes first" : going ? "A run is going already; this starts one more" : "Starts a run now, whatever its times"}
                      onClick={() => props.onRun(schedule.id)}
                    >
                      Run now
                    </button>
                    {schedule.when || schedule.held
                      ? (
                          <button
                            type="button"
                            className="btn"
                            disabled={dirty || (!schedule.on && schedule.problem !== "")}
                            onClick={() => void attempt(() => api().invoke("schedule:turn", schedule.id, !schedule.on))}
                          >
                            {schedule.on ? "Turn off" : "Turn on"}
                          </button>
                        )
                      : null}
                    <button type="button" className={`btn ${isSetting ? "on" : ""}`} aria-expanded={isSetting} disabled={dirty} onClick={() => setIsSetting(!isSetting)}>
                      Settings
                    </button>
                  </div>
                )
              : null}
            {failure ? <p className="bad">{failure}</p> : null}
          </header>
          {schedule && !isSetting && schedule.recipe ? <p className="recipe" title={schedule.recipe}>{schedule.recipe}</p> : null}
          {isSetting
            ? (
                <div className="one">
                  <section>
                    <h3>What each run does</h3>
                    <textarea
                      value={form.recipe}
                      rows={6}
                      placeholder="As you would write it to a new session. /name at the start runs a skill, a command or a saved workflow."
                      aria-label="What each run does"
                      onChange={e => change({ ...form, recipe: e.target.value })}
                    />
                  </section>
                  <WhenField when={form.when} isOn={schedule?.on ?? true} onChange={when => change({ ...form, when })} />
                  <section>
                    <h3>With</h3>
                    <div className="line with">
                      <StartBar
                        catalog={catalog}
                        options={form.options}
                        onChange={options => change({ ...form, options })}
                        note="For the runs of this schedule."
                      />
                    </div>
                    {alone ? null : <p className="none">In this mode a run stops at the first permission and waits for you.</p>}
                  </section>
                  {schedule && !dirty
                    ? null
                    : (
                        <div className="btns">
                          <button className="btn primary" disabled={!whole}>
                            {schedule || !draft.when ? "Save" : "Save and turn on"}
                          </button>
                          {schedule
                            ? (
                                <button
                                  type="button"
                                  className="btn quiet"
                                  onClick={() => {
                                    drop();
                                    setIsSetting(false);
                                  }}
                                >
                                  Discard
                                </button>
                              )
                            : draft.when
                              ? (
                                  <button type="button" className="btn quiet" disabled={!whole} onClick={() => void save(false)}>
                                    Save, but keep it off
                                  </button>
                                )
                              : null}
                        </div>
                      )}
                </div>
              )
            : null}
          {schedule ? <Runs schedule={schedule} tree={props.tree} sessions={props.sessions} onSession={props.onSession} /> : null}
        </form>
      </div>
    </div>
  );
};

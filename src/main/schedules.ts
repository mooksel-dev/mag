import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isWithin, movedPath } from "../shared/tree.ts";
import type { Schedule, ScheduleDraft } from "../shared/types.ts";
import { dueNow, nextTime, parseWhen, whenProblem } from "../shared/when.ts";
import { readSchedules, writeSchedule, type ScheduleFile } from "./schedule-files.ts";

// Runs the workspace's schedules while mag is open. What a schedule is stands in its file; that it is on stands in
// mag's own data on this computer, for two reasons. A workspace that lies on two computers would run everything twice.
// And a file is easily written, by a pull or by a session that may only edit files: it must not start a session with
// more rights than the person gave. So turning a schedule on allows the permissions its file asks for at that moment,
// and other permissions later hold it until it is turned on again.

type Entry = {
  readonly allowed: string;
  /** Its times as mag last saw them: other times count from when they were changed. */
  readonly when: string;
  /** Every time up to this one is seen to. */
  readonly done: string;
  readonly note?: string;
};

type Entries = Readonly<Record<string, Entry>>;
type State = Readonly<Record<string, Entries>>;

type SchedulesDeps = {
  readonly root: string;
  /** Where mag keeps what is on, for every workspace on this computer. */
  readonly stateFile: string;
  now(): Date;
  /** Starts a run. */
  start(schedule: Schedule): void;
  /** An earlier run still works, or waits for the person or for the end of the usage limit. */
  isGoing(id: string): boolean;
  /** That run was broken off when this time came, and goes on with its work first. */
  wasBrokenOff(id: string, at: Date): boolean;
  onChange(schedules: readonly Schedule[]): void;
};

/** What turning a schedule on allows. One that never asks is allowed only with the very recipe it had. */
const allowanceOf = (schedule: Pick<ScheduleFile, "mode" | "recipe">): string =>
  schedule.mode === "bypassPermissions"
    ? `bypassPermissions ${createHash("sha256").update(schedule.recipe).digest("hex")}`
    : schedule.mode ?? "";

const problemOf = (file: ScheduleFile): string =>
  whenProblem(file.when) || (file.recipe.trim() ? "" : "It has no recipe yet");

export type Schedules = ReturnType<typeof createSchedules>;

export const createSchedules = (deps: SchedulesDeps) => {
  /** A file that cannot be read is put aside, once, and every schedule is off until the person turns it on again. */
  const readState = (): State => {
    if (!existsSync(deps.stateFile)) return {};
    try {
      const value: unknown = JSON.parse(readFileSync(deps.stateFile, "utf8"));
      if (typeof value === "object" && value !== null && !Array.isArray(value)) return value as State;
    } catch {
      // Cut off, or changed by hand.
    }
    renameSync(deps.stateFile, `${deps.stateFile}.broken`);
    return {};
  };

  const openedAt = deps.now();

  const entries = (): Entries => readState()[deps.root] ?? {};

  const setEntry = (id: string, entry: Entry | null) => {
    const state = readState();
    const { [id]: _before, ...others } = state[deps.root] ?? {};
    const draft = `${deps.stateFile}.${process.pid}.tmp`;
    mkdirSync(dirname(deps.stateFile), { recursive: true });
    writeFileSync(draft, JSON.stringify({ ...state, [deps.root]: entry ? { ...others, [id]: entry } : others }, null, 2));
    renameSync(draft, deps.stateFile);
  };

  /** Writes what is on in this workspace, all of it at once. */
  const setEntries = (change: (entries: Entries) => Entries) => {
    const state = readState();
    const before = state[deps.root] ?? {};
    const after = change(before);
    if (JSON.stringify(after) === JSON.stringify(before)) return;
    const draft = `${deps.stateFile}.${process.pid}.tmp`;
    mkdirSync(dirname(deps.stateFile), { recursive: true });
    writeFileSync(draft, JSON.stringify({ ...state, [deps.root]: after }, null, 2));
    renameSync(draft, deps.stateFile);
  };

  const viewOf = (file: ScheduleFile, entry: Entry | undefined): Schedule => {
    const problem = problemOf(file);
    const held = entry !== undefined && entry.allowed !== allowanceOf(file);
    const on = entry !== undefined && !held;
    const next = on && !problem ? nextTime(parseWhen(file.when), deps.now()) : null;
    return { ...file, on, held, problem, next: next?.toISOString() ?? "", note: entry?.note ?? "" };
  };

  const list = (): readonly Schedule[] => {
    const on = entries();
    return readSchedules(deps.root).map(file => viewOf(file, on[file.id]));
  };

  const find = (id: string): Schedule => {
    const found = list().find(s => s.id === id);
    if (!found) throw new Error(`No schedule ${id}`);
    return found;
  };

  const publish = () => deps.onChange(list());

  const turn = (id: string, on: boolean) => {
    const schedule = find(id);
    if (on && schedule.problem) throw new Error(schedule.problem);
    setEntry(id, on ? { allowed: allowanceOf(schedule), when: schedule.when, done: deps.now().toISOString() } : null);
    publish();
  };

  const passed = (schedule: Schedule, entry: Entry): boolean => {
    const now = deps.now();
    if (entry.when !== schedule.when) {
      setEntry(schedule.id, { ...entry, when: schedule.when, done: now.toISOString() });
      return true;
    }
    const when = parseWhen(schedule.when);
    const due = dueNow(when, new Date(entry.done), now);
    if (!due) return false;
    const seen: Entry = { allowed: entry.allowed, when: entry.when, done: due.at.toISOString() };
    if (due.run && deps.isGoing(schedule.id)) {
      // Missed while mag was closed or the usage limit held, and the run that was broken off goes on: this one comes after it.
      if (due.at < openedAt || deps.wasBrokenOff(schedule.id, due.at)) return false;
      setEntry(schedule.id, { ...seen, note: `${due.at.toISOString()} skipped: the run before it was still going` });
      return true;
    }
    // Ticked off before it starts: whatever happens then, this time does not come twice.
    setEntry(schedule.id, when.kind === "once" ? null : seen);
    if (!due.run) return true;
    try {
      deps.start(schedule);
    } catch (e) {
      setEntry(schedule.id, { ...seen, note: `${due.at.toISOString()} did not start: ${(e as Error).message}` });
    }
    return true;
  };

  return {
    list,
    find,
    turn,
    publish,

    /** Starts what is due. One missed while mag was closed or the computer slept is made up once. */
    tick() {
      const on = entries();
      const moved = list().map((s) => {
        const entry = on[s.id];
        return entry !== undefined && s.on && !s.problem && passed(s, entry);
      });
      if (moved.includes(true)) publish();
    },

    /**
     * Writes a schedule. `allow`: who writes it may give it the permissions it asks for, so one that is on stays on;
     * otherwise other permissions hold it.
     */
    save(topic: string, draft: ScheduleDraft, id: string | undefined, allow: boolean): string {
      if (!draft.title.trim()) throw new Error("A schedule needs a name");
      const problem = whenProblem(draft.when);
      if (problem) throw new Error(problem);
      if (id) find(id);
      const saved = writeSchedule(deps.root, topic, draft, id);
      const entry = entries()[saved];
      if (entry && allow) setEntry(saved, { ...entry, allowed: allowanceOf(find(saved)) });
      publish();
      return saved;
    },

    /** A topic was moved, with its schedules: those that are on stay on under the ids they have now. */
    moved(from: string, to: string) {
      setEntries(entries => Object.fromEntries(Object.entries(entries).map(([id, entry]) => [movedPath(id, from, to), entry])));
      publish();
    },

    /** A topic is gone, with its schedules and those of the topics in it: none of them is on any more. */
    forgetIn(topic: string) {
      setEntries(entries => Object.fromEntries(Object.entries(entries).filter(([id]) => topic === "" || !isWithin(topic, id))));
      publish();
    },

    /** The file is gone, or about to be. */
    forget(id: string) {
      setEntry(id, null);
      publish();
    },
  };
};

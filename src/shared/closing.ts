import { needWords, openNeeds } from "./needs.ts";
import type { CutOff } from "./process-end.ts";
import { inTurn, isTimer } from "./status.ts";
import { atAbout, clock, momentOf } from "./time.ts";
import { isLive } from "./tree.ts";
import type { BackgroundTask, Session } from "./types.ts";
import { ownerOf } from "./whose.ts";

// What stops when a session is closed, or started again, in the words the person reads before it and everybody after it,
// and what goes on without it. mag knows what was going at that moment, not what became of it.

/** What a session is at; `goesOnAt`: it waits for the end of the usage limit, about then, and was to go on by itself. */
type Going = CutOff & { readonly goesOnAt?: string };

/** What a session did when its process was ended: the person closed it, or had it start again in another topic. */
export type Stopped = Going & { readonly at: string; readonly how: "closed" | "started-again" };

const WHEN: Readonly<Record<Stopped["how"], string>> = { closed: "it was closed", "started-again": "it started again" };

const KINDS: Readonly<Record<string, readonly [string, string]>> = {
  subagent: ["the agent", "agents"],
  shell: ["the command", "commands"],
  monitor: ["the monitor", "monitors"],
  timer: ["the timer", "timers"],
};
const OTHER = ["the task", "tasks"] as const;
/** So many are named of each kind. */
const NAMED_MAX = 5;

const kindOf = (task: BackgroundTask): string => (isTimer(task) ? "timer" : KINDS[task.type] ? task.type : "");

const named = (kind: string, tasks: readonly BackgroundTask[], quote: (name: string) => string): string => {
  const [one, many] = KINDS[kind] ?? OTHER;
  const names = tasks.slice(0, NAMED_MAX).map(t => quote(t.label)).join(", ");
  if (tasks.length === 1) return `${one} ${names}`;
  const more = tasks.length - NAMED_MAX;
  return `${tasks.length} ${many} (${names}${more > 0 ? ` and ${more} more` : ""})`;
};

const curly = (name: string): string => `“${name}”`;
const straight = (name: string): string => `"${name.replace(/"/g, "'")}"`;

/** "its turn, 2 agents (“Check the prices”, “Read the list”), the command “pnpm dev”"; "" for nothing. */
const goingWords = (was: Going, quote = curly, turn = "its turn"): string =>
  [
    inTurn(was) ? turn : "",
    was.goesOnAt ? `the wait for the usage limit (it was to go on by itself ${atAbout(was.goesOnAt)})` : "",
    ...[...Object.keys(KINDS), ""].map((kind) => {
      const tasks = was.background.filter(t => kindOf(t) === kind);
      return tasks.length > 0 ? named(kind, tasks, quote) : "";
    }),
  ].filter(Boolean).join(", ");

/** What stopped with its process; null when nothing did, and once it began a turn, also by a mag that knows nothing of this. */
export const stoppedIn = (session: Session): Stopped | null => {
  const { stopped } = session;
  return stopped && (session.began ?? "") <= stopped.at && goingWords(stopped) !== "" ? stopped : null;
};

/** The title of the topic it started again in, which it still goes by once it was moved on from there; "" when that one is deleted. */
export const startedAgainIn = ({ goesBy, topic }: Session, titleOf: (topic: string) => string): string => {
  const now = goesBy ? goesBy.topic : topic;
  return now === null ? "" : titleOf(now);
};

const inTopic = (title: string): string => title && ` in ${title}`;

/** At the end of its chat; "" when nothing stopped. What else ran in its turn nobody told mag. */
export const stoppedLine = (session: Session, titleOf: (topic: string) => string): string => {
  const stopped = stoppedIn(session);
  if (!stopped) return "";
  const where = stopped.how === "started-again" ? inTopic(startedAgainIn(session, titleOf)) : "";
  return `Stopped when ${WHEN[stopped.how]}${where}, ${clock(stopped.at)}: ${goingWords(stopped, curly, "its turn with all that ran in it")}.`;
};

/** The same for an agent: in a list of sessions, and for a session that goes on from this one. */
export const stoppedNote = (stopped: Stopped): string =>
  `When ${WHEN[stopped.how]}, at ${momentOf(stopped.at)}, this was still going and was stopped: ${goingWords(stopped, straight)}. How far it had got is not known${inTurn(stopped) ? ", nor what else that turn had started" : ""}.`;

/** Why it is not at work any more, in a line of a list. `topic`: the title of the one it started again in, when that is known. */
export const startedAgainWords = (topic = ""): string => `It was cut off when it started again${inTopic(topic)}`;

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** What waits for the person there and is gone with it. A question the harness asked through mag is a part of its turn. */
const unanswered = (session: Session): readonly string[] => {
  const needs = openNeeds(session).map(needWords);
  return [
    ...(session.dialog ? ["Claude Code asks you something in its terminal: that goes unanswered."] : []),
    ...(needs.length > 0 ? [`You have not answered what it proposed: ${needs.join(" ")} That goes with it.`] : []),
  ];
};

/**
 * What the person is told before a session is closed or deleted, a sentence each and none that is not so: what stops,
 * what goes on without it, what else stands under it. No session is counted twice.
 */
export const closingWords = (session: Session, sessions: readonly Session[], titleOf: (topic: string) => string): readonly string[] => {
  const given = session.waits ?? [];
  const under = underIt(session, sessions).length;
  return [
    ...leaving(session),
    ...(given.length > 0 ? [`${count(given.length, "session it gave work to goes", "sessions it gave work to go")} on; ${given.length === 1 ? "its report" : "their reports"} will wait on the page of ${titleOf(session.topic)}.`] : []),
    ...standAlone(under, given.length > 0),
  ];
};

/**
 * The same before it is deleted. What it had taken over goes back to the one before it, where that is still there; of
 * everything else nobody is told.
 */
export const deletingWords = (session: Session, sessions: readonly Session[], titleOf: (topic: string) => string): readonly string[] => {
  const rest = sessions.filter(s => s.id !== session.id);
  const given = session.waits ?? [];
  const taken = given.flatMap(w => rest.find(s => s.id === w.backTo) ?? []);
  const own = given.length - taken.length;
  const children = underIt(session, sessions);
  const back = children.flatMap((s) => {
    const owner = rest.find(o => o.id === ownerOf(s, rest));
    return owner && isLive(owner) && owner.topic === s.topic ? [owner] : [];
  });
  const byHeir = (heirs: readonly Session[]) => [...new Set(heirs)].map(heir => ({ heir, n: heirs.filter(h => h === heir).length }));
  return [
    ...leaving(session),
    ...(own > 0 ? [`${count(own, "session it gave work to goes", "sessions it gave work to go")} on; nobody is told what comes of it.`] : []),
    ...byHeir(taken).map(({ heir, n }) =>
      `${count(n, "session whose work it took over goes", "sessions whose work it took over go")} on; ${n === 1 ? "that report goes" : "those reports go"} back to “${heir.name}”${heir.hidden ? `, which is closed: ${n === 1 ? "it" : "they"} will wait on the page of ${titleOf(heir.topic)}` : ""}.`),
    ...byHeir(back).map(({ heir, n }) => `${count(n, "session under it goes", "sessions under it go")} back under “${heir.name}”.`),
    ...standAlone(children.length - back.length, given.length + back.length > 0),
  ];
};

/** What stops when its process ends and it goes on at once: what it proposed, its wait for the usage limit and the timers that repeat stay. */
export const restartingWords = (session: Session): readonly string[] =>
  leaving({ ...session, goesOn: undefined, needs: undefined, background: session.background?.filter(t => !t.repeats) });

const leaving = (session: Session): readonly string[] => {
  // One that is only opened to look at has no turn; one that mag has go on does what it did before.
  const status = session.onlyOpens ? "your-turn" : session.status === "starting" ? (session.ended?.was?.status ?? "starting") : session.status;
  const stops = goingWords({ status, background: session.background ?? [], ...(session.goesOn && { goesOnAt: session.goesOn.at }) });
  return [...(stops ? [`Stops: ${stops}.`] : []), ...unanswered(session)];
};

/** The open sessions that stand under it in the tree, but for those it waits for. */
const underIt = (session: Session, sessions: readonly Session[]): readonly Session[] =>
  sessions.filter(s => isLive(s) && s.topic === session.topic && ownerOf(s, sessions) === session.id && !session.waits?.some(w => w.id === s.id));

const standAlone = (n: number, isMore: boolean): readonly string[] => {
  const more = isMore ? " more" : "";
  if (n === 0) return [];
  return [n === 1 ? `1${more} session under it stays open, by itself in the tree.` : `${n}${more} sessions under it stay open, each by itself in the tree.`];
};

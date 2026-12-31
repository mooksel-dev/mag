import { stoppedIn, stoppedNote } from "../shared/closing.ts";
import { howOf } from "../shared/ends.ts";
import { sameWords } from "../shared/journal.ts";
import { isLive } from "../shared/tree.ts";
import type { HookEvent, Session, Source, SourceRef, StartedFrom, StartOptions, Takes, WorkRef } from "../shared/types.ts";
import { ownerOf } from "../shared/whose.ts";
import { reportNote, SOURCE_GONE, sourceNote, tookOverNote, type SourcePart } from "./context.ts";
import type { MemoryHub } from "./memory.ts";
import type { Sessions } from "./sessions.ts";

// A new session that goes on from another one: from a session the person closed, from a report that waits for one, or in
// the place of a coordinator they closed. Only the person's click starts it. Looking at what it would go on from changes
// nothing; what it goes on from and takes over is written with its row, and counts once its first message was taken.

type SourcesDeps = {
  readonly sessions: Pick<Sessions, "list" | "where" | "start" | "startedFrom" | "isDeleted">;
  readonly memory: Pick<MemoryHub, "ends" | "journal" | "decisions" | "tookFirst" | "lastAnswer" | "standing">;
  /** Where a new session of the topic runs. */
  cwdOf(topic: string): string;
};

export type Sources = ReturnType<typeof createSources>;

/** The session that is told: also one that is not there yet. */
type Told = Pick<Session, "id" | "topic" | "createdAt">;

const NOTHING = { children: [], work: [], reports: [] } as const;
const GONE = "What this was to go on from is not there any more: it was deleted, opened again, or told already.";

const isSameWork = (a: WorkRef, b: WorkRef): boolean => a.session === b.session && a.message === b.message;

export const createSources = (deps: SourcesDeps) => {
  const { sessions, memory } = deps;
  const { ends, decisions } = memory;
  const sessionOf = (id: string): Session | undefined => sessions.list().find(s => s.id === id);

  /** The open sessions under a coordinator in its own topic. */
  const childrenOf = (session: Session): readonly Session[] => {
    const all = sessions.list();
    return all.filter(s => isLive(s) && s.topic === session.topic && ownerOf(s, all) === session.id);
  };

  const readReport = (id: string): Source | null => {
    const waiting = ends.waitingReport(id);
    const to = waiting && sessionOf(waiting.to);
    if (!waiting || !to?.hidden) return null;
    const { end } = waiting;
    const from = sessionOf(end.session);
    return { kind: "report", session: end.session, name: from?.name ?? end.name ?? "", said: end.text, at: end.at, item: from ? ends.answerAt(end) : "", topic: to.topic, cwd: "", ...NOTHING };
  };

  const read = (from: SourceRef): Source | null => {
    if (from.kind === "report") return readReport(from.report);
    const session = sessionOf(from.session);
    if (!session?.hidden) return null;
    const answer = memory.lastAnswer(session.id);
    const { cwd } = sessions.where(session.id);
    return {
      kind: from.kind,
      session: session.id,
      name: session.name,
      said: answer?.text ?? "",
      at: answer?.at ?? session.lastActiveAt,
      item: answer?.item ?? "",
      topic: session.topic,
      cwd: cwd === deps.cwdOf(session.topic) ? "" : cwd,
      ...(from.kind === "coordinator" ? { children: childrenOf(session).map(s => s.id), ...ends.handedOut(session.id) } : NOTHING),
    };
  };

  /** What the row of a session that goes on from this says. Of what the person was shown, only what is still so. */
  const startedFrom = (from: SourceRef, source: Source, takes: Takes): StartedFrom => {
    if (from.kind === "report") {
      const end = ends.waitingReport(from.report)?.end;
      return { continues: source.session, tookWork: end?.message ? [{ session: end.session, message: end.message, report: end.id }] : [] };
    }
    const tookOver = takes.children.filter(id => source.children.includes(id));
    const tookWork = source.work.filter(w => takes.work.some(taken => isSameWork(w, taken))).map(({ session, message }) => ({ session, message }));
    return { continues: source.session, ...(from.kind === "coordinator" && { tookOver, tookWork }) };
  };

  /** Whether the two would take over some of the same. */
  const isSameTaken = (a: StartedFrom, b: StartedFrom): boolean =>
    a.tookOver?.some(id => b.tookOver?.includes(id)) === true || a.tookWork?.some(w => b.tookWork?.some(other => isSameWork(w, other))) === true;

  /** The words a session goes on from, when it is told of them. */
  const sourcePart = (session: Told, from: StartedFrom): string => {
    const { continues = "" } = from;
    const report = ends.reportAtStart(from);
    // Its words went with the session it was for: nothing else of its author stands for them.
    if (!report && from.tookWork?.some(w => w.report)) return SOURCE_GONE;
    if (report) {
      const author = sessionOf(report.session);
      const topic = author?.topic ?? report.topic ?? session.topic;
      return reportNote({
        session: report.session,
        name: author?.name ?? report.name ?? "",
        place: topic === session.topic ? "" : decisions.titleOf(topic),
        isDeleted: !author,
        asked: ends.askedOf(report),
        how: howOf(report),
        toName: sessionOf(report.to)?.name ?? "",
        said: report.text,
        at: report.at,
      });
    }
    const source = sessionOf(continues);
    if (!source) return SOURCE_GONE;
    // Opened again, it may have said more since.
    const answer = memory.lastAnswer(source.id, session.createdAt);
    const stopped = stoppedIn(source);
    return sourceNote({ session: source.id, name: source.name, said: answer?.text ?? "", at: answer?.at ?? "", stopped: stopped ? stoppedNote(stopped) : "" });
  };

  const tookOverPart = (session: Told, from: StartedFrom): string => {
    const { continues = "", tookOver = [], tookWork = [] } = from;
    // From a report it took one piece of work over, and nobody's place.
    if (!from.tookOver) return "";
    const source = sessionOf(continues);
    const { work, reports } = ends.handedOut(continues);
    const mine = [...work, ...ends.handedOut(session.id).work].filter(w => tookWork.some(taken => isSameWork(w, taken)));
    return tookOverNote({
      session: continues,
      name: source?.name ?? "a session that was deleted since",
      children: tookOver.flatMap(id => sessionOf(id) ?? []).map(s => ({ session: s.id, name: s.name, standing: memory.standing(s), said: s.lastMessage })),
      work: mine.map((w) => {
        const executor = sessionOf(w.session);
        const now = executor ? memory.standing(executor) : "deleted";
        const standing = { open: now, untaken: `not begun yet · ${now}`, waits: "done: its report comes to you in a moment", more: `told once, more to come · ${now}` }[w.state];
        return { session: w.session, name: w.name, place: w.topic === session.topic ? "" : decisions.titleOf(w.topic), asked: w.asked, standing };
      }),
      reports,
      isPart: work.some(w => !tookWork.some(taken => isSameWork(w, taken))),
    });
  };

  return {
    read,

    /** What a session started from this now would be told of it, as `part` gives it. */
    gets(from: SourceRef, takes: Takes): string {
      const source = read(from);
      if (!source) return "";
      const row = startedFrom(from, source, takes);
      const next: Told = { id: "", topic: source.topic, createdAt: new Date().toISOString() };
      return [sourcePart(next, row), tookOverPart(next, row)].filter(Boolean).join("\n\n");
    },

    /**
     * Starts a session that goes on from this. Asked for twice, by a second click, it is the one that is starting
     * already; and no second one begins on the same work while another is, whatever that one goes on from. One the person
     * closed before Claude had its message is none of them.
     */
    start(from: SourceRef, prompt: string, options: StartOptions = {}, takes: Takes = NOTHING): Session {
      const source = read(from);
      if (!source) throw new Error(GONE);
      const row = startedFrom(from, source, takes);
      const isSaid = (s: Session): boolean => sameWords(memory.journal.of(s.id).messages[0]?.text ?? "") === sameWords(prompt);
      const starting = sessions.list().filter(s => s.continues && !s.hidden && !memory.tookFirst(s.id)).map(s => ({ session: s, from: sessions.startedFrom(s.id) }));
      const same = starting.find(s => isSaid(s.session) && JSON.stringify([s.from.continues, s.from.tookOver, s.from.tookWork]) === JSON.stringify([row.continues, row.tookOver, row.tookWork]));
      if (same) return same.session;
      const other = starting.find(s => s.session.status !== "closed" && isSameTaken(s.from, row));
      if (other) throw new Error(`“${other.session.name}” is starting with this already.`);
      const { parent: _parent, fork: _fork, ...picked } = options;
      return sessions.start(source.topic, prompt, { ...(source.cwd && { cwd: source.cwd }), ...picked }, { source: row });
    },

    /**
     * What a session that goes on from another one is told of it as it starts, a part from each hook; "" for any other
     * session, and for one that is resumed with it in its conversation already.
     */
    part(id: string, name: SourcePart, event: Pick<HookEvent, "source">): string {
      const session = sessionOf(id);
      const from = session ? sessions.startedFrom(id) : {};
      if (!session || !from.continues || (event.source === "resume" && memory.tookFirst(id))) return "";
      return name === "source" ? sourcePart(session, from) : tookOverPart(session, from);
    },

    dismiss(report: string) {
      ends.dismiss(report);
    },
  };
};

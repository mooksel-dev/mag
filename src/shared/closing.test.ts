import assert from "node:assert/strict";
import { test } from "node:test";
import { closingWords, deletingWords, stoppedLine, stoppedNote } from "./closing.ts";
import { atAbout, clock } from "./time.ts";
import type { BackgroundTask, Session } from "./types.ts";

const at = (minute: number): string => new Date(Date.UTC(2030, 2, 12, 10, minute)).toISOString();
const row = (id: string, more: Partial<Session> = {}): Session =>
  ({ id, topic: "refunds", name: id, createdAt: at(1), lastActiveAt: at(1), status: "your-turn", lastMessage: "", ...more });
const task = (type: string, label: string): BackgroundTask => ({ id: label, type, label });
const AGENTS = [task("subagent", "Check the prices"), task("subagent", "Read the list")];
const SERVER = task("shell", "pnpm dev");
const titleOf = (topic: string): string => ({ refunds: "Refunds" })[topic] ?? topic;

test("before a session is closed: what stops, what goes on and where it reports, and what else stands under it, nothing twice", () => {
  const waits = ["prices", "letter", "stock"].map(id => ({ id, name: id }));
  const release = row("release", { createdAt: at(0), background: [...AGENTS, SERVER], waits });
  const others = [
    row("prices", { parent: "release", by: "release", status: "working" }),
    row("letter", { parent: "release", by: "release", status: "working" }),
    row("stock", { topic: "warehouse", status: "working" }),
    row("page", { parent: "release" }),
    row("mail", { parent: "release" }),
    row("old", { parent: "release", hidden: true }),
    row("elsewhere", { by: "release", topic: "warehouse" }),
  ];
  const words = (session: Session) => closingWords(session, [session, ...others], titleOf);
  const stops = "Stops: 2 agents (“Check the prices”, “Read the list”), the command “pnpm dev”.";
  assert.deepEqual(words(release), [stops, "3 sessions it gave work to go on; their reports will wait on the page of Refunds.", "2 more sessions under it stay open, each by itself in the tree."]);
  assert.deepEqual(deletingWords(release, [release, ...others], titleOf), [stops, "3 sessions it gave work to go on; nobody is told what comes of it.", "2 more sessions under it stay open, each by itself in the tree."]);
  // Nothing of its own stops, and still something changes.
  assert.deepEqual(words({ ...release, background: [], waits: waits.slice(0, 1) }), ["1 session it gave work to goes on; its report will wait on the page of Refunds.", "3 more sessions under it stay open, each by itself in the tree."]);
  assert.deepEqual(words({ ...release, background: [], waits: [] }), ["4 sessions under it stay open, each by itself in the tree."]);
  assert.deepEqual(closingWords(release, [release, row("page", { parent: "release" })], titleOf).at(-1), "1 more session under it stays open, by itself in the tree.");
  // Taken over, they stand under another one.
  const next = row("next", { createdAt: at(5), tookOver: ["prices", "letter", "page", "mail"], continues: "release" });
  assert.deepEqual(closingWords({ ...release, background: [], waits: [] }, [release, ...others, next], titleOf), []);
  assert.deepEqual(closingWords(row("alone"), others, titleOf), []);
});

test("what stops is named by its kind; of many the first are, and a turn is said to be one", () => {
  const stops = (more: Partial<Session>) => closingWords(row("a", more), [], titleOf)[0];
  assert.equal(stops({ status: "working" }), "Stops: its turn.");
  assert.equal(stops({ status: "needs-you", background: [AGENTS[0] ?? SERVER, { ...task("timer", "Look at the till"), next: at(9) }] }), "Stops: its turn, the agent “Check the prices”, the timer “Look at the till”.");
  assert.equal(stops({ background: [task("workflow", "Sort"), ...[1, 2, 3, 4, 5, 6, 7].map(n => task("shell", `c${n}`))] }), "Stops: 7 commands (“c1”, “c2”, “c3”, “c4”, “c5” and 2 more), the task “Sort”.");
});

test("after it was closed the chat says what was still going, and when, until it was started again, by whichever mag", () => {
  const line = (stopped: Session["stopped"], more: Partial<Session> = {}) => stoppedLine(row("a", { stopped, ...more }), titleOf);
  const closed = row("a", { hidden: true, status: "closed", began: at(1), stopped: { status: "working", background: AGENTS, at: at(5), how: "closed" } });
  assert.equal(stoppedLine(closed, titleOf), `Stopped when it was closed, ${clock(at(5))}: its turn with all that ran in it, 2 agents (“Check the prices”, “Read the list”).`);
  const server = { status: "your-turn", background: [SERVER], at: at(5), how: "closed" } as const;
  assert.equal(line(server), `Stopped when it was closed, ${clock(at(5))}: the command “pnpm dev”.`);
  // With the moment of the close, which is not that of its last answer.
  assert.equal(stoppedNote(server), "When it was closed, at 2030-03-12 10:05 UTC, this was still going and was stopped: the command \"pnpm dev\". How far it had got is not known.");
  // Its process was ended to start it again in another topic.
  const again = { ...server, how: "started-again" } as const;
  assert.equal(line(again), `Stopped when it started again in Refunds, ${clock(at(5))}: the command “pnpm dev”.`);
  // It was moved on since, and still goes by that topic; or that one is deleted.
  assert.equal(line(again, { topic: "warehouse", goesBy: { topic: "refunds", isIdle: true } }), line(again));
  assert.equal(line(again, { goesBy: { topic: null, isIdle: true } }), `Stopped when it started again, ${clock(at(5))}: the command “pnpm dev”.`);
  assert.equal(stoppedNote(again), "When it started again, at 2030-03-12 10:05 UTC, this was still going and was stopped: the command \"pnpm dev\". How far it had got is not known.");
  // A mag up to 0.4 started it and did not take this off the row.
  assert.equal(stoppedLine({ ...closed, began: at(6) }, titleOf), "");
  assert.equal(stoppedLine(row("b"), titleOf), "");
});

test("closing one that waits for the usage limit ends that wait, and says so before and after", () => {
  const goesOn = { at: at(50), after: "x", model: "", mode: "" } as const;
  const wait = `the wait for the usage limit (it was to go on by itself ${atAbout(at(50))})`;
  assert.deepEqual(closingWords(row("a", { failed: true, goesOn, background: [SERVER] }), [], titleOf), [`Stops: ${wait}, the command “pnpm dev”.`]);
  assert.equal(stoppedLine(row("a", { stopped: { status: "your-turn", background: [], goesOnAt: at(50), at: at(5), how: "closed" } }), titleOf), `Stopped when it was closed, ${clock(at(5))}: ${wait}.`);
});

test("deleting one that went on from a report: what else comes of that work goes back to the session that gave it", () => {
  const release = row("release", { createdAt: at(0), hidden: true });
  const next = row("next", { createdAt: at(5), continues: "stock", tookWork: [{ session: "stock", message: "m1", report: "e1" }], waits: [{ id: "stock", name: "stock", backTo: "release" }] });
  assert.deepEqual(deletingWords(next, [release, row("stock", { topic: "warehouse" }), next], titleOf), ["1 session whose work it took over goes on; that report goes back to “release”, which is closed: it will wait on the page of Refunds."]);
});

test("one that is only opened to look at has no turn to lose; one that starts for a message has, and one that mag has go on what it did before", () => {
  const stops = (more: Partial<Session>) => closingWords(row("a", { status: "starting", ...more }), [], titleOf);
  assert.deepEqual([stops({ onlyOpens: true }), stops({})], [[], ["Stops: its turn."]]);
  const ended = (status: Session["status"]) => ({ why: "mag", said: "", at: at(1), was: { status, background: [] } }) as const;
  assert.deepEqual([stops({ ended: ended("your-turn") }), stops({ ended: ended("working") })], [[], ["Stops: its turn."]]);
});

test("closing says what waits for the person there and goes with it", () => {
  const needs = [{ id: "n1", kind: "close", text: "Stock", target: "stock", at: at(1) }] as const;
  assert.deepEqual(closingWords(row("a", { needs }), [], titleOf), ["You have not answered what it proposed: Close “Stock”? That goes with it."]);
  assert.deepEqual(closingWords(row("a", { dialog: true }), [], titleOf), ["Claude Code asks you something in its terminal: that goes unanswered."]);
});

test("deleting one that took coordination over: its children and the reports go back to the one before it, and to nobody when that is gone", () => {
  const release = row("release", { createdAt: at(0) });
  const children = ["prices", "letter"].map(id => row(id, { parent: "release", by: "release" }));
  const next = row("next", { createdAt: at(5), continues: "release", tookOver: ["prices", "letter"], tookWork: [{ session: "stock", message: "m1" }], waits: [{ id: "stock", name: "stock", backTo: "release" }, { id: "mail", name: "mail" }] });
  const words = (first: readonly Session[]) => deletingWords(next, [...first, ...children, next], titleOf);
  const own = "1 session it gave work to goes on; nobody is told what comes of it.";
  assert.deepEqual(words([release]), [own, "1 session whose work it took over goes on; that report goes back to “release”.", "2 sessions under it go back under “release”."]);
  assert.deepEqual(words([{ ...release, hidden: true }]), [own, "1 session whose work it took over goes on; that report goes back to “release”, which is closed: it will wait on the page of Refunds.", "2 more sessions under it stay open, each by itself in the tree."]);
  assert.deepEqual(words([]), ["2 sessions it gave work to go on; nobody is told what comes of it.", "2 more sessions under it stay open, each by itself in the tree."]);
});

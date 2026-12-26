// When a schedule runs, as its file says it: a cron line in local time ("0 9 * * 1-5"), one moment
// ("2026-12-24 09:00"), or nothing, for a recipe that is only run by hand.

export type Cron = {
  readonly minutes: readonly number[];
  readonly hours: readonly number[];
  readonly days: ReadonlySet<number>;
  readonly months: ReadonlySet<number>;
  readonly weekdays: ReadonlySet<number>;
  /** Day of month and day of week are both given: then either one is enough, as cron has it. */
  readonly either: boolean;
};

export type When =
  | { readonly kind: "cron"; readonly cron: Cron }
  | { readonly kind: "once"; readonly at: Date }
  | { readonly kind: "hand" };

type Field = { readonly name: string; readonly min: number; readonly max: number; readonly names?: readonly string[]; readonly base?: number };

const MONTHS: readonly string[] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS: readonly string[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

const FIELDS: readonly Field[] = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12, names: MONTHS, base: 1 },
  { name: "day of week", min: 0, max: 7, names: WEEKDAYS, base: 0 },
];

const numberIn = (text: string, field: Field): number => {
  const named = field.names?.indexOf(text.toLowerCase()) ?? -1;
  if (named >= 0) return named + (field.base ?? 0);
  const value = /^\d+$/.test(text) ? Number(text) : NaN;
  if (!(value >= field.min && value <= field.max)) throw new Error(`"${text}" is no ${field.name} (${field.min}-${field.max})`);
  return value;
};

/** One field: "*", a number, a range "a-b", a step "*" + "/n" or "a-b/n", and lists of these. */
const parseField = (text: string, field: Field): readonly number[] => {
  const values = text.split(",").flatMap((part) => {
    const [range = "", stepText, ...more] = part.split("/");
    const step = stepText === undefined ? 1 : Number(stepText);
    if (more.length > 0 || !Number.isInteger(step) || step < 1) throw new Error(`"${part}" is no ${field.name}`);
    const [from = "", to, ...rest] = range.split("-");
    if (rest.length > 0) throw new Error(`"${range}" is no range`);
    const low = range === "*" ? field.min : numberIn(from, field);
    // "5/15" goes from 5 to the end.
    const high = range === "*" ? field.max : to !== undefined ? numberIn(to, field) : stepText === undefined ? low : field.max;
    if (low > high) throw new Error(`The range ${range} goes backwards`);
    return Array.from({ length: Math.floor((high - low) / step) + 1 }, (_, i) => low + i * step);
  });
  return [...new Set(values)].sort((a, b) => a - b);
};

/** Reads a cron line; throws with what is wrong in it. */
export const parseCron = (text: string): Cron => {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error("A cron line has five fields: minute, hour, day of month, month, day of week");
  const [minutes = [], hours = [], days = [], months = [], weekdays = []] = parts.map((p, i) => parseField(p, FIELDS[i] as Field));
  return {
    minutes,
    hours,
    days: new Set(days),
    months: new Set(months),
    // 7 is Sunday too.
    weekdays: new Set(weekdays.map(d => d % 7)),
    either: parts[2] !== "*" && parts[4] !== "*",
  };
};

const MOMENT = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})$/;

/** Reads when a schedule runs; throws with what is wrong in it. */
export const parseWhen = (text: string): When => {
  const trimmed = text.trim();
  if (!trimmed) return { kind: "hand" };
  const moment = MOMENT.exec(trimmed);
  if (!moment) return { kind: "cron", cron: parseCron(trimmed) };
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0] = moment.slice(1).map(Number);
  const at = new Date(year, month - 1, day, hour, minute);
  if (at.getMonth() !== month - 1 || at.getDate() !== day || hour > 23 || minute > 59) throw new Error(`There is no ${trimmed}`);
  return { kind: "once", at };
};

/** What is wrong with it; "" when nothing is. */
export const whenProblem = (text: string): string => {
  try {
    parseWhen(text);
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};

const onDay = (cron: Cron, day: Date): boolean => {
  if (!cron.months.has(day.getMonth() + 1)) return false;
  const date = cron.days.has(day.getDate());
  const weekday = cron.weekdays.has(day.getDay());
  return cron.either ? date || weekday : date && weekday;
};

/** Every time on that day, in order. An hour the clocks skip gives the hour after it. */
const timesOn = (cron: Cron, day: Date): readonly Date[] =>
  onDay(cron, day)
    ? cron.hours.flatMap(h => cron.minutes.map(m => new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m)))
    : [];

/** Long enough for a 29 February. */
const HORIZON_DAYS = 366 * 8;

const dayAfter = (from: Date, days: number): Date => new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);

/** The first time after `from`; null when there is none. */
export const nextTime = (when: When, from: Date): Date | null => {
  if (when.kind === "hand") return null;
  if (when.kind === "once") return when.at > from ? when.at : null;
  for (let i = 0; i <= HORIZON_DAYS; i++) {
    const found = timesOn(when.cron, dayAfter(from, i)).find(t => t > from);
    if (found) return found;
  }
  return null;
};

/** The last time that is not after `to`; null when there is none. */
export const lastTime = (when: When, to: Date): Date | null => {
  if (when.kind === "hand") return null;
  if (when.kind === "once") return when.at <= to ? when.at : null;
  for (let i = 0; i <= HORIZON_DAYS; i++) {
    const found = timesOn(when.cron, dayAfter(to, -i)).filter(t => t <= to).at(-1);
    if (found) return found;
  }
  return null;
};

export const nextTimes = (when: When, from: Date, count: number): readonly Date[] => {
  const times: Date[] = [];
  for (let at = nextTime(when, from); at && times.length < count; at = nextTime(when, at)) times.push(at);
  return times;
};

/** Later than this, the time was missed: the computer slept or mag was closed. */
const LATE_MS = 5 * 60_000;
/** A missed run is not made up when the next one comes this soon. */
const SOON_MS = 60 * 60_000;

/**
 * What is due now, when everything up to `done` was seen to: the last time since then, however many went by. `run` is
 * false for one that is only to be ticked off.
 */
export const dueNow = (when: When, done: Date, now: Date): { readonly at: Date; readonly run: boolean } | null => {
  const at = lastTime(when, now);
  if (!at || at <= done) return null;
  const next = nextTime(when, now);
  const late = now.getTime() - at.getTime() > LATE_MS;
  return { at, run: !(late && next !== null && next.getTime() - now.getTime() < SOON_MS) };
};

// The same in words, and as the fields of a form.

/** How a form shows it. What does not fit the first three is a cron line. */
export type WhenDraft =
  | { readonly kind: "days"; readonly days: readonly number[]; readonly time: string }
  | { readonly kind: "hours"; readonly every: number; readonly minute: number }
  | { readonly kind: "once"; readonly at: string }
  | { readonly kind: "cron"; readonly text: string }
  | { readonly kind: "hand" };

/** Monday first. */
export const WEEK: readonly number[] = [1, 2, 3, 4, 5, 6, 0];
export const DAY_NAMES: readonly string[] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** The steps that divide a day evenly. */
export const HOUR_STEPS: readonly number[] = [1, 2, 3, 4, 6, 8, 12];

const two = (n: number): string => String(n).padStart(2, "0");

const inWeek = (days: Iterable<number>): readonly number[] => {
  const set = new Set(days);
  return WEEK.filter(d => set.has(d));
};

export const draftOf = (text: string): WhenDraft => {
  if (whenProblem(text)) return { kind: "cron", text };
  const when = parseWhen(text);
  if (when.kind === "hand") return { kind: "hand" };
  if (when.kind === "once") return { kind: "once", at: text.trim().replace(" ", "T") };
  const { cron } = when;
  const [minuteText, hourText = "", day, month] = text.trim().split(/\s+/);
  const [minute = 0] = cron.minutes;
  const oneMinute = cron.minutes.length === 1 && /^\d+$/.test(minuteText ?? "");
  if (day !== "*" || month !== "*" || !oneMinute) return { kind: "cron", text };
  if (cron.hours.length === 1) return { kind: "days", days: inWeek(cron.weekdays), time: `${two(cron.hours[0] ?? 0)}:${two(minute)}` };
  const step = hourText === "*" ? 1 : Number(/^\*\/(\d+)$/.exec(hourText)?.[1]);
  return cron.weekdays.size === 7 && HOUR_STEPS.includes(step) ? { kind: "hours", every: step, minute } : { kind: "cron", text };
};

const daysField = (days: readonly number[]): string => {
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.length === 7) return "*";
  return sorted.join(",") === "1,2,3,4,5" ? "1-5" : sorted.join(",");
};

/** What goes into the file; "" is by hand. A draft without a day or a time is not whole yet, and reads as a problem. */
export const textOf = (draft: WhenDraft): string => {
  switch (draft.kind) {
    case "hand":
      return "";
    case "cron":
      return draft.text.trim() || "?";
    case "once":
      return draft.at.replace("T", " ") || "?";
    case "hours":
      return `${draft.minute} ${draft.every === 1 ? "*" : `*/${draft.every}`} * * *`;
    case "days": {
      const [hour, minute] = draft.time.split(":").map(Number);
      return draft.days.length === 0 || hour === undefined || minute === undefined || Number.isNaN(hour)
        ? "?"
        : `${minute} ${hour} * * ${daysField(draft.days)}`;
    }
  }
};

const dayWords = (days: readonly number[]): string => {
  if (days.length === 7) return "Every day";
  const key = days.join(",");
  if (key === "1,2,3,4,5") return "Weekdays";
  return key === "6,0" ? "Weekends" : days.map(d => DAY_NAMES[d]).join(", ");
};

const MINUTES = /^(?:\*|\*\/(\d+))( \*){4}$/;

const cronWords = (line: string): string => {
  const minutes = MINUTES.exec(line.replace(/\s+/g, " "));
  if (!minutes || whenProblem(line)) return line;
  return minutes[1] === undefined || minutes[1] === "1" ? "Every minute" : `Every ${minutes[1]} minutes`;
};

/** "Weekdays at 09:00", "Every 2 hours at :15", "24 Dec at 09:00", "By hand"; a cron line with no such words as it is. */
export const whenLabel = (text: string): string => {
  const draft = draftOf(text);
  switch (draft.kind) {
    case "hand":
      return "By hand";
    case "cron":
      return cronWords(draft.text.trim());
    case "once": {
      const at = new Date(draft.at);
      return `${at.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} at ${two(at.getHours())}:${two(at.getMinutes())}`;
    }
    case "hours":
      return `${draft.every === 1 ? "Every hour" : `Every ${draft.every} hours`} at :${two(draft.minute)}`;
    case "days":
      return `${dayWords(draft.days)} at ${draft.time}`;
  }
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "now", "14m", "3h", "2d", "3w": how long ago, for a row. */
export const ago = (at: string, now = Date.now()): string => {
  const ms = now - Date.parse(at);
  if (Number.isNaN(ms) || ms < MINUTE) return "now";
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h`;
  return ms < 14 * DAY ? `${Math.floor(ms / DAY)}d` : `${Math.floor(ms / (7 * DAY))}w`;
};

/** "just now", "14m ago". */
export const since = (at: string, now = Date.now()): string => {
  const short = ago(at, now);
  return short === "now" ? "just now" : `${short} ago`;
};

/** "Today", "Yesterday", "17 Dec": the day a message is from. */
export const dayLabel = (at: string, now = new Date()): string => {
  const day = new Date(at);
  const start = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((start(now) - start(day)) / DAY);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  const year = day.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return day.toLocaleDateString("en-GB", { day: "numeric", month: "short", year });
};

/** "12 March", "12 March 2029": a day in a sentence. */
export const dayOf = (at: string, now = new Date()): string => {
  const day = new Date(at);
  return day.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: day.getFullYear() === now.getFullYear() ? undefined : "numeric" });
};

/** "2030-03-12 10:04 UTC": a moment as an agent reads it. */
export const momentOf = (at: string): string => `${at.slice(0, 16).replace("T", " ")} UTC`;

/** "13:17": the time of the day, for a row that stands under its day. */
export const timeOf = (at: string): string => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** "13:17", "Yesterday", "17 Dec": when it was, for a row with little room. */
export const shortClock = (at: string, now = new Date()): string => {
  const day = dayLabel(at, now);
  return day === "Today" ? timeOf(at) : day;
};

/** "13:17", "Tomorrow 09:00", "24 Dec 09:00": when a timer goes off. */
export const clock = (at: string, now = new Date()): string => {
  const time = timeOf(at);
  const day = dayLabel(at, now);
  const tomorrow = dayLabel(at, new Date(now.getTime() + DAY)) === "Today";
  return day === "Today" ? time : `${tomorrow ? "Tomorrow" : day} ${time}`;
};

/** The day of a moment inside a sentence: "" for today, "tomorrow", "3 Jan". */
const dayInside = (at: string, now: Date): string => clock(at, now).slice(0, -timeOf(at).length).trim().replace(/^(?:Tomorrow|Yesterday)$/, day => day.toLowerCase());

/** "at about 08:00", "tomorrow at about 08:00", "on 3 Jan at about 08:00". */
export const atAbout = (at: string, now = new Date()): string => {
  const day = dayInside(at, now);
  return `${day && `${/^\d/.test(day) ? "on " : ""}${day} `}at about ${timeOf(at)}`;
};

/** "until about 08:00", "until tomorrow, about 08:00", "until 3 Jan, about 08:00". */
export const untilAbout = (at: string, now = new Date()): string => {
  const day = dayInside(at, now);
  return `until ${day && `${day}, `}about ${timeOf(at)}`;
};

/** "0.4s", "11s", "3m 5s": how long a step took. */
export const took = (ms: number): string => {
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < MINUTE) return `${Math.floor(ms / 1000)}s`;
  return `${Math.floor(ms / MINUTE)}m ${Math.floor((ms % MINUTE) / 1000)}s`;
};

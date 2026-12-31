import { dayOf, timeOf } from "./time.ts";
import type { Source } from "./types.ts";

// What a new session goes on from, in the words the person reads.

/** Whether a closed session has anything another one could take over. */
export const hasHandedOut = (source: Pick<Source, "children" | "work" | "reports">): boolean => source.children.length + source.work.length + source.reports.length > 0;

/** What the new session is given besides its topic's context. */
export const givesBesides = ({ kind, name }: Pick<Source, "kind" | "name">): string => {
  if (kind === "report") return `the report of ${name}`;
  return `the last answer of ${name}${kind === "coordinator" ? " and what it had out" : ""}`;
};

/** The words around its name in the line above the box: "Continued from Refund rules, its answer of 12 March, 10:04". */
export const sourceWords = ({ kind, said, at }: Source): { readonly lead: string; readonly said: string } => {
  const when = `${dayOf(at)}, ${timeOf(at)}`;
  if (kind === "report") return { lead: "Continued from the report of", said: when };
  return { lead: kind === "coordinator" ? "Takes over coordination from" : "Continued from", said: said ? `its answer of ${when}` : "" };
};

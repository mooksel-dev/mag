import { movedPath } from "../../shared/tree.ts";
import type { Session, SourceRef } from "../../shared/types.ts";

/** What the main sheet shows. */
export type Place =
  /** A topic's page; with a source, the session written there goes on from that. */
  | { readonly kind: "topic"; readonly path: string; readonly source?: SourceRef }
  /** `of`: the session the topic is made of. */
  | { readonly kind: "new-topic"; readonly parent: string; readonly of?: string }
  | { readonly kind: "session"; readonly id: string }
  /** A child session not started yet. */
  | { readonly kind: "child"; readonly parent: string; readonly fork: boolean }
  | { readonly kind: "schedule"; readonly id: string }
  /** A schedule not saved yet. */
  | { readonly kind: "new-schedule"; readonly topic: string }
  | { readonly kind: "connectors" };

/** The place to come back to when mag is opened again: what was only looked at is not kept. */
export const keptPlace = (place: Place): Place | null => {
  if (place.kind === "topic") return { kind: "topic", path: place.path };
  return place.kind === "session" ? place : null;
};

/** The topic the place is in; "" (the workspace) for a session that is gone. */
export const topicOf = (place: Place, sessions: readonly Session[]): string => {
  if (place.kind === "topic") return place.path;
  if (place.kind === "new-topic") return place.parent;
  if (place.kind === "new-schedule") return place.topic;
  // "payments/schedules/digest.md" is in "payments".
  if (place.kind === "schedule") return place.id.split("/").slice(0, -2).join("/");
  if (place.kind === "connectors") return "";
  const id = place.kind === "session" ? place.id : place.parent;
  return sessions.find(s => s.id === id)?.topic ?? "";
};

/** The place after the topic `from` became `to`: the same page, under the path it has now. */
export const movedPlace = (place: Place, from: string, to: string): Place => {
  if (place.kind === "topic") return { ...place, path: movedPath(place.path, from, to) };
  if (place.kind === "new-topic") return { ...place, parent: movedPath(place.parent, from, to) };
  if (place.kind === "new-schedule") return { ...place, topic: movedPath(place.topic, from, to) };
  return place.kind === "schedule" ? { ...place, id: movedPath(place.id, from, to) } : place;
};

import { existsSync } from "node:fs";
import { isWithin, openUnder } from "../shared/tree.ts";
import type { Sessions } from "./sessions.ts";
import { createTopic, isAsMade, read, topicPaths } from "./workspace.ts";

// A talk that has grown into a direction of its own gets a topic without losing its history: the session goes on in a
// subtopic made for it, with those of its child sessions the person ticked. What else is in the old topic stays there.

type TopicOfSessionDeps = {
  readonly root: string;
  readonly sessions: Pick<Sessions, "list" | "move">;
  /** The topic is there: the window has to know it before it hears of sessions in it. */
  onMade(): void;
  deleteTopic(topic: string): Promise<void>;
};

type Made = {
  /** Where the sessions came from. */
  readonly from: string;
  readonly sessions: readonly string[];
  readonly context: string;
};

export type TopicOfSession = ReturnType<typeof createTopicOfSession>;

export const createTopicOfSession = ({ root, sessions, onMade, deleteTopic }: TopicOfSessionDeps) => {
  const made = new Map<string, Made>();

  return {
    /** Makes the topic in the one the session stands in, and moves the session and those that go along; returns its path. */
    make(session: string, name: string, along: readonly string[], folder?: string): string {
      const all = sessions.list();
      const lead = all.find(s => s.id === session);
      if (!lead) throw new Error("The session is not there any more");
      const stands = lead.topic;
      // A session of a topic whose folder is gone stands under the workspace.
      const from = existsSync(topicPaths(root, stands).context) ? stands : "";
      const topic = createTopic(root, from, name, folder);
      // As things are now: one that was moved, closed or taken over since the person ticked it stays where it is.
      const going = [session, ...openUnder(lead, all).map(s => s.id).filter(id => along.includes(id))];
      made.set(topic, { from, sessions: going, context: read(topicPaths(root, topic).context) });
      onMade();
      for (const id of going) sessions.move(id, topic, id === session);
      return topic;
    },

    /** Moves the sessions back, and deletes the topic unless something is in it by now; returns whether it did. */
    async undo(topic: string): Promise<boolean> {
      const what = made.get(topic);
      if (!what) throw new Error("There is nothing to take back any more");
      made.delete(topic);
      for (const s of sessions.list()) if (s.topic === topic && what.sessions.includes(s.id)) sessions.move(s.id, what.from);
      const isEmpty = !sessions.list().some(s => isWithin(topic, s.topic)) && isAsMade(root, topic, what.context);
      if (isEmpty) await deleteTopic(topic);
      return isEmpty;
    },
  };
};

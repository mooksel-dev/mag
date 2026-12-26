import React from "react";
import { titlesTo } from "../../shared/tree.ts";
import type { Topic } from "../../shared/types.ts";

type CrumbsProps = {
  readonly tree: Topic;
  readonly topic: string;
  /** Between the topics and the current one: the schedule a run is of. */
  readonly via?: { readonly title: string; readonly onOpen: () => void };
  /** What is on screen under the topic; left out, it is the topic itself. */
  readonly current?: string;
  readonly onTopic: (path: string) => void;
};

/** Where this is: the topics down to it, each a click away. */
export const Crumbs: React.FC<CrumbsProps> = (props) => {
  const way = titlesTo(props.tree, props.topic);
  const topics = way.length > 0 ? way : [props.tree];
  return (
    <div className="crumbs">
      {topics.map((t, i) => (
        <React.Fragment key={t.path}>
          {i > 0 ? <i>›</i> : null}
          {i < topics.length - 1 || props.current
            ? (
                <button onClick={() => props.onTopic(t.path)}>{t.title}</button>
              )
            : (
                <b title={t.title}>{t.title}</b>
              )}
        </React.Fragment>
      ))}
      {props.via
        ? (
            <>
              <i>›</i>
              <button onClick={props.via.onOpen}>{props.via.title}</button>
            </>
          )
        : null}
      {props.current
        ? (
            <>
              <i>›</i>
              <b title={props.current}>{props.current}</b>
            </>
          )
        : null}
    </div>
  );
};

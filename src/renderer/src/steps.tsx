import React from "react";
import { DRAW_TOOL } from "../../shared/drawing.ts";
import { took } from "../../shared/time.ts";
import { isAgentCall } from "../../shared/agents.ts";
import { stepsSummary, toolVerb, type ChatTool } from "../../shared/transcript.ts";
import { listedSteps } from "../../shared/turns.ts";
import { AgentRow } from "./agents.tsx";
import { Around, withNames } from "./around.ts";
import { ChevronIcon } from "./icons.tsx";

/** A step shorter than this took no time worth a word. */
const SHOWN_MS = 100;

const WORDED: ReadonlySet<string> = new Set(["Agent", "Task", "AskUserQuestion", "ExitPlanMode", DRAW_TOOL, "Skill", "Monitor", "TaskStop", "TaskOutput", "ToolSearch"]);

const ASKS: ReadonlySet<string> = new Set(["AskUserQuestion", "ExitPlanMode"]);

/** mag sent the drawing back to be mended before anyone saw it: nothing the person has to know as a failure. */
const isSentBack = (tool: ChatTool): boolean => tool.failed && tool.name === DRAW_TOOL;

/** The step is told in words (what an agent or a command is for), not in code. */
const isWords = (tool: ChatTool): boolean =>
  WORDED.has(tool.name) || tool.name.startsWith("mcp__mag__") || (tool.name === "Bash" && !tool.input.trimStart().startsWith(tool.summary.replace(/…$/, "")));

/** What stands at the end of its line: how it went, or how long it took. */
const outcomeOf = (tool: ChatTool): string => {
  if (isSentBack(tool)) return "sent back";
  if (tool.failed) return "failed";
  if (tool.cutOff) return ASKS.has(tool.name) ? "not answered" : "cut off";
  if (!tool.done) return "running";
  return tool.tookMs >= SHOWN_MS ? took(tool.tookMs) : "";
};

const lines = (text: string): number => (text ? text.split("\n").length : 0);

const Step: React.FC<{ readonly tool: ChatTool }> = (props) => {
  const { nameOf } = React.useContext(Around);
  const [open, setOpen] = React.useState(false);
  const tool = props.tool;
  // Most of these are nothing: a search that found none, a command tried another way. Why is said, and nothing shouts.
  const why = tool.failed ? tool.result.split("\n").map(l => l.trim()).find(Boolean) : undefined;
  const edit = tool.edit;
  const added = edit ? lines(edit.after) : 0;
  const removed = edit ? lines(edit.before) : 0;
  return (
    <>
      <button className={`step ${open ? "open" : ""}`} title={why} onClick={() => setOpen(!open)}>
        <span className="chev">
          <ChevronIcon />
        </span>
        <span className="v">{toolVerb({ ...tool, done: tool.done || tool.cutOff === true })}</span>
        <span className={`what ${isWords(tool) ? "words" : ""}`}>{withNames(tool.summary, nameOf)}</span>
        {added > 0
          ? (
              <span className="add">
                +
                {added}
              </span>
            )
          : null}
        {removed > 0
          ? (
              <span className="del">
                −
                {removed}
              </span>
            )
          : null}
        <span className="dur">{outcomeOf(tool)}</span>
      </button>
      {open && edit
        ? (
            <div className="detail">
              {edit.before
                ? edit.before.split("\n").map((l, i) => (
                    <div key={`b${i}`} className="del">
                      -
                      {" "}
                      {l}
                    </div>
                  ))
                : null}
              {edit.after
                ? edit.after.split("\n").map((l, i) => (
                    <div key={`a${i}`} className="add">
                      +
                      {" "}
                      {l}
                    </div>
                  ))
                : null}
            </div>
          )
        : open && tool.input
          ? (
              <div className="detail">{tool.input}</div>
            )
          : null}
      {open && tool.result ? <div className="detail res">{tool.result}</div> : null}
    </>
  );
};

/**
 * Tool calls in a row: quieter than speech; a long finished run is one line until it is opened. One the person is asked
 * about has no line while its card stands at the end of the chat: the card says all of it.
 */
export const Steps: React.FC<{ readonly tools: readonly ChatTool[]; /** Listed, however many. */ readonly all?: boolean }> = (props) => {
  const [open, setOpen] = React.useState(false);
  const listed = props.all === true ? props.tools : listedSteps(props.tools);
  const earlier = props.tools.length - listed.length;
  if (props.tools.every(t => t.asked)) return null;
  return (
    <div className="steps">
      {earlier === 0
        ? null
        : (
            <button className={`step ${open ? "open" : ""}`} onClick={() => setOpen(!open)}>
              <span className="chev">
                <ChevronIcon />
              </span>
              <span>{listed.length > 0 && !open ? `${earlier} earlier steps` : stepsSummary(props.tools)}</span>
            </button>
          )}
      {/* An agent is no step: its row lives as long as it does, and opens its own conversation. */}
      {(open ? props.tools : listed).filter(t => !t.asked).map(t => (isAgentCall(t) ? <AgentRow key={t.id} call={t} /> : <Step key={t.id} tool={t} />))}
    </div>
  );
};

import React from "react";
import { api } from "../../preload/api.ts";
import type { ClaudeHere } from "../../shared/types.ts";
import { ClaudeIcon } from "./icons.tsx";
import { Popover } from "./popover.tsx";

// Which Claude Code mag runs, and with whose environment: what a person compares with `command -v claude` in their
// terminal when a session behaves otherwise than there. Quiet while it is their terminal's; it says a few words on the
// button itself when mag could not make sure of that.

/** What is off, in the fewest words; "" while nothing is. */
export const offWords = (here: ClaudeHere): string =>
  here.version === ""
    ? "Claude Code not found"
    : here.from === "login" || here.from === "system"
      ? "Not your terminal's environment"
      : here.others.length > 0 && !here.chosen
        ? `${here.others.length + 1} claudes in PATH`
        : "";

const FROM: Readonly<Record<ClaudeHere["from"], string>> = {
  terminal: "mag was started from a terminal and has its environment.",
  interactive: "With the environment of your terminal, as your shell said it when mag started.",
  login:
    "Your shell's startup files did not answer in time as your terminal runs them, so mag has what a login shell has. Its PATH can have other folders first: another claude or node than in your terminal. Open mag again once the files answer.",
  system: "Your shell did not say its environment, so mag has only the system's. Sessions may find another claude or node than your terminal, or none. Open mag again to ask it once more.",
};

export const ClaudePick: React.FC = () => {
  const [here, setHere] = React.useState<ClaudeHere | null>(null);
  const [path, setPath] = React.useState("");
  const take = (found: ClaudeHere) => {
    setHere(found);
    setPath(found.fixed ? "" : found.chosen);
  };
  React.useEffect(() => void api().invoke("claude:here").then(take), []);
  const off = here ? offWords(here) : "";
  const choose = (to: string) => void api().invoke("claude:choose", to).then(take);
  return (
    <Popover
      className={`chip claude-chip ${off ? "off" : ""}`}
      title="The Claude Code that sessions run"
      face={(
        <>
          <ClaudeIcon />
          {off ? <span>{off}</span> : null}
        </>
      )}
    >
      {() =>
        here
          ? (
              <div className="claude-here">
                <h6>
                  Claude Code
                  {here.version ? ` ${here.version}` : ""}
                </h6>
                {here.version === "" ? <p className="bad">{here.chosen ? "Nothing at this path answers as claude." : "Not found in your PATH."}</p> : null}
                {here.path ? <code>{here.path}</code> : null}
                {here.version && !here.signedIn ? <p className="bad">Not signed in: run claude in a terminal once.</p> : null}
                <p className={here.from === "login" || here.from === "system" ? "bad" : ""}>{FROM[here.from]}</p>
                {here.others.length > 0
                  ? (
                      <>
                        <p className={here.chosen ? "" : "bad"}>
                          {here.others.length === 1 ? "Another claude is" : "Other claudes are"}
                          {" "}
                          further down the PATH. Sessions run the one above, the first.
                        </p>
                        {here.others.map(other => <code key={other}>{other}</code>)}
                      </>
                    )
                  : null}
                <p>
                  node:
                  {" "}
                  {here.node ? null : "none in PATH"}
                </p>
                {here.node ? <code>{here.node}</code> : null}
                {here.fixed
                  ? <p>Set by MAG_CLAUDE.</p>
                  : (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          choose(path);
                        }}
                      >
                        <input value={path} placeholder="Path to another claude" spellCheck={false} onChange={e => setPath(e.target.value)} />
                        <button className="link" type="submit" disabled={path.trim() === here.chosen}>
                          Use
                        </button>
                        {here.chosen
                          ? (
                              <button className="link" type="button" onClick={() => choose("")}>
                                First in PATH
                              </button>
                            )
                          : null}
                      </form>
                    )}
              </div>
            )
          : <p>Looking for Claude Code…</p>}
    </Popover>
  );
};

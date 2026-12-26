import React from "react";
import { api } from "../../preload/api.ts";
import type { FoundClaude } from "../../shared/types.ts";

// The first thing a person sees, before there is a workspace: what mag is about to do, and whether it has the Claude Code
// it works through.

const SETUP = "https://code.claude.com/docs/en/setup";

const ClaudeLine: React.FC = () => {
  const [found, setFound] = React.useState<FoundClaude | null>(null);
  const look = () => {
    setFound(null);
    void api().invoke("claude:find").then(setFound);
  };
  React.useEffect(look, []);
  if (!found) return <p className="has">Looking for Claude Code…</p>;
  if (found.version && found.signedIn) return (
    <p className="has">
      Claude Code
      {" "}
      {found.version}
      {" "}
      is ready.
    </p>
  );
  return (
    <div className="lacks">
      {found.version
        ? (
            <p>
              <b>Claude Code is not signed in.</b>
              {" "}
              Run
              {" "}
              <code>claude</code>
              {" "}
              in a terminal once and sign in there. mag uses that
              sign-in and has none of its own.
            </p>
          )
        : (
            <p>
              <b>Claude Code was not found.</b>
              {" "}
              mag works through it:
              {" "}
              <a className="link" href={SETUP} target="_blank" rel="noreferrer">install it</a>
              , and
              run
              <code>claude</code>
              {" "}
              in a terminal once to sign in.
            </p>
          )}
      <button className="link" onClick={look}>
        Look again
      </button>
    </div>
  );
};

export const FirstScreen: React.FC<{ readonly onChoose: () => void }> = props => (
  <div className="empty-app">
    <h1>mag</h1>
    <p>
      Choose a folder to work in, usually the one that holds your repositories. mag adds a
      {" "}
      <code>.mag</code>
      {" "}
      folder there for
      your topics and changes nothing else in it.
    </p>
    <button className="btn primary" onClick={props.onChoose}>
      Choose a workspace folder
    </button>
    <ClaudeLine />
  </div>
);

import React from "react";
import { api } from "../../preload/api.ts";
import type { HelperCheck } from "../../shared/types.ts";

// Under Claude Code's "Your apiKeyHelper script is failing": why. mag runs the script once more as the session does
// and shows what it complained of and which node it got. The key it prints never leaves the main process.

/** Claude Code's own words for it. */
export const isHelperError = (text: string): boolean => /apiKeyHelper/i.test(text);

const ended = (check: HelperCheck): string =>
  check.code === null
    ? "did not end in time"
    : check.code !== 0
      ? `ended with code ${check.code}`
      : check.empty
        ? "ended well but printed no key"
        : "works now";

export const HelperWhy: React.FC<{ readonly session: string }> = ({ session }) => {
  const [check, setCheck] = React.useState<HelperCheck | null | "looking">("looking");
  const look = () => {
    setCheck("looking");
    void api().invoke("claude:helper", session).then(setCheck);
  };
  React.useEffect(look, [session]);
  if (check === null) return null;
  if (check === "looking") return <div className="helper-why">Running the helper as this session does…</div>;
  return (
    <div className="helper-why">
      <p>
        <code>{check.command}</code>
        {" "}
        {ended(check)}
        {check.code === 0 && !check.empty ? ", run as this session runs it. Try again." : ", run as this session runs it."}
      </p>
      {check.stderr ? <pre>{check.stderr}</pre> : null}
      <p>
        {check.node ? "node here is " : "There is no node in this session's PATH."}
        {check.node ? <code>{check.node}</code> : null}
        {check.node ? ". If your terminal has another, the Claude Code button in the sidebar says why." : null}
        <button className="link" onClick={look}>
          Check again
        </button>
      </p>
    </div>
  );
};

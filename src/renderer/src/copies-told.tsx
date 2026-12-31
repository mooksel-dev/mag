import React from "react";

// mag copies what is said in every session without asking. It says so once, where the person sees the whole workspace,
// and not again on this computer after they have read it.

const TOLD_KEY = "mag.copies-told";

export const CopiesTold: React.FC = () => {
  const [isTold, setTold] = React.useState(() => localStorage.getItem(TOLD_KEY) === "1");
  if (isTold) return null;
  const onRead = () => {
    localStorage.setItem(TOLD_KEY, "1");
    setTold(true);
  };
  return (
    <div className="one-of">
      <p>
        mag keeps a copy of what is said in your sessions: messages, answers and one line for each step. So you can still read and find
        it after Claude Code deletes its transcripts. The copies are in
        {" "}
        <code>.mag/journal/copies</code>
        , on this computer only, and git ignores them. What is said can hold secrets: deleting a session removes its copies too.
      </p>
      <button className="link quiet" title="Do not show this again" onClick={onRead}>
        Got it
      </button>
    </div>
  );
};

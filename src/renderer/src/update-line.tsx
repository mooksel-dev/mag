import React from "react";
import { api } from "../../preload/api.ts";
import type { UpdateState } from "../../shared/types.ts";

/** A newer mag is downloaded: it goes in with a click, or by itself when mag is quit. Until then nothing is said. */
export const UpdateLine: React.FC = () => {
  const [state, setState] = React.useState<UpdateState>({ kind: "off" });
  React.useEffect(() => {
    void api().invoke("update:get").then(setState);
    return api().onUpdate(setState);
  }, []);
  if (state.kind !== "ready") return null;
  return (
    <button className="hidden-line update-line" title="It also goes in by itself when you quit mag" onClick={() => void api().invoke("update:install")}>
      <span>
        mag
        {" "}
        {state.version}
        {" "}
        is ready
      </span>
      <b>Restart</b>
    </button>
  );
};

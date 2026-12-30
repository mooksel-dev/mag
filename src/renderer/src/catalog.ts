import React from "react";
import { api } from "../../preload/api.ts";
import type { Catalog } from "../../shared/types.ts";

const EMPTY_CATALOG: Catalog = { models: [], commands: [] };

/** The models and commands for a session, or for a new one in a topic. */
export const useCatalog = (of: "session" | "topic", key: string): Catalog => {
  const [catalog, setCatalog] = React.useState<Catalog>(EMPTY_CATALOG);
  React.useEffect(() => {
    let alive = true;
    setCatalog(EMPTY_CATALOG);
    api()
      .invoke(of === "session" ? "session:catalog" : "topic:catalog", key)
      .then(next => alive && setCatalog(next))
      .catch(() => undefined);
    return () => void (alive = false);
  }, [of, key]);
  return catalog;
};

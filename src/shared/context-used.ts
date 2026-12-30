// How much of its room a chat has used: up to where the harness sums it up by itself, and only without that up to the
// end of the model's window. A chat that is past that place already (the harness lets one that was resumed go on) has
// the window as its end again.

type Used = {
  /** In percent. */
  readonly share: number;
  /** Where the room ends, in tokens. */
  readonly end: number;
  /** The harness sums the chat up there. */
  readonly compacts: boolean;
};

/** null while the model's window is not known. */
export const contextUsed = ({ tokens, compactsAt = 0, contextSize }: { readonly tokens: number; readonly compactsAt?: number; readonly contextSize: number }): Used | null => {
  if (contextSize === 0) return null;
  const compacts = compactsAt > 0 && tokens <= compactsAt;
  const end = compacts ? compactsAt : contextSize;
  return { share: Math.min(100, Math.round((tokens / end) * 100)), end, compacts };
};

/** Works a thing out the first time it is asked for, and has it ready after that: for as long as what it is read from stays as it is. */
export const remembered = <K, V>(workOut: (of: K) => V, nameOf: (of: K) => unknown = of => of): ((of: K) => V) => {
  const known = new Map<unknown, V>();
  return (of) => {
    const name = nameOf(of);
    const before = known.get(name);
    if (before !== undefined || known.has(name)) return before as V;
    const value = workOut(of);
    known.set(name, value);
    return value;
  };
};

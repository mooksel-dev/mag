/** Joins the class names that are set. */
export const cx = (...names: (string | false | null | undefined)[]): string => {
  return names.filter(Boolean).join(" ");
};

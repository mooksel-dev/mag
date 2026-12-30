/** What the agent answers when the person needs to hear nothing. The chat does not show it. */
export const NOTHING_NEEDED = "Nothing needed.";
export const isNothingNeeded = (text: string): boolean => /^[\s*_"“«]*nothing needed[\s*_"”».!]*$/i.test(text);

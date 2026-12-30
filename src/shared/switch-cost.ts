import type { Chat } from "./types.ts";

// What it costs to go on with another model. The provider keeps what a model read of a chat for a while, and a next
// request pays little for it; another model has none of that and reads the whole chat at the full price. Once nothing is
// kept any more, whoever answers next reads it all, so a switch costs nothing on top.

/** Whose the prices below are: they are looked at again with every release (docs/releasing.md). */
export const PRICES_OF = "December 2026";
/** Dollars for a million tokens of input, by Anthropic's price list. A model that is not here has no price shown. */
const PRICES: Readonly<Record<string, number>> = {
  "claude-fable-5-2": 8,
  "claude-fable-5-1": 10,
  "claude-fable-5": 10,
  "claude-opus-5-6": 4,
  "claude-opus-5-5": 4,
  "claude-opus-5": 5,
  "claude-opus-4-8": 5,
  "claude-opus-4-7": 5,
  "claude-opus-4-6": 5,
  "claude-opus-4-5": 5,
  "claude-sonnet-5-6": 2,
  "claude-sonnet-5-5": 2,
  "claude-sonnet-5": 2,
  "claude-sonnet-4-6": 3,
  "claude-sonnet-4-5": 3,
  "claude-haiku-4-5": 1,
};
/** Haiku 5.5 has one price for a request of up to so many tokens, and another above. */
const HAIKU = { model: "claude-haiku-5-5", upTo: 100_000, short: 0.1, long: 0.5 };

const HOUR = 60;
/** Reading what is to be kept costs more than reading it once: twice the price for an hour, a quarter more for five minutes. */
const KEPT_HOUR = 2;
const KEPT_SHORT = 1.25;

/** A model's id without what says only which build or window of it. */
export const plainModel = (model: string): string => model.replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, "");

const priceOf = (model: string, tokens: number): number | undefined => {
  const plain = plainModel(model);
  if (plain === HAIKU.model) return tokens > HAIKU.upTo ? HAIKU.long : HAIKU.short;
  return PRICES[plain];
};

type Read = Pick<Chat, "tokens" | "kept">;

/** Whether the provider still has what the session's model read: a switch now has the whole chat read again. */
export const isWarm = ({ tokens, kept }: Read, now: number): boolean => tokens > 0 && kept !== undefined && now - Date.parse(kept.at) < kept.minutes * 60_000;

/** What a switch to this model costs now, in dollars; undefined when its price is not known. */
export const switchPrice = (chat: Read, model: string, now: number): number | undefined => {
  if (!isWarm(chat, now)) return 0;
  const price = priceOf(model, chat.tokens);
  return price === undefined ? undefined : (chat.tokens / 1_000_000) * price * (chat.kept?.minutes === HOUR ? KEPT_HOUR : KEPT_SHORT);
};

/** "$2.10", "$0.05"; "<$0.01" for less. */
export const dollarsLabel = (dollars: number): string => (dollars < 0.01 ? "<$0.01" : `$${dollars.toFixed(2)}`);

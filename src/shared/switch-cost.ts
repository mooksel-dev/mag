import { plainModel, tokensLabel } from "./session-info.ts";
import { CACHED_LONG } from "./transcript.ts";
import type { Chat } from "./types.ts";

// What it costs to go on with another model. The provider keeps what a model read of a chat for a while, and a next
// request pays little for it; another model has none of that and reads the whole chat at the full price. Once nothing is
// kept any more, whoever answers next reads it all, so a switch costs nothing on top.

/** When the prices below were looked up: that is done again with every release (docs/releasing.md). */
export const PRICES_MONTH = "December 2026";
/** Dollars for a million tokens of input, by Anthropic's price list. */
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

/** Reading what is to be cached costs more than a plain read, and more so for the longer time. */
const TIMES_LONG = 2;
const TIMES_SHORT = 1.25;

/** undefined for a model whose price is not known. */
const priceOf = (model: string, tokens: number): number | undefined => {
  const plain = plainModel(model);
  if (plain === HAIKU.model) return tokens > HAIKU.upTo ? HAIKU.long : HAIKU.short;
  return PRICES[plain];
};

type Read = Pick<Chat, "tokens" | "cached">;

/** Whether the provider still has what the session's model read. Without that a switch costs nothing on top. */
export const isWarm = ({ tokens, cached }: Read, now: number): boolean => tokens > 0 && cached !== undefined && now - Date.parse(cached.at) < cached.minutes * 60_000;

/** What this model takes to read the whole chat, which a switch to it costs while the chat is warm; in dollars, undefined when its price is not known. */
export const readingPrice = ({ tokens, cached }: Read, model: string): number | undefined => {
  const price = priceOf(model, tokens);
  return price === undefined ? undefined : (tokens / 1_000_000) * price * (cached?.minutes === CACHED_LONG ? TIMES_LONG : TIMES_SHORT);
};

/** What a switch costs now, above the models with their prices; "" when there is nothing to read. */
export const switchWords = (chat: Read, now: number): string => {
  if (chat.tokens === 0) return "";
  const whole = `the whole chat (${tokensLabel(chat.tokens)})`;
  const free = chat.cached?.minutes === CACHED_LONG ? "an hour" : "five minutes";
  const words = isWarm(chat, now)
    ? `The price beside a model is what a switch to it costs now: it has to read ${whole}. After ${free} without an answer a switch is free.`
    : `A switch is free now. The price beside a model is what the next answer pays to read ${whole} with it.`;
  return `${words} API prices of ${PRICES_MONTH}.`;
};

/** "$2.10", "$0.05"; "<$0.01" for less. */
export const dollarsLabel = (dollars: number): string => (dollars < 0.01 ? "<$0.01" : `$${dollars.toFixed(2)}`);

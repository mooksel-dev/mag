import React from "react";
import { EMPTY_INFO, modelLabel, modelNamed, plainModel, tokensLabel } from "../../shared/session-info.ts";
import { CACHED_LONG } from "../../shared/transcript.ts";
import { dollarsLabel, isWarm, PRICES_MONTH, readingPrice } from "../../shared/switch-cost.ts";
import { EFFORTS, type Catalog, type Chat, type ModelChoice, type Repick, type Session } from "../../shared/types.ts";
import { Pick, Popover } from "./popover.tsx";

// The model and the effort, each a chip with its list.

const PROBLEMS: Readonly<Record<NonNullable<Catalog["problem"]>, string>> = {
  missing: "Claude Code was not found on this computer: “claude” has to work in your terminal.",
  silent: "Claude Code did not say which models it has. /model in the chat still works.",
};

/** In the box of a new session: the way back from a pick, and what the session has without one. */
export type Unpicked = { readonly on: boolean; readonly note: string; pick(): void };

export const Default: React.FC<{ readonly to: Unpicked | undefined; close(): void }> = ({ to, close }) =>
  to
    ? (
        <Pick
          on={to.on}
          label="Default"
          note={to.note}
          onPick={() => {
            close();
            to.pick();
          }}
        />
      )
    : null;

const choices = (catalog: Catalog): readonly ModelChoice[] => catalog.models.filter(m => m.value !== "default");

const choiceOf = (catalog: Catalog, model: string | undefined): ModelChoice | undefined => (model ? modelNamed(choices(catalog), model) : undefined);

/** "Opus 5.6", also for a model that is known by its alias. */
export const nameOfModel = (catalog: Catalog, model: string): string => modelLabel(plainModel(choiceOf(catalog, model)?.model ?? model));

type ModelAndEffortProps = {
  readonly catalog: Catalog;
  readonly model: string | undefined;
  /** What the chip says while there is no model to name. */
  readonly noModel: string;
  readonly effort: string;
  /** Above the models: the list is long, and what stands under it is not seen. */
  readonly modelNote?: React.ReactNode;
  readonly effortNote?: string;
  /** What a model costs to go on with, in a word. */
  priceOf?(choice: ModelChoice, isCurrent: boolean): string | undefined;
  onModel(choice: ModelChoice): void;
  onEffort(value: string): void;
  onOpen?(): void;
  /** For a new session: each list begins with Default, and marks what it has only when that was picked for it. */
  readonly unpicked?: { readonly model: Unpicked; readonly effort: Unpicked };
};

export const ModelAndEffort: React.FC<ModelAndEffortProps> = (props) => {
  const { catalog, unpicked } = props;
  const models = choices(catalog);
  const current = choiceOf(catalog, props.model);
  const efforts = current?.efforts.length ? current.efforts : EFFORTS;
  return (
    <>
      <Popover className="chip" title={props.model ? `Model: ${nameOfModel(catalog, props.model)}` : "Model"} caret face={props.model ? nameOfModel(catalog, props.model) : props.noModel} onOpen={props.onOpen}>
        {close => (
          <>
            <h6>Model</h6>
            {catalog.problem || models.length === 0 ? <p>{catalog.problem ? PROBLEMS[catalog.problem] : "Asking Claude Code for its models…"}</p> : props.modelNote}
            <Default to={unpicked?.model} close={close} />
            {models.map(m => (
              <Pick
                key={m.value}
                on={!unpicked?.model.on && m === current}
                label={m.label}
                note={m.description}
                aside={props.priceOf?.(m, m === current)}
                onPick={() => {
                  close();
                  props.onModel(m);
                }}
              />
            ))}
          </>
        )}
      </Popover>
      <Popover className="chip" title="Effort" caret face={props.effort || "Default effort"} onOpen={props.onOpen}>
        {close => (
          <>
            <h6>Effort</h6>
            <Default to={unpicked?.effort} close={close} />
            {efforts.map(e => (
              <Pick
                key={e}
                on={!unpicked?.effort.on && e === props.effort}
                label={e}
                onPick={() => {
                  close();
                  props.onEffort(e);
                }}
              />
            ))}
            {props.effortNote ? <p>{props.effortNote}</p> : null}
          </>
        )}
      </Popover>
    </>
  );
};

type Read = Pick<Chat, "tokens" | "cached">;

// Claude Code would ask about it first, in its terminal. A pick here is the answer, so it has to be read here.
const switchNote = (chat: Read): string => {
  if (chat.tokens === 0) return "";
  const reading = `the whole chat again (${tokensLabel(chat.tokens)}, API prices of ${PRICES_MONTH})`;
  if (!isWarm(chat, Date.now())) return `A switch costs nothing extra now: any model reads ${reading} for the next answer, at the price beside it. `;
  const free = chat.cached?.minutes === CACHED_LONG ? "an hour" : "five minutes";
  return `The price beside a model is what a switch to it costs now: it reads ${reading}. Nothing extra after ${free} without an answer. `;
};

type SessionModelProps = {
  readonly session: Session;
  readonly catalog: Catalog;
  /** What another model would have to read again; null while it is not known. */
  readonly chat: Read | null;
  /** The model the transcript last shows, while the hooks have not said. */
  readonly model?: string;
  /** Why it has them, where that does not stand beside the chips. */
  readonly why?: string;
  onPick(pick: Repick): void;
  onOpen?(): void;
};

/** The model and effort of a session that is there already. A pick goes to it at once; the list says what a switch costs. */
export const SessionModel: React.FC<SessionModelProps> = ({ session, catalog, chat, ...props }) => {
  const info = session.info ?? EMPTY_INFO;
  const model = info.model || props.model;
  return (
    <ModelAndEffort
      catalog={catalog}
      model={model}
      noModel="Model"
      effort={info.effort}
      modelNote={(
        <>
          {props.why ? <p>{`Picked by the agent that started it: ${props.why}`}</p> : null}
          <p>{`${chat ? switchNote(chat) : ""}${session.status === "closed" ? "For this session only." : "A pick also becomes Claude Code's default for new sessions."}`}</p>
        </>
      )}
      priceOf={(choice, isCurrent) => {
        if (!chat || chat.tokens === 0 || (isCurrent && isWarm(chat, Date.now()))) return undefined;
        const price = readingPrice(chat, choice.model);
        return price === undefined ? undefined : dollarsLabel(price);
      }}
      onModel={choice => props.onPick({ model: choice })}
      onEffort={effort => props.onPick({ effort })}
      onOpen={props.onOpen}
    />
  );
};

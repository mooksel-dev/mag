import React from "react";
import { EMPTY_INFO, modelLabel, tokensLabel, whyItRunsSo } from "../../shared/session-info.ts";
import { dollarsLabel, isWarm, plainModel, PRICES_OF, switchPrice } from "../../shared/switch-cost.ts";
import type { Catalog, Chat, ModelChoice, Repick, Session } from "../../shared/types.ts";
import { Pick, Popover } from "./popover.tsx";

// The model and the effort, each a chip with its list: under the box, beside a session that an agent started, and on
// the card that proposes one.

const ALL_EFFORTS: readonly string[] = ["low", "medium", "high", "xhigh", "max"];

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

/** The choice for a model as /model takes it, or as a session says the one it runs with in full. */
const choiceOf = (catalog: Catalog, model: string | undefined): ModelChoice | undefined => {
  const models = choices(catalog);
  return model ? models.find(m => m.value === model || m.model === model) ?? models.find(m => plainModel(m.model) === plainModel(model)) : undefined;
};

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
  priceOf?(choice: ModelChoice): string | undefined;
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
  const efforts = current?.efforts.length ? current.efforts : ALL_EFFORTS;
  return (
    <>
      <Popover className="chip" title="Model" caret face={props.model ? nameOfModel(catalog, props.model) : props.noModel} onOpen={props.onOpen}>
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
                aside={m === current ? undefined : props.priceOf?.(m)}
                onPick={() => {
                  close();
                  props.onModel(m);
                }}
              />
            ))}
          </>
        )}
      </Popover>
      <Popover className="chip" title="Effort" caret face={props.effort || "Default effort"}>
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

type SessionModelProps = {
  readonly session: Session;
  readonly catalog: Catalog;
  /** What another model would have to read again; null while it is not known. */
  readonly chat: Pick<Chat, "tokens" | "kept"> | null;
  /** The model the transcript last shows, while the hooks have not said. */
  readonly model?: string;
  onPick(pick: Repick): void;
  onOpen?(): void;
};

/** The model and effort of a session that is there already. A pick goes to it at once; the list says what a switch costs. */
export const SessionModel: React.FC<SessionModelProps> = ({ session, catalog, chat, ...props }) => {
  const info = session.info ?? EMPTY_INFO;
  const model = info.model || props.model || session.agentPick?.model;
  const note = () => {
    const why = whyItRunsSo(session);
    const warm = chat !== null && isWarm(chat, Date.now());
    // Claude Code would ask about it first, in its terminal. A pick here is the answer, so it has to be read here.
    const cost = chat === null || chat.tokens === 0
      ? ""
      : warm
        ? `Another model reads the whole chat again (${tokensLabel(chat.tokens)}), here at the API prices of ${PRICES_OF}. Free after ${chat.kept?.minutes === 60 ? "an hour" : "five minutes"} without an answer.`
        : "Free to switch now: the next answer reads the whole chat again anyway.";
    return (
      <>
        {why ? <p>{`Picked by the agent that started it: ${why}`}</p> : null}
        {cost ? <p>{cost}</p> : null}
        <p>{session.status === "closed" ? "For this session only." : "Also becomes Claude Code's default for new sessions."}</p>
      </>
    );
  };
  return (
    <ModelAndEffort
      catalog={catalog}
      model={model}
      noModel="Model"
      effort={info.effort || (info.model ? "" : session.agentPick?.effort ?? "")}
      modelNote={note()}
      priceOf={(choice) => {
        const now = Date.now();
        const price = chat && isWarm(chat, now) ? switchPrice(chat, choice.model, now) : undefined;
        return price === undefined ? undefined : dollarsLabel(price);
      }}
      onModel={choice => props.onPick({ model: choice })}
      onEffort={effort => props.onPick({ effort })}
      onOpen={props.onOpen}
    />
  );
};

import React from "react";
import { api } from "../../preload/api.ts";
import {
  isOnClaudeAi,
  newServer,
  NO_CONNECTORS,
  serverTitle,
  type Connection,
  type Connectors,
  type Server,
  type ServerState,
} from "../../shared/connectors.ts";
import type { CatalogEntry, CatalogFound } from "../../shared/plugin-catalog.ts";
import { fieldsOf, fillIn, cleanName, readDrafts, targetOf, type ServerDraft } from "../../shared/server-draft.ts";
import type { Mark } from "../../shared/status.ts";
import type { Session } from "../../shared/types.ts";
import type { MenuItem, MenuState } from "./context-menu.tsx";
import { DotsIcon, Dot, SearchIcon } from "./icons.tsx";
import { PluginOptions } from "./plugin-options.tsx";

// Connectors: what the person's Claude Code is connected to, and what else it can be. Everything here is the harness's
// own (`claude mcp`, `claude plugin`); the page only runs those commands and shows what they answer.

const SHOWN = 24;
const SEARCH_MS = 120;
/** Coming back to the window checks again what waited for a sign-in, but not more often than this. */
const RECHECK_MS = 5000;
const CLAUDE_AI_CONNECTORS = "https://claude.ai/customize/connectors";

const useConnectors = (): Connectors => {
  const [state, setState] = React.useState<Connectors>(NO_CONNECTORS);
  React.useEffect(() => {
    void api().invoke("connectors:get").then(setState);
    void api().invoke("connectors:refresh");
    return api().onConnectors(setState);
  }, []);
  const last = React.useRef(state);
  last.current = state;
  React.useEffect(() => {
    const back = () => {
      const { signIns, connections, checkedAt, checking } = last.current;
      const waits = signIns.some(s => s.left) || connections.some(c => c.servers.some(s => s.state === "sign-in"));
      if (waits && !checking && Date.now() - Date.parse(checkedAt || "0") > RECHECK_MS) void api().invoke("connectors:refresh");
    };
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, []);
  return state;
};

type Search = { readonly found: CatalogFound | null; readonly error: string };

/**
 * The catalog's answer to what is typed; the previous one stays until the next is there.
 * `installed` only makes it ask again: a plugin that was removed is back in the catalog.
 */
const useSearch = (text: string, all: boolean, limit: number, installed: string): Search => {
  const [search, setSearch] = React.useState<Search>({ found: null, error: "" });
  React.useEffect(() => {
    let alive = true;
    const timer = setTimeout(
      async () => {
        try {
          const found = await api().invoke("connectors:search", { text, all, limit });
          if (alive) setSearch({ found, error: "" });
        } catch (e) {
          if (alive) setSearch({ found: null, error: e instanceof Error ? e.message.replace(/^Error invoking.*?Error: /, "") : String(e) });
        }
      },
      text ? SEARCH_MS : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [text, all, limit, installed]);
  return search;
};

const MARKS: Readonly<Record<ServerState, Mark>> = {
  on: "done",
  "sign-in": "needs",
  failed: "failed",
  asks: "needs",
  off: "quiet",
  untrusted: "quiet",
  unchecked: "quiet",
  blank: "quiet",
};
const WORDS: Readonly<Record<ServerState, string>> = {
  on: "Connected",
  "sign-in": "Needs your sign-in",
  failed: "Does not answer",
  asks: "Asks for your approval in a session of the workspace folder",
  off: "Turned off in this folder",
  untrusted: "Not checked: no session has trusted this folder yet",
  unchecked: "Not checked",
  blank: "No address yet",
};
const ORIGINS: Readonly<Record<Connection["origin"], string>> = { "claude.ai": "from claude.ai", plugin: "plugin", own: "your server" };

type Standing = { readonly mark: Mark; readonly words: string };

const standingOf = (server: Server, state: Connectors): Standing => {
  if (state.signIns.some(s => s.server === server.name)) return { mark: "working", words: "Finish in your browser" };
  if (server.state === "unchecked" && state.checking) return { mark: "working", words: "Checking" };
  return { mark: MARKS[server.state], words: WORDS[server.state] };
};

/** Of a whole connection: of its only server, or of the server that is worst off. */
const wholeOf = (c: Connection, state: Connectors): Standing => {
  if (state.busy.includes(c.key)) return { mark: "working", words: "Changing" };
  if (!c.on) return { mark: "quiet", words: c.origin === "plugin" ? "Turned off" : WORDS.off };
  if (c.errors.length > 0) return { mark: "failed", words: "Did not load" };
  if (c.servers.length === 0) return { mark: "done", words: "On" };
  const all = c.servers.map(s => standingOf(s, state));
  const worst = (["needs", "working", "failed", "quiet", "done"] as const).map(m => all.find(s => s.mark === m)).find(s => s !== undefined);
  return worst ?? { mark: "done", words: "On" };
};

const Tile: React.FC<{ readonly title: string }> = props => (
  <span className="tile" aria-hidden>
    {props.title.charAt(0).toUpperCase()}
  </span>
);

const Code: React.FC<{ readonly href: string; readonly children: React.ReactNode }> = props => (
  <a className="link" href={props.href} target="_blank" rel="noreferrer">
    {props.children}
  </a>
);

/** A sign-in button, or what to do while one is under way. */
const SignInAct: React.FC<{ readonly server: Server; readonly state: Connectors }> = (props) => {
  const { server, state } = props;
  const open = state.signIns.find(s => s.server === server.name);
  if (open) {
    return (
      <>
        {open.url ? <Code href={open.url}>Open it again</Code> : null}
        {open.left
          ? (
              <button className="btn" disabled={state.checking} onClick={() => void api().invoke("connectors:refresh")}>
                Check again
              </button>
            )
          : null}
        <button className="btn quiet" onClick={() => void api().invoke("connectors:cancel-sign-in", server.name)}>
          Cancel
        </button>
      </>
    );
  }
  if (server.state !== "sign-in") return null;
  return (
    <button className="btn" onClick={() => void api().invoke("connectors:sign-in", server.name)}>
      Sign in
    </button>
  );
};

const Failure: React.FC<{ readonly text: string | undefined; readonly onClaudeAi?: boolean }> = props =>
  props.text
    ? (
        <p className="why bad">
          {props.text}
          {props.onClaudeAi
            ? (
                <>
                  {" "}
                  <Code href={CLAUDE_AI_CONNECTORS}>Connect it on claude.ai</Code>
                </>
              )
            : null}
        </p>
      )
    : null;

const PROFILE = "~/.zprofile";

const KeyHint: React.FC<{ readonly keys: readonly string[] }> = props => (
  <p className="why">
    It reads its key from
    {" "}
    <code>{props.keys.join(", ")}</code>
    , which
    {" "}
    {props.keys.length === 1 ? "is" : "are"}
    {" "}
    not set. Add
    {" "}
    <code>
      export
      {" "}
      {props.keys[0]}
      =…
    </code>
    {" "}
    to
    {" "}
    {PROFILE}
    {" "}
    and check again.
  </p>
);

type RowProps = {
  readonly connection: Connection;
  readonly state: Connectors;
  readonly lit: boolean;
  onMenu(x: number, y: number): void;
};

const ConnectionRow: React.FC<RowProps> = (props) => {
  const { connection: c, state } = props;
  const whole = wholeOf(c, state);
  const only = c.servers.length === 1 ? c.servers[0] : undefined;
  const answers = c.servers.every(s => s.state === "on");
  return (
    <div className={`conn ${props.lit ? "lit" : ""}`} data-connection={c.key}>
      <div
        className="line"
        onContextMenu={(e) => {
          e.preventDefault();
          props.onMenu(e.clientX, e.clientY);
        }}
      >
        <Dot mark={whole.mark} />
        <b className={c.on ? "" : "dim"}>{c.title}</b>
        <small title={only?.target || c.key}>{ORIGINS[c.origin]}</small>
        <span className="sp" />
        {whole.mark === "done" ? <span className="ok">{whole.words}</span> : <span className="words">{whole.words}</span>}
        {only ? <SignInAct server={only} state={state} /> : null}
        <button
          className="iconbtn"
          title="Actions"
          aria-label="Actions"
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            props.onMenu(box.left, box.bottom + 4);
          }}
        >
          <DotsIcon />
        </button>
      </div>
      {only
        ? null
        : c.servers.map((s) => {
            const own = standingOf(s, state);
            return (
              <div className="line sub" key={s.name}>
                <Dot mark={own.mark} />
                <span title={s.target}>{serverTitle(s.name)}</span>
                <span className="sp" />
                <span className="words">{own.words}</span>
                <SignInAct server={s} state={state} />
              </div>
            );
          })}
      {c.servers.map(s => (
        <React.Fragment key={s.name}>
          {s.state === "failed" && s.detail ? <p className="why">{only ? s.detail : `${serverTitle(s.name)}: ${s.detail}`}</p> : null}
          {s.name === c.key ? null : <Failure text={state.failures[s.name]} />}
        </React.Fragment>
      ))}
      {c.errors[0] ? <p className="why">{c.errors[0]}</p> : null}
      {c.on && c.keys.length > 0 && !answers ? <KeyHint keys={c.keys} /> : null}
      <Failure text={state.failures[c.key]} onClaudeAi={isOnClaudeAi(c.key)} />
    </div>
  );
};

type CardProps = {
  readonly entry: CatalogEntry;
  readonly state: Connectors;
  onAdd(entry: CatalogEntry): void;
};

const Card: React.FC<CardProps> = (props) => {
  const { entry, state } = props;
  const added = state.connections.find(c => c.key === entry.id);
  const busy = state.busy.includes(entry.id);
  const wants = added?.servers.find(s => s.state === "sign-in" || state.signIns.some(x => x.server === s.name));
  const whole = added ? wholeOf(added, state) : null;
  return (
    <div className={`card ${entry.shelf}`} data-entry={entry.id}>
      <Tile title={entry.title} />
      <div className="x">
        <div className="t">
          <b title={entry.id}>{entry.title}</b>
          {entry.shelf === "marketplace" ? <small>{entry.marketplace}</small> : null}
          {entry.code ? <Code href={entry.code}>Code</Code> : null}
        </div>
        <p title={entry.description}>{entry.description || "No description"}</p>
        {added && wants
          ? (
              <div className="acts">
                <span className="words">{whole?.words}</span>
                <SignInAct server={wants} state={state} />
              </div>
            )
          : null}
        <Failure text={state.failures[entry.id]} />
      </div>
      {busy
        ? (
            <span className="words busy">
              <Dot mark="working" />
              {added ? "Changing" : "Adding"}
            </span>
          )
        : added
          ? (
              <span className="ok">
                <Dot mark="done" />
                Added
              </span>
            )
          : (
              <button className="btn" onClick={() => props.onAdd(entry)}>
                Add
              </button>
            )}
    </div>
  );
};

type DraftProps = {
  readonly draft: ServerDraft;
  readonly state: Connectors;
  onAdded(name: string): void;
};

/** A server read from what was pasted: what it is, what is left to fill in, and Add. */
const DraftCard: React.FC<DraftProps> = (props) => {
  const { draft, state } = props;
  const [name, setName] = React.useState(draft.name);
  const [values, setValues] = React.useState<Readonly<Record<string, string>>>({});
  const fields = fieldsOf(draft.config);
  const busy = state.busy.includes(newServer(name));
  const open = !name || fields.some(f => f.required && !(values[f.id] ?? f.value).trim());
  const remote = draft.config.type !== "stdio";
  const add = async () => {
    if (await api().invoke("connectors:add-own", { name, config: fillIn(draft.config, values) })) props.onAdded(name);
  };
  return (
    <form
      className="draft"
      onSubmit={(e) => {
        e.preventDefault();
        if (!open && !busy) void add();
      }}
    >
      <p>
        {remote ? "A server at this address:" : "A server that runs on this computer, as you, each time a session starts:"}
        <code>{targetOf(draft.config)}</code>
      </p>
      <label>
        <span>Name</span>
        <input value={name} spellCheck={false} onChange={e => setName(cleanName(e.target.value) + (/[-_]$/.test(e.target.value) ? "-" : ""))} />
      </label>
      {fields.map(f => (
        <label key={f.id}>
          <span>{f.label}</span>
          <input
            type={f.secret ? "password" : "text"}
            autoComplete="off"
            spellCheck={false}
            value={values[f.id] ?? f.value}
            placeholder={f.hint || (f.id === "header:Authorization" ? "Leave empty to sign in through the browser" : "")}
            onChange={e => setValues({ ...values, [f.id]: e.target.value })}
          />
        </label>
      ))}
      <Failure text={state.failures[newServer(name)]} />
      <div className="btns">
        <button className="btn primary" disabled={open || busy}>
          {busy ? "Adding" : "Add"}
        </button>
      </div>
    </form>
  );
};

/** Open sessions that do not have the last changes: they load them on the person's word. */
const CatchUp: React.FC<{ readonly state: Connectors; readonly sessions: readonly Session[] }> = (props) => {
  const behind = props.sessions.filter(s => props.state.stale.includes(s.id));
  if (behind.length === 0) return null;
  const ready = behind.filter(s => s.status === "your-turn").length;
  const one = behind.length === 1;
  return (
    <div className="behind" role="status">
      <span>
        New sessions have what you changed.
        {" "}
        {behind.length}
        {" "}
        open session
        {one ? " does" : "s do"}
        {" "}
        not yet
        {ready === 0 ? `: ${one ? "it is" : "they are"} busy.` : "."}
      </span>
      <button
        className="btn"
        disabled={ready === 0}
        title="Types /reload-plugins in the sessions that do nothing now. Each reads its whole conversation once more with your next message, which costs usage."
        onClick={() => void api().invoke("connectors:catch-up")}
      >
        Reload
        {" "}
        {ready === behind.length || ready === 0 ? (one ? "it" : "them") : ready}
      </button>
    </div>
  );
};

const warnOf = (entry: CatalogEntry): string =>
  [
    `Add “${entry.title}” from the open directory?`,
    "Anyone can publish there. A plugin can run commands on this computer and tell your sessions what to do, so look at its code first.",
    entry.code,
  ]
    .filter(Boolean)
    .join("\n\n");

type ConnectorsPageProps = {
  readonly sessions: readonly Session[];
  readonly menuKey: string | null;
  onMenu(menu: MenuState): void;
  onToast(text: string): void;
};

export const ConnectorsPage: React.FC<ConnectorsPageProps> = (props) => {
  const state = useConnectors();
  const [text, setText] = React.useState("");
  const [all, setAll] = React.useState(false);
  const [limit, setLimit] = React.useState(SHOWN);
  const [asking, setAsking] = React.useState<string | null>(null);
  const drafts = React.useMemo(() => readDrafts(text), [text]);
  const installed = state.connections.filter(c => c.origin === "plugin").map(c => c.key).join();
  const search = useSearch(drafts.length > 0 ? "" : text.trim(), all, limit, installed);
  const found = search.found;
  const typed = text.trim() !== "";

  const add = async (entry: CatalogEntry) => {
    if (entry.shelf === "directory" && !window.confirm(warnOf(entry))) return;
    if (await api().invoke("connectors:add", entry.id)) setAsking(entry.id);
  };

  const remove = (c: Connection) => {
    const goes = c.origin === "plugin" ? "Everything it brought goes with it: servers, skills, commands." : "Its address and sign-in are forgotten.";
    if (window.confirm(`Remove “${c.title}”?\n\nYour Claude Code loses it in every folder and terminal. ${goes}`)) {
      void api().invoke("connectors:remove", c.key);
    }
  };

  const itemsOf = (c: Connection): readonly MenuItem[] => {
    const signed = c.servers.filter(s => s.state === "on" && !isOnClaudeAi(s.name) && /^https?:/.test(s.target));
    return [
      {
        label: "Check again",
        onPick() {
          api().invoke("connectors:refresh");
        },
      },
      ...(c.options
        ? [{
            label: "Options…",
            onPick() {
              return setAsking(c.key);
            },
          }]
        : []),
      ...signed.map(s => ({
        label: signed.length === 1 ? "Sign out" : `Sign out of ${serverTitle(s.name)}`,
        onPick() {
          api().invoke("connectors:sign-out", s.name);
        },
      })),
      ...(c.origin === "claude.ai"
        ? [{
            label: "Manage on claude.ai",
            onPick() {
              window.open(CLAUDE_AI_CONNECTORS, "_blank");
            },
          }]
        : []),
      ...(c.origin === "plugin" && c.removable
        ? [{
            label: c.on ? "Turn off" : "Turn on",
            onPick() {
              api().invoke("connectors:turn", c.key, !c.on);
            },
          }]
        : []),
      ...(c.removable
        ? (["line", {
            label: "Remove…",
            danger: true,
            onPick() {
              return remove(c);
            },
          }] as const)
        : []),
    ];
  };

  const cards = (entries: readonly CatalogEntry[]) => (
    <div className="cards">
      {entries.map(entry => (
        <Card key={entry.id} entry={entry} state={state} onAdd={e => void add(e)} />
      ))}
    </div>
  );
  const more = found ? found.more + found.moreOthers : 0;

  return (
    <>
      <header className="head">
        <div className="crumbs">
          <b>Connectors</b>
        </div>
      </header>
      <div className="scroll">
        <div className="tpage conns">
          <h1>Connectors</h1>
          <p className="brief">
            Services and plugins your sessions can use. They belong to your Claude Code: what you add here works in any terminal
            too.
          </p>
          <CatchUp state={state} sessions={props.sessions} />
          <section>
            <h3>
              Connected
              {state.checkedAt ? <small>{state.connections.length || "nothing yet"}</small> : null}
              <span className="sp" />
              <button className="link" disabled={state.checking} onClick={() => void api().invoke("connectors:refresh")}>
                {state.checking ? "Checking…" : "Check again"}
              </button>
            </h3>
            {state.error
              ? (
                  <p className="why bad">
                    Claude Code did not answer:
                    {" "}
                    {state.error}
                  </p>
                )
              : null}
            {state.connections.map(c => (
              <ConnectionRow
                key={c.key}
                connection={c}
                state={state}
                lit={props.menuKey === `connector:${c.key}`}
                onMenu={(x, y) => props.onMenu({ key: `connector:${c.key}`, x, y, items: itemsOf(c) })}
              />
            ))}
            {state.notes.map(note => (
              <p className="why" key={note}>
                {note}
              </p>
            ))}
          </section>
          <section>
            <h3>
              Add
              <span className="sp" />
              {typed
                ? null
                : (
                    <span className="seg">
                      <button className={all ? "" : "on"} title="What connects a service" onClick={() => setAll(false)}>
                        Services
                      </button>
                      <button className={all ? "on" : ""} title="Skills, commands and agents too" onClick={() => setAll(true)}>
                        All plugins
                      </button>
                    </span>
                  )}
            </h3>
            <label className="cfind">
              <SearchIcon />
              <input
                value={text}
                spellCheck={false}
                placeholder="Search, or paste an address, a command or JSON from a guide"
                onChange={(e) => {
                  setText(e.target.value);
                  setLimit(SHOWN);
                }}
              />
            </label>
            {drafts.length > 0
              ? (
                  drafts.map(draft => (
                    <DraftCard
                      key={JSON.stringify(draft)}
                      draft={draft}
                      state={state}
                      onAdded={(name) => {
                        // Something else may be in the field by now.
                        if (drafts.length === 1) setText(now => (now === text ? "" : now));
                        props.onToast(`“${name}” is added. New sessions have it.`);
                      }}
                    />
                  ))
                )
              : search.error
                ? (
                    <p className="why bad">
                      The catalog could not be read:
                      {" "}
                      {search.error}
                    </p>
                  )
                : !found
                    ? (
                        <p className="none">Reading the catalog…</p>
                      )
                    : (
                        <>
                          {cards(found.entries)}
                          {found.others.length > 0
                            ? (
                                <>
                                  <h3 className="shelf">
                                    Open directory
                                    <small>anyone can publish here: look at the code first</small>
                                  </h3>
                                  {cards(found.others)}
                                </>
                              )
                            : null}
                          {found.entries.length + found.others.length === 0
                            ? (
                                <p className="none">
                                  {typed
                                    ? "Nothing is called that. If the service has a guide for Claude Code, paste its address or command here."
                                    : "The catalog is empty. Claude Code fetches it when it first runs in a terminal."}
                                </p>
                              )
                            : null}
                          {more > 0
                            ? (
                                <button className="btn quiet" onClick={() => setLimit(limit * 2)}>
                                  Show more
                                  {" "}
                                  <small>{more}</small>
                                </button>
                              )
                            : null}
                        </>
                      )}
          </section>
        </div>
      </div>
      {asking
        ? (
            <PluginOptions
              id={asking}
              title={state.connections.find(c => c.key === asking)?.title ?? asking}
              failure={state.failures[asking]}
              onClose={() => setAsking(null)}
            />
          )
        : null}
    </>
  );
};

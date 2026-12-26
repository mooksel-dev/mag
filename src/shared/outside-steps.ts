import type { ChatTool } from "./transcript.ts";

// Which steps changed something outside this computer: a push, a deploy, a record in somebody's service. The person
// should see that in words, for it cannot be taken back by looking at the files. It is read off the commands and the
// names of the tools, so it can miss one; it never says one that was not called.

/** Where a command begins in a line of shell. */
const AT = String.raw`(?:^|[;&|(\n])\s*(?:[A-Z_]+=\S+\s+|env\s+(?:-u\s+\S+\s+)*|sudo\s+|npx\s+(?:--?\S+\s+)*|pnpm\s+(?:exec|dlx)\s+)*`;

const COMMANDS: readonly { readonly is: RegExp; say(found: RegExpExecArray): string }[] = [
  {
    is: new RegExp(`${AT}git\\s+(?:-C\\s+\\S+\\s+)?push\\b`),
    say() {
      return "pushed to git";
    },
  },
  {
    is: new RegExp(`${AT}gh\\s+(pr|issue|release|repo|secret|variable|label|gist|workflow|run)\\s+(create|merge|close|reopen|edit|comment|review|delete|set|remove|run|rerun|cancel|upload|rename|archive)\\b`),
    say(m) {
      return `GitHub: ${m[1]} ${m[2]}`;
    },
  },
  {
    is: new RegExp(`${AT}gh\\s+api\\s[^\\n;|]*(?:-X|--method)[ =]?["']?(POST|PUT|PATCH|DELETE)`),
    say() {
      return "GitHub: changed something";
    },
  },
  {
    is: new RegExp(`${AT}(npm|pnpm|yarn|cargo|gem)\\s+publish\\b`),
    say(m) {
      return `published with ${m[1]}`;
    },
  },
  {
    is: new RegExp(`${AT}(wrangler|firebase|vercel|netlify|fly|flyctl|railway|cf|serverless|sst|cdk)\\s+(?:[\\w:-]+\\s+)?(deploy|publish|--prod)\\b`),
    say(m) {
      return `deployed with ${m[1]}`;
    },
  },
  {
    is: new RegExp(`${AT}(terraform|pulumi)\\s+(apply|destroy|up)\\b`),
    say(m) {
      return `${m[1]} ${m[2]}`;
    },
  },
  {
    is: new RegExp(`${AT}(kubectl|helm)\\s+(apply|delete|create|scale|rollout|install|upgrade|uninstall|patch)\\b`),
    say(m) {
      return `${m[1]} ${m[2]}`;
    },
  },
  {
    is: new RegExp(`${AT}docker\\s+push\\b`),
    say() {
      return "pushed a docker image";
    },
  },
  {
    is: new RegExp(`${AT}curl\\s[^\\n;|]*(?:-X|--request)[ =]?["']?(POST|PUT|PATCH|DELETE)\\b[^\\n;|]*?https?://([\\w.-]+)`),
    say(m) {
      return `${m[1]} to ${m[2]}`;
    },
  },
  {
    is: new RegExp(`${AT}curl\\s[^\\n;|]*?https?://([\\w.-]+)[^\\n;|]*(?:-X|--request)[ =]?["']?(POST|PUT|PATCH|DELETE)\\b`),
    say(m) {
      return `${m[2]} to ${m[1]}`;
    },
  },
];

const HERE = /\b(localhost|127\.0\.0\.1|0\.0\.0\.0)\b/;

const ofCommand = (command: string): readonly string[] =>
  /--dry-run\b/.test(command)
    ? []
    : [...new Set(COMMANDS.flatMap(({ is, say }) => {
        const found = is.exec(command);
        return found ? [say(found)] : [];
      }))].filter(label => !HERE.test(label));

/** Servers that act on this computer, or only show pages. */
const LOCAL = /^mag$|browser|chrome|playwright|puppeteer|computer|simulator|preview|terminal|visualize|ide$|ccd/i;
const READS = /^(get|list|search|read|query|find|fetch|docs?|guide|describe|show|view|check|count|whoami|status|lookup|resolve|retrieve|download|export|open|browse|suggest|explain|validate|preview)(_|$)|_(get|list|search|read|status)$/i;
/** Tools that take a program: only what is in it says whether it changed anything. */
const PROGRAMS = /^(execute|run|eval|request|call|api)(_|$)/i;
const METHOD = /method["']?\s*:\s*["'`](POST|PUT|PATCH|DELETE)["'`]/gi;
const DONE: Readonly<Record<string, string>> = { POST: "added", PUT: "set", PATCH: "changed", DELETE: "deleted" };

/** "claude_ai_Cloudflare" and "plugin_github_github" by the name a person knows. */
export const serverTitle = (server: string): string => {
  const name = server.replace(/^claude_ai_/, "").replace(/^plugin_(?:.*_)?(?=[^_]+$)/, "").replace(/[_-]+/g, " ").trim();
  // An id says nothing to anybody.
  return /^[0-9a-f ]{20,}$/i.test(name) ? "a connector" : name.charAt(0).toUpperCase() + name.slice(1);
};

/** The last part of an address that is a word: ".../workers/domains/${id}" is about domains. */
const thingIn = (program: string, from: number): string => {
  const near = program.slice(Math.max(0, from - 300), from + 300);
  const path = [...near.matchAll(/["'`]((?:https?:\/\/[^/"'`\s]+)?\/[^"'`\s]+)["'`]/g)].map(m => m[1] ?? "").at(-1) ?? "";
  const word = path.split(/[/?]/).filter(p => /^[a-z][a-z_-]{2,}$/i.test(p)).at(-1) ?? "";
  return word.replace(/[_-]+/g, " ");
};

const ofConnector = (server: string, tool: string, input: string): readonly string[] => {
  if (LOCAL.test(server) || READS.test(tool)) return [];
  const title = serverTitle(server);
  if (!PROGRAMS.test(tool)) return [`${title}: ${tool.replace(/[_-]+/g, " ")}`];
  // What it was given is kept as JSON: its quotes are escaped there.
  const program = input.replace(/\\(["'`])/g, "$1");
  return [...program.matchAll(METHOD)].map(m => `${title}: ${DONE[(m[1] ?? "").toUpperCase()] ?? "changed"} ${thingIn(program, m.index ?? 0) || "something"}`);
};

/** What one step changed outside; nothing for most. */
export const outsideOf = (tool: ChatTool): readonly string[] => {
  if (tool.name === "Bash") return ofCommand(tool.input);
  const [, server, name] = /^mcp__(.+?)__(.+)$/.exec(tool.name) ?? [];
  return server && name ? ofConnector(server, name, tool.input) : [];
};

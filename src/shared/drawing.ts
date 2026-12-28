// A drawing in the chat: what a session's agent gave mag's draw tool, one <svg> or a piece of HTML. It is shown in a
// frame of its own, with mag's colours and no way out: no network, no mag, no files (main/drawings.ts).

/** The tool as the harness names it. */
export const DRAW_TOOL = "mcp__mag__draw";
export const DRAWING_SCHEME = "mag-drawing";
/** The width of the conversation: a picture this wide is shown as it was drawn. */
export const DRAWING_WIDTH = 700;
export const DRAWING_MAX_CHARS = 200_000;

/** Where the window finds the drawing a call of a session made. */
export const drawingUrl = (session: string, call: string): string =>
  `${DRAWING_SCHEME}://${encodeURIComponent(session)}/${encodeURIComponent(call)}`;

/** Whether the code is a picture as it is: an `<svg>`, after a declaration and comments at most. */
export const isSvg = (code: string): boolean => {
  let rest = code.trimStart().replace(/^<\?xml[^>]*>/i, "").trimStart();
  // Comment by comment: one pattern for "any number of comments" takes for ever on a long text that only opens them.
  while (rest.startsWith("<!--")) {
    const end = rest.indexOf("-->");
    if (end < 0) return false;
    rest = rest.slice(end + 3).trimStart();
  }
  return /^<svg[\s>]/i.test(rest);
};

const DARK = `color-scheme:dark;--bg:#19191b;--surface:#232326;--text:#e8e8ea;--muted:#a3a3aa;--line:rgb(255 255 255/.16);
--gray:#a3a3aa;--blue:#78b9ff;--green:#55d6ab;--purple:#bda8ff;--red:#ff8f7a;--yellow:#f7c744;`;
const LIGHT = `color-scheme:light;--bg:#ffffff;--surface:#f3f3f4;--text:#1a1a1c;--muted:#56565c;--line:rgb(20 20 24/.17);
--gray:#6c6c73;--blue:#1a62bd;--green:#0a6e51;--purple:#6246c9;--red:#ad3820;--yellow:#8a5f00;`;

export type DrawingTheme = "dark" | "light";

/** mag's colours by name: the ones of a theme, or those the app shows now. */
const colours = (theme?: DrawingTheme): string =>
  theme ? `:root{${theme === "dark" ? DARK : LIGHT}}` : `:root{${DARK}}@media (prefers-color-scheme:light){:root{${LIGHT}}}`;

// Inherited where it can be: a rule of its own would win over what an element says in its attributes.
const SVG_STYLE = `
svg{font:400 14px system-ui,-apple-system,sans-serif;fill:var(--text);color:var(--text)}
.node,.tone{--tone:var(--gray)}
.gray{--tone:var(--gray)}.blue{--tone:var(--blue)}.green{--tone:var(--green)}
.purple{--tone:var(--purple)}.red{--tone:var(--red)}.yellow{--tone:var(--yellow)}
.node>:is(rect,circle,ellipse,polygon,path):not([fill]){fill:color-mix(in srgb,var(--tone) 17%,var(--bg));stroke:color-mix(in srgb,var(--tone) 55%,var(--bg))}
.node>text:not([fill]){fill:color-mix(in srgb,var(--tone) 22%,var(--text))}
.t{font-weight:600}
.s{font-size:12.5px}
text.s:not([fill]){fill:var(--muted)}
.node>text.s:not([fill]){fill:color-mix(in srgb,var(--tone) 62%,var(--text))}
.fill{fill:var(--tone,var(--gray))}
.stroke{fill:none;stroke:var(--tone,var(--gray));stroke-width:2}
.grid{fill:none;stroke:var(--line)}
.arrow,.link{fill:none;stroke:var(--muted);stroke-width:1.5}
.arrow{marker-end:url(#arrow)}
.arrow.both{marker-start:url(#arrow)}
.dash{stroke-dasharray:5 4}`;

const ARROW
  = "<marker id=\"arrow\" viewBox=\"0 0 10 10\" refX=\"8.500\" refY=\"5\" markerWidth=\"7\" markerHeight=\"7\" orient=\"auto-start-reverse\"><path d=\"M1.500 1.500 8.500 5l-7 3.500\" style=\"fill:none;stroke:var(--muted);stroke-width:1.600;stroke-linecap:round;stroke-linejoin:round\"/></marker>";

const PAGE_STYLE = `
*{box-sizing:border-box}
html,body{margin:0;background:transparent}
body{color:var(--text);font:14px/1.5 system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased}
#drawing{display:flow-root;padding:1px}
#drawing>svg:only-of-type{display:block;width:100%;height:auto;margin:0 auto}
h1,h2,h3{font-weight:600;line-height:1.3;margin:0 0 8px}h1{font-size:20px}h2{font-size:17px}h3{font-size:15px}
p{margin:0 0 10px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
button,input,select,textarea{font:inherit;color:inherit;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:5px 11px}
input[type=range]{padding:0;border:0;background:none;accent-color:var(--blue)}input:is([type=checkbox],[type=radio]){accent-color:var(--blue)}
button{cursor:pointer;font-weight:500}button:hover{border-color:var(--muted)}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px 10px;border-bottom:1px solid var(--line)}th{color:var(--muted);font-weight:500}
code,pre{font:12.5px/1.5 Menlo,Monaco,monospace}`;

const FULL_STYLE = `
html,body{height:100%}
body{display:grid;padding:24px;align-content:safe center}
body:has(#drawing>svg:only-child) #drawing,body:has(#drawing>svg:only-child) #drawing>svg{height:calc(100vh - 50px);width:100%}`;

// The window that shows the frame asks for nothing: the frame says how tall it is, and that Esc was pressed in it.
const TELL = `(()=>{const root=document.getElementById('drawing');
const tell=()=>parent.postMessage({magDrawing:Math.ceil(Math.max(root.scrollHeight,root.getBoundingClientRect().height))},'*');
new ResizeObserver(tell).observe(root);addEventListener('load',tell);
addEventListener('keydown',(e)=>{if(e.key==='Escape')parent.postMessage({magDrawing:'close'},'*')})})()`;

type PageOptions = {
  /** As large as its window, not as wide as the conversation. */
  readonly full?: boolean;
  readonly theme?: DrawingTheme;
};

/** The page a drawing is shown as. */
export const drawingPage = (code: string, options: PageOptions = {}): string =>
  [
    "<!doctype html><html><head><meta charset=\"utf-8\"><style>",
    colours(options.theme),
    SVG_STYLE,
    PAGE_STYLE,
    options.full ? FULL_STYLE : "",
    `</style></head><body><svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${ARROW}</defs></svg>`,
    `<div id="drawing">${code.replace(/^\s*<\?xml[^>]*>/, "")}</div><script>${TELL}</script></body></html>`,
  ].join("");

/** What the page of a drawing may load and do, as its own Content-Security-Policy: run what it holds, and nothing else. */
export const DRAWING_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "font-src data:",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

/** The drawing as a file that stands by itself, in the colours of a theme. */
export const drawingFile = (title: string, code: string, theme: DrawingTheme): string => {
  if (!isSvg(code)) return drawingPage(code, { theme }).replace("<head>", `<head><title>${title.replace(/[<&]/g, "")}</title>`);
  return code
    .replace(/^[\s\S]*?(?=<svg)/i, "")
    .replace(/<svg([^>]*)>/i, (_, attributes: string) => {
      const named = /\sxmlns=/.test(attributes) ? attributes : ` xmlns="http://www.w3.org/2000/svg"${attributes}`;
      return `<svg${named}><style>${colours(theme)}${SVG_STYLE}svg{background:var(--bg)}</style><defs>${ARROW}</defs>`;
    });
};

/** A name for its file: the title without what a file name cannot hold. */
export const drawingFileName = (title: string): string => title.replace(/[/\\:*?"<>|\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Drawing";

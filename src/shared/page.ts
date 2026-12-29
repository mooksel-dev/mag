// A page of the disk (an HTML file) as the viewer shows it: served under an address of its own and shown in a sandboxed
// frame. Every folder of pages has a name there, so its pages are of another origin than mag and than any other folder's.

export const PAGE_SCHEME = "mag-page";

export const isPage = (name: string): boolean => /\.html?$/i.test(name);

/** Where the window finds a file of the folder that has this name. */
export const pageUrl = (folder: string, file: string): string => `${PAGE_SCHEME}://${folder}/${file.split("/").map(encodeURIComponent).join("/")}`;

/**
 * What a page may load and do, as its Content-Security-Policy: run what it holds, and take styles, scripts, pictures,
 * fonts and sound from its own folder. Nothing from anywhere else: it sends no form and asks the network for nothing.
 */
export const pagePolicy = (origin: string): string =>
  [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${origin}`,
    `style-src 'unsafe-inline' ${origin}`,
    `img-src data: blob: ${origin}`,
    `font-src data: ${origin}`,
    `media-src data: blob: ${origin}`,
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");

/**
 * What that policy does not speak of is a connection that is no request for a file: WebRTC asks servers of its own. This
 * second header of the page, `Connection-Allowlist`, lets it connect to its own origin alone.
 */
export const PAGE_CONNECTS = "(response-origin)";

/**
 * Runs in the page, before anything of the page's own. The frame itself goes nowhere: a link the person clicks is told
 * to the window, which opens it, and so is Esc, which closes the viewer. A link within the page ("#prices") is the page's.
 *
 * The page's own scripts must not be able to say the same, so every word is signed with a key they cannot learn. The
 * script takes itself out of the document at once, keeps the key and all it calls in itself, and speaks only of what
 * the browser says a person did (`isTrusted`). A page can still make any real click in it count as a link of its own
 * choice: that is a link.
 */
export const pageTells = (key: string): string => {
  // The key stands in the script as it is written here, so it is made of what cannot end a string or a script.
  if (!/^[\w-]+$/.test(key)) throw new Error("A page's key is letters, digits and hyphens");
  return `(()=>{const key='${key}',up=parent,apply=Reflect.apply,El=Element,closest=El.prototype.closest,attr=El.prototype.getAttribute;
document.currentScript.remove();
const tell=(magPage)=>up.postMessage({magPage,key},'*');
addEventListener('click',(e)=>{if(!e.isTrusted||e.defaultPrevented||e.button!==0)return;
const a=e.target instanceof El?apply(closest,e.target,['a[href]']):null;const raw=a?apply(attr,a,['href']):'';
if(!raw||raw[0]==='#')return;e.preventDefault();tell({raw})});
addEventListener('keydown',(e)=>{if(e.isTrusted&&e.key==='Escape'&&!e.defaultPrevented)tell('close')})})()`;
};

/** Where a page's doctype ends, after the comments and the space that may stand before it; 0 when it has none. */
const afterDoctype = (html: string): number => {
  let at = html.startsWith("\uFEFF") ? 1 : 0;
  for (;;) {
    while (at < html.length && html.charAt(at).trim() === "") at++;
    if (!html.startsWith("<!--", at)) break;
    const end = html.indexOf("-->", at + 4);
    if (end < 0) return 0;
    at = end + 3;
  }
  const end = html.slice(at, at + 9).toLowerCase() === "<!doctype" ? html.indexOf(">", at) : -1;
  return end < 0 ? 0 : end + 1;
};

/** The page with that script as the first thing in it: after the doctype, which has to stay first. */
export const withTells = (html: string, key: string): string => {
  const first = afterDoctype(html);
  return `${html.slice(0, first)}<script>${pageTells(key)}</script>${html.slice(first)}`;
};

/** What a page told the window, when it is signed with the page's key; undefined for anything else in a message. */
export const toldBy = (key: string, data: unknown): unknown => {
  const said = typeof data === "object" && data !== null ? (data as { readonly magPage?: unknown; readonly key?: unknown }) : null;
  return said !== null && key !== "" && said.key === key ? said.magPage : undefined;
};

/** Where a link leads: to a file on the disk, for the viewer, or out to the browser. */
export type Linked = { readonly kind: "file"; readonly path: string } | { readonly kind: "link"; readonly url: string };

const decoded = (path: string): string => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/** What a page said of a link that was clicked in it, as it is written there: read from the page's own file. */
export const linkedFrom = (pageFile: string, said: unknown): Linked | null => {
  const raw = typeof said === "object" && said !== null ? (said as { readonly raw?: unknown }).raw : undefined;
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 4000) return null;
  if (/^(?:https?|mailto):/i.test(raw)) return { kind: "link", url: raw };
  // Any other scheme ("javascript:", "data:") leads nowhere from here.
  if (/^[a-z][\w+.-]*:/i.test(raw) && !/^file:\/\//i.test(raw)) return null;
  const from = `file://${pageFile.split("/").map(encodeURIComponent).join("/")}`;
  try {
    const to = new URL(raw, from);
    return to.protocol === "file:" ? { kind: "file", path: decoded(to.pathname) } : null;
  } catch {
    return null;
  }
};

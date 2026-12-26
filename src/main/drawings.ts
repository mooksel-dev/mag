import { BrowserWindow, protocol, session } from "electron";
import {
  DRAWING_POLICY,
  DRAWING_SCHEME,
  DRAWING_WIDTH,
  drawingPage,
  type DrawingTheme,
} from "../shared/drawing.ts";

// The drawings of the chat, each served as a page of its own origin. The chat shows it in a sandboxed frame, so what an
// agent drew runs beside mag and not in it: the page's policy lets it load nothing, and the window's own policy
// (index.html) keeps the frame from going anywhere else.

/** Before the app is ready: a scheme that behaves like the web's, so its pages have origins. */
export const allowDrawings = () =>
  protocol.registerSchemesAsPrivileged([{ scheme: DRAWING_SCHEME, privileges: { standard: true, secure: true } }]);

const page = (html: string, status = 200): Response =>
  new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": DRAWING_POLICY } });

/** `find`: what a call of a session drew; null when there is no such call. */
export const serveDrawings = (find: (session: string, call: string) => string | null) =>
  protocol.handle(DRAWING_SCHEME, (request) => {
    const url = new URL(request.url);
    const code = find(decodeURIComponent(url.host), decodeURIComponent(url.pathname.slice(1)));
    return code === null ? page("", 404) : page(drawingPage(code, { full: url.searchParams.has("full") }));
  });

const PADDING = 28;
const SETTLE_MS = 150;
const LOAD_MS = 5000;
/** A picture taller than this is cut: a page that grows with its window has no end. */
const TALLEST = 6000;
/** Its own session: no cookies, no cache, and nothing it asks for is answered. */
const PARTITION = "mag-drawings";

const wait = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/** Opens the drawing in a window nobody sees, lets `use` look at it, and closes it. */
const inHiddenWindow = async <T>(html: string, use: (window: BrowserWindow, errors: readonly string[]) => Promise<T>): Promise<T> => {
  const own = session.fromPartition(PARTITION);
  own.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith("data:") }));
  const window = new BrowserWindow({
    show: false,
    width: DRAWING_WIDTH + 2 * PADDING,
    height: 800,
    useContentSize: true,
    webPreferences: { partition: PARTITION, sandbox: true, backgroundThrottling: false },
  });
  const errors: string[] = [];
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") errors.push(details.message);
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  try {
    const policy = `<meta http-equiv="Content-Security-Policy" content="${DRAWING_POLICY}">`;
    const document = html.replace("<head>", `<head>${policy}<style>body{padding:0 ${PADDING}px!important}</style>`);
    const loaded = window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(document)}`);
    // Given up on, it fails once more when the window goes.
    loaded.catch(() => undefined);
    await Promise.race([loaded, wait(LOAD_MS).then(() => Promise.reject(new Error("It does not finish loading: does a script run without end?")))]);
    await wait(SETTLE_MS);
    return await use(window, errors);
  } finally {
    window.destroy();
  }
};

// Runs in the page. Words that leave their box or lie on each other are what goes wrong in a drawing made blind.
const LOOK = `(() => {
  const root = document.getElementById('drawing'), found = []
  const said = (t) => '"' + t.textContent.trim().replace(/\\s+/g, ' ').slice(0, 40) + '"'
  const box = (e) => e.getBoundingClientRect()
  const pictures = [...root.querySelectorAll('svg')].filter((s) => !s.parentElement.closest('svg'))
  for (const svg of pictures) {
    const all = box(svg)
    if (!svg.getAttribute('viewBox') && !svg.closest('button')) found.push('the <svg> has no viewBox')
    const texts = [...svg.querySelectorAll('text')].filter((t) => t.textContent.trim() && box(t).width > 0)
    for (const t of texts) {
      const b = box(t)
      if (b.left < all.left - 1 || b.right > all.right + 1 || b.top < all.top - 1 || b.bottom > all.bottom + 1) { found.push(said(t) + ' is cut off by the edge of the picture'); continue }
      const shape = t.parentElement.matches('.node') && [...t.parentElement.children].find((e) => e.matches('rect'))
      const s = shape && box(shape)
      if (s && (b.left < s.left + 3 || b.right > s.right - 3)) found.push(said(t) + ' is ' + Math.ceil(b.width) + ' wide and does not fit its box of ' + Math.floor(s.width))
      else if (s && (b.top < s.top - 1 || b.bottom > s.bottom + 1)) found.push(said(t) + ' runs out of its box above or below')
    }
    texts.forEach((t, i) => texts.slice(i + 1).forEach((u) => {
      const a = box(t), b = box(u)
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 5) found.push(said(t) + ' and ' + said(u) + ' lie on each other')
    }))
  }
  if (root.scrollWidth > root.clientWidth + 2) found.push('it is ' + root.scrollWidth + ' wide, and the chat shows ' + root.clientWidth)
  if (box(root).height < 8 && root.scrollHeight < 8) found.push('nothing is to be seen')
  return found
})()`;

const PROBLEMS_TOLD = 6;

/** What is wrong with a drawing, as whoever drew it would want to know; empty when it can be shown. */
export const lookAtDrawing = (code: string): Promise<readonly string[]> =>
  inHiddenWindow(drawingPage(code), async (window, errors) => {
    const found = (await window.webContents.executeJavaScript(LOOK)) as readonly string[];
    const scripts = [...new Set(errors)].map(e => (e.includes("Content Security Policy") ? `it loads something, and a drawing has no network: ${e.slice(0, 160)}` : e.slice(0, 200)));
    return [...scripts, ...found].slice(0, PROBLEMS_TOLD);
  });

/** The drawing as a PNG, with some room around it. */
export const pictureOf = (code: string, theme: DrawingTheme): Promise<Buffer> =>
  inHiddenWindow(drawingPage(code, { theme }).replace("</style>", `html{background:var(--bg)!important}body{padding-block:${PADDING}px!important}</style>`), async (window) => {
    const height = (await window.webContents.executeJavaScript("document.body.scrollHeight")) as number;
    window.setContentSize(DRAWING_WIDTH + 2 * PADDING, Math.min(TALLEST, height));
    await wait(SETTLE_MS);
    return (await window.webContents.capturePage(undefined, { stayHidden: true })).toPNG();
  });

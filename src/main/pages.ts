import { randomUUID } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { PAGE_CONNECTS, PAGE_SCHEME, pagePolicy, pageUrl, withTells } from "../shared/page.ts";

// The pages of the disk the viewer shows as pages. A page may come from an answer of Claude, or from anywhere: it runs
// beside mag and not in it. The viewer shows it in a sandboxed frame, under an address that names the page's folder by a
// random name. From there it gets what stands in that folder and is of a kind a page loads, and nothing else; its two
// policies (shared/page.ts) let it ask the network for nothing, and the window's own keeps the frame from going elsewhere.

/** What a page loads, by the file's ending. Anything else in its folder is not served to it. */
const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".bmp": "image/bmp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
};

/** A file larger than this is not served: neither a page, nor what a page loads. */
export const PAGE_LIMIT = 50_000_000;

const typeOf = (file: string): string | undefined => TYPES[extname(file).toLowerCase()];

/** What a folder that has pages shown is called in an address, and the key its pages sign their words with. */
type Shown = { readonly folder: string; readonly name: string; readonly key: string };

const BY_NAME = new Map<string, Shown>();
const BY_FOLDER = new Map<string, Shown>();

/** Where the viewer shows a page, and the key the page's words to the window are signed with; null when the file is not there. */
export const showPage = (file: string): { readonly url: string; readonly key: string } | null => {
  try {
    const real = realpathSync(file);
    const folder = dirname(real);
    const shown = BY_FOLDER.get(folder) ?? { folder, name: randomUUID(), key: randomUUID() };
    BY_FOLDER.set(folder, shown);
    BY_NAME.set(shown.name, shown);
    return { url: pageUrl(shown.name, basename(real)), key: shown.key };
  } catch {
    return null;
  }
};

const isHidden = (path: string): boolean => path.split(sep).some(part => part.startsWith("."));

/** The file of its folder a page asks for; null for what is outside of the folder, hidden, or of no kind a page loads. */
export const fileOfPage = (folder: string, pathname: string): string | null => {
  try {
    const asked = decodeURIComponent(pathname);
    // By its real place as well as by its name: a link in the folder is no way out of it, and none to what is hidden.
    const real = realpathSync(join(folder, asked));
    if (!real.startsWith(folder + sep) || isHidden(asked) || isHidden(relative(folder, real))) return null;
    const stat = statSync(real);
    return typeOf(asked) && typeOf(real) && stat.isFile() && stat.size <= PAGE_LIMIT ? real : null;
  } catch {
    return null;
  }
};

/** What a page may read of its folder, not only show or run: a font and a module are asked for as from a stranger. */
const READABLE = /^(?:font\/|text\/javascript)/;

/** Answers a request of a page's frame. */
export const answerPage = (address: string): Response => {
  const url = new URL(address);
  const shown = BY_NAME.get(url.host);
  const file = shown ? fileOfPage(shown.folder, url.pathname) : null;
  const type = file ? typeOf(file) : undefined;
  if (!shown || !file || !type) return new Response("", { status: 404 });
  const headers = {
    "content-type": type,
    "content-security-policy": pagePolicy(`${PAGE_SCHEME}://${url.host}`),
    "connection-allowlist": PAGE_CONNECTS,
    "x-dns-prefetch-control": "off",
    "x-content-type-options": "nosniff",
    // The frame is sandboxed, so its origin is nobody's. A picture or a stylesheet it shows without reading it, as a
    // page opened from the disk in a browser does.
    ...(READABLE.test(type) && { "access-control-allow-origin": "*" }),
    "cache-control": "no-store",
  };
  const bytes = readFileSync(file);
  return new Response(type.startsWith("text/html") ? withTells(bytes.toString("utf8"), shown.key) : new Uint8Array(bytes), { headers });
};

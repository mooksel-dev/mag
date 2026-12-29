import { randomUUID } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, join, sep } from "node:path";
import { PAGE_SCHEME, PAGE_TELLS, pagePolicy, pageUrl } from "../shared/page.ts";

// The pages of the disk the viewer shows as pages. A page may come from an answer of Claude, or from anywhere: it runs
// beside mag and not in it. The viewer shows it in a sandboxed frame, under an address that names the page's folder by a
// random name. From there it gets what stands in that folder and is of a kind a page loads, and nothing else; its policy
// (shared/page.ts) lets it ask the network for nothing, and the window's own policy keeps the frame from going elsewhere.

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

const LIMIT = 50_000_000;

const typeOf = (file: string): string | undefined => TYPES[extname(file).toLowerCase()];

/** The folders that have pages shown, by the name each has in an address, and the other way round. */
const FOLDERS = new Map<string, string>();
const NAMES = new Map<string, string>();

/** The address the viewer shows a page at; "" when the file is not there. */
export const showPage = (file: string): string => {
  try {
    const real = realpathSync(file);
    const folder = dirname(real);
    const name = NAMES.get(folder) ?? randomUUID();
    NAMES.set(folder, name);
    FOLDERS.set(name, folder);
    return pageUrl(name, basename(real));
  } catch {
    return "";
  }
};

/** The file of its folder a page asks for; null for what is outside of the folder, hidden, or of no kind a page loads. */
export const fileOfPage = (folder: string, pathname: string): string | null => {
  try {
    const asked = decodeURIComponent(pathname);
    if (asked.split("/").some(part => part.startsWith("."))) return null;
    // By its real place: a link that leads out of the folder is no way out of it.
    const real = realpathSync(join(folder, asked));
    const stat = statSync(real);
    return real.startsWith(folder + sep) && typeOf(asked) && typeOf(real) && stat.isFile() && stat.size <= LIMIT ? real : null;
  } catch {
    return null;
  }
};

/** Answers a request of a page's frame. */
export const answerPage = (address: string): Response => {
  const url = new URL(address);
  const folder = FOLDERS.get(url.host);
  const file = folder ? fileOfPage(folder, url.pathname) : null;
  const type = file ? typeOf(file) : undefined;
  if (!file || !type) return new Response("", { status: 404 });
  const headers = {
    "content-type": type,
    "content-security-policy": pagePolicy(`${PAGE_SCHEME}://${url.host}`),
    "x-content-type-options": "nosniff",
    // The frame is sandboxed, so its origin is nobody's: fonts and modules of its own folder are asked for across origins.
    "access-control-allow-origin": "*",
    "cache-control": "no-store",
  };
  const bytes = readFileSync(file);
  return new Response(type.startsWith("text/html") ? `${bytes.toString("utf8")}<script>${PAGE_TELLS}</script>` : new Uint8Array(bytes), { headers });
};

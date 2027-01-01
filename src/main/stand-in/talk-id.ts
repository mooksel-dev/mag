import { createHash } from "node:crypto";

/** What the harness would name the conversation a test calls so. */
export const talkId = (name: string): string => createHash("sha1").update(name).digest("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5");

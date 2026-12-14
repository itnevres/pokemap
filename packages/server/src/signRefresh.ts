import { openProject, type Project } from "@pokemap/core/project";
import { applyScriptAppend, type EditSession } from "@pokemap/core/write/save";
import { findGbaSign, updateGbaSign } from "@pokemap/core/signs/gbaSign";
import { parseGbaCharmap } from "@pokemap/core/signs/charmap";
import { gbaMapDisplayName } from "@pokemap/core/signs/linked";
import type { SessionEntry } from "./editSessions.js";
import { existsSync, readFileSync } from "node:fs";
import { openGbcProject, type GbcProject } from "@pokemap/core/gbc/project";
import { parseMapEvents } from "@pokemap/core/gbc/load/events";
import { findGbcSign, updateGbcSign } from "@pokemap/core/gbc/signs";
import { parseGbcCharmap } from "@pokemap/core/signs/charmap";
import { gbcMapDisplayName, linkedSpecies, linkedText } from "@pokemap/core/signs/linked";
import { signHash, type SignMode } from "@pokemap/core/signs/marker";
import { wrapSign, SIGN_WIDTH } from "@pokemap/core/signs/wrap";
import { stagedGbaView, stagedGbcWildView } from "./stagedWild.js";
import type { GbcSessionEntry } from "./gbcEditSessions.js";

export interface SignNotice { scriptLabel: string; message: string }
/** A sign of this map the refresh loop did not rewrite, with its text for the off-table check (3d-B). */
export interface UnrefreshedSign { scriptLabel: string; text: string }

/** Quoted string contents following `textLabel:` up to the next label: raw text of a non-editable block. */
export function rawSignText(text: string, textLabel: string | null): string {
  if (!textLabel) return "";
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((line) => line.replace(/\s*[;@].*$/u, "").trim() === `${textLabel}:`);
  if (at < 0) return "";
  const parts: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (/^[A-Za-z_.][\w.]*::?\s*(?:[;@].*)?$/u.test(line.trim())) break;
    for (const m of line.matchAll(/"([^"\r\n]*)"/gu)) parts.push(m[1]!);
  }
  // A GBA text escape (`\n`, `\l`, `\p`, `\r`, as written in the script source) is a line/page break: it must not
  // glue its letter to the next word and hide a species name from the whole-word matcher.
  return parts.join(" ").replace(/\\[nlpr]/gu, " ");
}

/** This sign's text as the player reads it: decoded paragraphs, else the block's raw quoted strings. */
function signTextOf(block: { paragraphs: string[][]; textLabel: string | null }, text: string): string {
  return block.paragraphs.length ? block.paragraphs.flat().join(" ") : rawSignText(text, block.textLabel);
}

export function gbcSignLabels(text: string): string[] {
  return [...text.matchAll(/^[ \t]*([A-Za-z_][\w.]*)::?[ \t]*(?:;[^\r\n]*)?\r?$/gm)].map((m) => m[1]!);
}

export function gbcSignParagraphs(proj: GbcProject, entry: GbcSessionEntry, mode: SignMode, text: string): string[][] {
  if (mode !== "free") {
    // Project wild/header caches can predate edits made outside the editor.
    // E11: the species list reads this map's STAGED wild table (a session with nothing staged
    // passes the project through unchanged).
    const current = stagedGbcWildView(openGbcProject(proj.root), entry.session);
    text = linkedText(mode, gbcMapDisplayName(current.root, current.map(entry.session.mapName)),
      mode === "species" ? linkedSpecies("gbc", current, entry.session.mapName) : []);
  }
  const path = `${proj.root}/constants/charmap.asm`;
  const wrapped = wrapSign(text, parseGbcCharmap(readFileSync(path, "utf8")), SIGN_WIDTH);
  if ("refusal" in wrapped) throw new Error(`${path}: ${wrapped.refusal}`);
  if (!wrapped.paragraphs.length) throw new Error(`${path}: sign text must not be empty`);
  return wrapped.paragraphs;
}

/** Preview and commit use this same pure refresh; the user's undo stack is untouched. */
export function refreshGbcLinkedSigns(proj: GbcProject, entry: GbcSessionEntry) {
  const session = { ...entry.session };
  const notices: SignNotice[] = [];
  const rewritten = new Set<string>();
  for (const label of gbcSignLabels(session.eventsText)) {
    const block = findGbcSign(session.eventsText, label);
    if (!block.marker || block.marker.mode === "free") continue;
    if (!block.editable || signHash(block.body) !== block.marker.hash) {
      notices.push({ scriptLabel: label, message: `${label} was edited outside PokeMap and was not refreshed.` });
      continue;
    }
    const paragraphs = gbcSignParagraphs(proj, entry, block.marker.mode, "");
    session.eventsText = updateGbcSign(session.eventsText, block, block.marker.mode, paragraphs, { force: false });
    rewritten.add(label);
  }
  session.events = parseMapEvents(session.eventsText, session.mapName);
  const unrefreshed: UnrefreshedSign[] = [];
  for (const label of new Set(session.events.bgs.filter((e) => /^BGEVENT_(READ|UP|DOWN|LEFT|RIGHT)$/.test(e.bgEventType)).map((e) => e.script))) {
    if (rewritten.has(label)) continue;
    const text = signTextOf(findGbcSign(session.eventsText, label), session.eventsText);
    if (text) unrefreshed.push({ scriptLabel: label, text });
  }
  return { session, notices, unrefreshed };
}

/** Pending edits are applied in the same order as commitSave. */
export function effectiveGbaScripts(proj: Project, session: EditSession): string {
  const path = proj.paths.mapScriptsInc(session.mapName);
  let text = session.scriptReplaces?.filter((r) => r.path === path).at(-1)?.after ?? readFileSync(path, "utf8");
  for (const append of session.scriptAppends ?? []) if (append.path === path) text = applyScriptAppend(text, append);
  return text;
}

export function gbaSignLabels(text: string): string[] {
  return [...text.matchAll(/^[ \t]*([A-Za-z_][\w.]*)::[ \t]*(?:@[^\r\n]*)?\r?$/gm)].map((m) => m[1]!);
}

/** Fold this path's staged operations into one guarded replacement (R-e). */
export function replaceGbaScripts(proj: Project, session: EditSession, after: string): void {
  const path = proj.paths.mapScriptsInc(session.mapName);
  const before = session.scriptReplaces?.find((r) => r.path === path)?.before ?? readFileSync(path, "utf8");
  session.scriptReplaces = [...(session.scriptReplaces ?? []).filter((r) => r.path !== path), ...(before === after ? [] : [{ path, before, after }])];
  session.scriptAppends = (session.scriptAppends ?? []).filter((a) => a.path !== path);
}

export function gbaSignParagraphs(proj: Project, entry: SessionEntry, mode: SignMode, text: string): string[][] {
  if (mode !== "free") {
    // Plan H G2: kept on purpose. A commit now calls `proj.forgetMap`, so `proj.map` is no longer stale after a
    // save and this re-open is not a cache workaround for event data; it only re-reads display names and species.
    // E11: the species list reads this map's STAGED wild table (a session with nothing staged
    // passes the project through unchanged).
    const current = stagedGbaView(openProject(proj.paths.root), entry.session);
    text = linkedText(mode, gbaMapDisplayName(current, entry.session.map),
      mode === "species" ? linkedSpecies("gba", current, entry.session.mapName) : []);
  }
  const path = `${proj.paths.root}/charmap.txt`;
  const wrapped = wrapSign(text, parseGbaCharmap(readFileSync(path, "utf8")), SIGN_WIDTH);
  if ("refusal" in wrapped) throw new Error(`${path}: ${wrapped.refusal}`);
  if (!wrapped.paragraphs.length) throw new Error(`${path}: sign text must not be empty`);
  return wrapped.paragraphs;
}

/** Pure: only the returned session owns refreshed operations; undo state is untouched. */
export function refreshGbaLinkedSigns(proj: Project, entry: SessionEntry) {
  const session = { ...entry.session };
  const notices: SignNotice[] = [];
  // Missing scripts.inc is harmless to a paint-only save; sign operations still require it.
  const path = proj.paths.mapScriptsInc(session.mapName);
  if (!existsSync(path) && !session.map.bgEvents.some(e => e.type === "sign") && !session.scriptReplaces?.some(r => r.path === path) && !session.scriptAppends?.some(a => a.path === path)) return { session, notices, unrefreshed: [] as UnrefreshedSign[] };
  const before = effectiveGbaScripts(proj, session);
  let text = before;
  const rewritten = new Set<string>();
  for (const label of gbaSignLabels(text)) {
    const block = findGbaSign(text, label);
    if (!block.marker || block.marker.mode === "free") continue;
    if (!block.editable || signHash(block.body) !== block.marker.hash) {
      notices.push({ scriptLabel: label, message: `${label} was edited outside PokeMap and was not refreshed.` });
      continue;
    }
    text = updateGbaSign(text, block, block.marker.mode, gbaSignParagraphs(proj, entry, block.marker.mode, ""), { force: false });
    rewritten.add(label);
  }
  if (text !== before) replaceGbaScripts(proj, session, text);
  const unrefreshed: UnrefreshedSign[] = [];
  for (const label of new Set(session.map.bgEvents.filter((e) => e.type === "sign").map((e) => String(e.script)))) {
    if (rewritten.has(label)) continue;
    const t = signTextOf(findGbaSign(text, label), text);
    if (t) unrefreshed.push({ scriptLabel: label, text: t });
  }
  return { session, notices, unrefreshed };
}

// Plan 19 Task 19-8 live acceptance (headless Playwright). Run from the repo root:
//   node docs/superpowers/task-reports/pokemap-plan-19/task-19-8-shots/accept.mjs <gba|gbc> <scenario> <clone folder> [--shots <dir>]
// Scenarios: create (create from copy, edit, place, preview, save, reload, find in Trainer select)
//            undo (create, Undo, then create again, Discard; nothing may reach disk)
//            collide (name collision refusal)   nohead (GBA clone with TRAINERS_COUNT == MAX: mode disabled / refusal)
// Needs: hub on :5174 and Vite on :5173 started from THIS worktree (see LAUNCH.md / RULES 3b), clone is a scratch copy (D29).
// PLAYWRIGHT env = absolute path of a playwright-core install (default: the npx cache on this machine).
import { createRequire } from "node:module";
import { readFileSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "C:/Users/Serve/AppData/Local/npm-cache/_npx/9833c18b2d85bc59/node_modules/playwright-core");

const [family, scenario, clone] = process.argv.slice(2);
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : fileURLToPath(new URL(".", import.meta.url));
const UI = "http://localhost:5173/", API = "http://localhost:5174";
const MAP = family === "gba" ? "NewBarkTown" : "OlivineCity";
const NAME = scenario === "collide" ? "" : "PMTEST" + (scenario === "undo" ? "U" : "");   // display name (N7), set below per scenario
// Files that a trainer save may touch (N11); everything else must stay byte-identical.
const TRAINER_FILES = family === "gba"
  ? ["include/constants/opponents.h", "src/data/trainers.h", "src/data/trainer_parties.h"]
  : ["constants/trainer_constants.asm", "data/trainers/parties.asm"];
const read = f => (existsSync(join(clone, f)) ? readFileSync(join(clone, f), "utf8") : "");
const snap = () => Object.fromEntries(TRAINER_FILES.map(f => [f, read(f)]));
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ": " + detail : ""}`); };

mkdirSync(shots, { recursive: true });
const before = snap();
const b = await chromium.launch({ headless: true });
const p = await (await b.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
const shot = (n) => p.screenshot({ path: join(shots, `${family}-${scenario}-${n}.png`) });
p.on("dialog", d => d.accept());   // Discard Changes uses window.confirm

async function openProject() {
  const r = await fetch(`${API}/api/hub/open`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: clone }) });
  check("hub opens the scratch clone", r.ok, `${r.status}`);
  await p.goto(UI);
  await p.getByRole("button", { name: MAP, exact: true }).click();
  await p.waitForSelector("canvas", { timeout: 120000 }); await p.waitForTimeout(1500);
}
async function startAddObject(x = 300, y = 300) {
  await p.getByRole("button", { name: /^Add Object/ }).click();
  const bb = await p.locator("canvas").first().boundingBox();
  await p.mouse.click(bb.x + x, bb.y + y);
  await p.waitForSelector("[role=dialog][aria-label^='Add Object'] select", { timeout: 30000 });
  await p.waitForFunction(() => !document.querySelector("[role=dialog] [role=status]")?.textContent?.startsWith("Loading event options"), null, { timeout: 60000 });
}
const dlg = () => p.getByRole("dialog", { name: /^Add Object/ });

// Labels as merged in 19-7 (AddEventDialog.tsx trainer fieldset, TrainerPartyEditor.tsx).
const L = { objectType: "Object type", trainerSource: "Trainer source", copyFrom: "Copy from", name: "Trainer name", constant: "Trainer constant" };
const field = (label) => dlg().getByLabel(label, { exact: true });
async function chooseNewTrainer(name) {
  await field(L.objectType).selectOption("trainer");
  await p.waitForTimeout(500);
  await field(L.trainerSource).selectOption("new");
  const copy = field(L.copyFrom);
  const opts = await copy.locator("option:not([disabled])").evaluateAll(o => o.map(e => e.value).filter(Boolean));
  check("Copy from lists enabled sources", opts.length > 0, `${opts.length} enabled`);
  await copy.selectOption(opts[0]);
  await p.waitForTimeout(1500);
  if (name) await field(L.name).fill(name);
}
async function editParty() {
  // Raise the first member's level and add one member (limits N8: 1..6).
  await field("Level 1").fill("37");
  const n = await dlg().locator('[role=group][aria-label^="Member "]').count();
  await dlg().getByRole("button", { name: "Add member", exact: true }).click();
  check("Add member adds one member", await dlg().locator('[role=group][aria-label^="Member "]').count() === n + 1, `${n} -> ${n + 1}`);
}
async function fillTexts() {   // Seen / Beaten / After battle are "New" text sources: Add stays disabled until each has text
  for (const l of ["Seen text", "Beaten text", "After battle text"]) await field(l).fill("PokeMap test line.");
}
async function addAndPreviewSave({ save }) {
  const add = dlg().getByRole("button", { name: "Add", exact: true });
  check("Add enabled for a valid form", await add.isEnabled());
  await shot("1-form"); await add.click(); await p.waitForTimeout(1500); await shot("2-placed");
  if (!save) return;
  await p.getByRole("button", { name: "Save Changes" }).click();
  await p.waitForSelector("[role=dialog][aria-label='Save changes']", { timeout: 30000 });
  await p.waitForFunction(() => !/Loading changes/.test(document.querySelector("[role=dialog][aria-label='Save changes']")?.textContent ?? ""), null, { timeout: 60000 });
  await shot("3-preview");
  const text = await p.getByRole("dialog", { name: "Save changes" }).innerText();
  for (const f of TRAINER_FILES) check(`preview lists ${f}`, text.includes(f.split("/").pop()), "");
  await p.getByRole("dialog", { name: "Save changes" }).getByRole("button", { name: "Save Changes" }).click();
  // The save is async: wait until the trainer files change on disk (up to 60 s) instead of a fixed sleep.
  for (let i = 0; i < 120 && TRAINER_FILES.every(f => read(f) === before[f]); i++) await p.waitForTimeout(500);
  await p.waitForTimeout(1500); await shot("4-saved");
}
function assertDiskInsertionsOnly(label) {
  const after = snap();
  for (const f of TRAINER_FILES) {
    const a = before[f].split("\n"), z = after[f].split("\n");
    // every old line must appear in order in the new text; the only changed old line may be TRAINERS_COUNT (GBA)
    let i = 0, changed = [];
    for (const line of a) { while (i < z.length && z[i] !== line) i++; if (i === z.length) { changed.push(line); i = 0; } else i++; }
    const ok = changed.length === 0 || (changed.length === 1 && /TRAINERS_COUNT/.test(changed[0]));
    check(`${label}: ${f} keeps every old line (insertions only)`, ok, changed.join(" | ").slice(0, 120));
  }
}

try {
  if (scenario === "create") {
    await openProject(); await startAddObject();
    await chooseNewTrainer(NAME); await editParty(); await fillTexts(); await addAndPreviewSave({ save: true });
    const after = snap();
    check("new trainer reached disk", Object.values(after).join("").includes(NAME.toUpperCase()) || Object.values(after).join("").toLowerCase().includes(NAME.toLowerCase()));
    assertDiskInsertionsOnly("create");
    if (family === "gba") check("TRAINERS_COUNT bumped by one", /TRAINERS_COUNT\s+1397/.test(after[TRAINER_FILES[0]]));
    await p.reload(); await p.getByRole("button", { name: MAP, exact: true }).click(); await p.waitForSelector("canvas", { timeout: 120000 }); await p.waitForTimeout(1500);
    await startAddObject(500, 500); await field(L.objectType).selectOption("trainer");
    const opts = await field("Trainer").locator("option").allTextContents();
    check("reload: new trainer in the Trainer select", opts.some(o => o.toUpperCase().includes(NAME.toUpperCase())), `${opts.length} options`);
    await shot("5-reloaded");
  } else if (scenario === "undo") {
    await openProject(); await startAddObject();
    await chooseNewTrainer(NAME); await fillTexts(); await addAndPreviewSave({ save: false });
    await p.getByRole("button", { name: "Undo" }).click(); await p.waitForTimeout(1000); await shot("3-undone");
    check("Undo leaves Save disabled", await p.getByRole("button", { name: "Save Changes" }).isDisabled());
    await p.getByRole("button", { name: "Redo" }).click(); await p.waitForTimeout(800);
    await p.getByRole("button", { name: "Discard Changes" }).click(); await p.waitForTimeout(2000); await shot("4-discarded");
    check("Discard leaves Save disabled", await p.getByRole("button", { name: "Save Changes" }).isDisabled());
    const after = snap();
    check("nothing written to the trainer files", TRAINER_FILES.every(f => after[f] === before[f]));
  } else if (scenario === "collide") {
    await openProject(); await startAddObject();
    await field(L.objectType).selectOption("trainer");
    const existing = await field("Trainer").locator('option:not([value=""])').first().getAttribute("value");   // GBA TRAINER_X, GBC CLASS,NAME
    await chooseNewTrainer("PMCOLLIDE");
    await field(L.constant).fill(family === "gba" ? existing : existing.split(",").pop());
    const add = dlg().getByRole("button", { name: "Add", exact: true });
    check("name collision disables Add", await add.isDisabled());
    const msg = (await dlg().locator(".add-event-dialog__problem, [role=alert]").allInnerTexts()).join(" | ");
    check("name collision shows a reason", msg.length > 0, msg.slice(0, 120)); await shot("1-collision");
    check("nothing written", TRAINER_FILES.every(f => snap()[f] === before[f]));
  } else if (scenario === "nohead") {
    await openProject(); await startAddObject();
    await field(L.objectType).selectOption("trainer");
    const newOpt = field(L.trainerSource).locator("option[value=new]");
    check("New trainer is disabled at TRAINERS_COUNT == MAX", await newOpt.isDisabled());
    const txt = await dlg().innerText(); check("headroom line says no ids left", /No trainer ids left/.test(txt), txt.match(/No trainer ids left.*/)?.[0] ?? "");
    await shot("1-nohead");
    check("nothing written", TRAINER_FILES.every(f => snap()[f] === before[f]));
  } else throw new Error("unknown scenario " + scenario);
} catch (e) { check("scenario completed without exception", false, String(e).split("\n")[0]); await shot("error").catch(() => {}); }
await b.close();
writeFileSync(join(shots, `${family}-${scenario}.json`), JSON.stringify(results, null, 1));
process.exit(results.every(r => r.ok) ? 0 : 1);

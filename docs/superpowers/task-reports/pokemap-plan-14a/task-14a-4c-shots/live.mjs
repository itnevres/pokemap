// Plan 14A-4c live check: focus after the Add Event dialog closes. usage: node live.mjs <gba|gbc> <uiPort> <map>
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const require = createRequire("C:/Users/Serve/AppData/Local/npm-cache/_npx/9833c18b2d85bc59/node_modules/");
const { chromium } = require("playwright-core");
const OUT = fileURLToPath(new URL("./", import.meta.url));
const [family, uiPort, map] = process.argv.slice(2);
const res = { family, map, checks: [] };
const browser = await chromium.launch({ executablePath: "C:/Users/Serve/AppData/Local/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-win64/chrome-headless-shell.exe", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const wait = (ms) => page.waitForTimeout(ms);
page.on("pageerror", (e) => (res.pageerrors ??= []).push(String(e).slice(0, 200)));
const active = () => page.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName.toLowerCase()}${e.className ? "." + String(e.className).split(" ")[0] : ""}[${(e.getAttribute("aria-label") ?? "").slice(0, 40)}]` : "none"; });
const onCanvas = () => page.evaluate(() => document.activeElement?.tagName === "CANVAS" && /^Map canvas, cell/.test(document.activeElement.getAttribute("aria-label") ?? ""));
const check = async (name, ok, extra) => { res.checks.push({ name, ok, active: await active(), ...extra }); };
const canvasSel = "canvas.map-canvas__stage, canvas.gbc-map-canvas__stage";
const addBtn = (kind) => page.getByRole("button", { name: new RegExp(`^Add ${kind}:`) });
try {
  await page.goto(`http://localhost:${uiPort}/`); await wait(3000);
  await page.getByRole("button", { name: map, exact: true }).first().click(); await wait(4000);
  const box = await page.locator(canvasSel).first().boundingBox();
  const mid = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  const openByMouse = async (kind) => {
    await addBtn(kind).click(); await wait(200);
    await page.mouse.click(mid.x, mid.y); await wait(800);
    await page.getByRole("dialog").first().waitFor({ timeout: 10000 });
  };
  // 1. mouse path, Escape
  await openByMouse("Warp"); await page.screenshot({ path: `${OUT}${family}-dialog-open.png` });
  await page.keyboard.press("Escape"); await wait(500);
  await check("mouse pick, Escape closes dialog and focuses canvas", (await page.getByRole("dialog").count()) === 0 && await onCanvas());
  // 2. mouse path, Cancel button
  await openByMouse("Warp");
  await page.getByRole("dialog").first().getByRole("button", { name: "Cancel" }).click(); await wait(500);
  await check("mouse pick, Cancel focuses canvas", (await page.getByRole("dialog").count()) === 0 && await onCanvas());
  await page.screenshot({ path: `${OUT}${family}-after-cancel.png` });
  // 3. keyboard path: Add button, Tab to canvas, Enter
  await addBtn("Warp").focus(); await page.keyboard.press("Enter"); await wait(200);
  await page.locator(canvasSel).first().focus(); await page.keyboard.press("Enter"); await wait(800);
  await page.getByRole("dialog").first().waitFor({ timeout: 10000 });
  await page.keyboard.press("Escape"); await wait(500);
  await check("keyboard Enter pick, Escape focuses canvas", (await page.getByRole("dialog").count()) === 0 && await onCanvas());
  // 4. Add button still keyboard reachable
  await addBtn("Warp").focus();
  await check("Add Warp button is focusable", (await active()).includes("Add Warp"));
  // 5. create path (Object): fill what is required, press Add
  await openByMouse("Object");
  const addEnabled = await page.getByRole("dialog").first().getByRole("button", { name: "Add", exact: true }).isEnabled().catch(() => false);
  res.objectAddEnabledWithoutInput = addEnabled;
  if (addEnabled) {
    await page.getByRole("dialog").first().getByRole("button", { name: "Add", exact: true }).click(); await wait(1500);
    await check("object create closes dialog and focuses canvas", (await page.getByRole("dialog").count()) === 0 && await onCanvas());
    await page.screenshot({ path: `${OUT}${family}-after-create.png` });
    await page.evaluate(async (m) => { await fetch(`/api/edit/${m}/discard`, { method: "POST", body: "{}" }).catch(() => {}); }, map).catch(() => {});
  } else { await page.keyboard.press("Escape"); res.createNote = "Add disabled until fields filled; create path not driven live (unit test covers it)"; }
} catch (e) { res.error = String(e).slice(0, 400); await page.screenshot({ path: `${OUT}${family}-error.png` }).catch(() => {}); }
writeFileSync(`${OUT}${family}-live.json`, JSON.stringify(res, null, 1));
console.log(JSON.stringify(res, null, 1));
await browser.close();

#!/usr/bin/env node
/**
 * Renders every icon name the code uses with the full Material Symbols font and
 * with the app's subset, in a real browser. Fails if an icon that the full font
 * draws as one glyph comes out as plain text from the subset (a missing ligature,
 * e.g. an older alias such as expand_more). Names that aren't icons in either
 * font (status words picked up from name={…} expressions) are ignored.
 *
 *   node scripts/icons-render.mjs        (uses installed Chrome; CI=1 uses Playwright's Chromium)
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { usedIcons } from "./icons-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const b64 = (p) => readFileSync(join(root, p)).toString("base64");
const full = b64("node_modules/material-symbols/material-symbols-outlined.woff2");
const subset = b64("src/app/fonts/material-symbols-subset.woff2");
const names = usedIcons();

const browser = await chromium.launch(process.env.CI ? {} : { channel: "chrome" });
const page = await browser.newPage();
const span = (fam, n) => `<span style="font-family:${fam}" data-n="${n}">${n}</span>`;
await page.setContent(
  `<style>
    @font-face{font-family:Full;src:url(data:font/woff2;base64,${full}) format("woff2");font-display:block}
    @font-face{font-family:Sub;src:url(data:font/woff2;base64,${subset}) format("woff2");font-display:block}
    span{font-size:24px;display:inline-block;white-space:nowrap;font-feature-settings:"liga";font-variation-settings:"FILL" 0,"wght" 400,"GRAD" 0,"opsz" 24}
  </style><div id=full>${names.map((n) => span("Full", n)).join("")}</div><div id=sub>${names.map((n) => span("Sub", n)).join("")}</div>`,
);
await page.evaluate(() => document.fonts.ready);
const glyph = (sel) => page.evaluate((s) => [...document.querySelectorAll(`${s} span`)].filter((e) => e.scrollWidth <= 30).map((e) => e.dataset.n), sel);
const inFull = new Set(await glyph("#full"));
const inSub = new Set(await glyph("#sub"));
await browser.close();

const missing = [...inFull].filter((n) => !inSub.has(n));
const notIcons = names.filter((n) => !inFull.has(n));
if (missing.length) {
  console.error(`Icons the subset draws as text: ${missing.join(", ")}\nRun: node scripts/icons.mjs --fetch`);
  process.exit(1);
}
console.log(`icons render ok: ${inSub.size} icons draw from the subset${notIcons.length ? ` (ignored non-icon words: ${notIcons.join(", ")})` : ""}`);

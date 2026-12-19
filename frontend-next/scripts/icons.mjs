#!/usr/bin/env node
/**
 * The app draws icons with Material Symbols ligatures (<Icon name="calendar_month" />).
 * The full font is 3.9 MB, so the app ships a subset that holds only the icons
 * the code uses.
 *
 *   node scripts/icons.mjs --check   fails if the code uses an icon the subset lacks (npm test)
 *   node scripts/icons.mjs --list    prints the icons the code uses
 *   node scripts/icons.mjs --fetch   rebuilds the subset from Google Fonts after adding icons
 *
 * "Used" (scripts/icons-lib.mjs) = every string literal in src that is a known
 * icon name, plus every literal passed as name= / icon= (older aliases such as
 * expand_more). That also catches names kept in data (menus, sections), at the
 * cost of a few extra names. scripts/icons-render.mjs checks each one draws.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { usedIcons } from "./icons-lib.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FONT = join(root, "src/app/fonts/material-symbols-subset.woff2");
const MANIFEST = join(root, "src/app/fonts/material-symbols-subset.json");

async function fetchSubset(names) {
  // Fixed axes the app uses (see .ms in globals.css): weight 400, grade 0, optical size 24; FILL 0 and 1.
  const css = `https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@24,400,0..1,0&icon_names=${names.join(",")}&display=block`;
  const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
  const res = await fetch(css, { headers: { "User-Agent": ua } });
  if (!res.ok) throw new Error(`Google Fonts CSS: HTTP ${res.status}`);
  const url = (await res.text()).match(/url\((https:[^)]+)\)\s*format\(['"]woff2['"]\)/)?.[1];
  if (!url) throw new Error("No woff2 URL in the Google Fonts response");
  const font = await fetch(url);
  if (!font.ok) throw new Error(`Font download: HTTP ${font.status}`);
  return Buffer.from(await font.arrayBuffer());
}

const mode = process.argv[2] ?? "--check";
const used = usedIcons();

if (mode === "--list") {
  console.log(used.join("\n"));
  console.log(`${used.length} icons`);
} else if (mode === "--fetch") {
  const bytes = await fetchSubset(used);
  writeFileSync(FONT, bytes);
  writeFileSync(MANIFEST, JSON.stringify(used, null, 0) + "\n");
  console.log(`Wrote ${used.length} icons, ${(bytes.length / 1024).toFixed(1)} KB`);
} else if (mode === "--check") {
  const have = new Set(JSON.parse(readFileSync(MANIFEST, "utf8")));
  const missing = used.filter((n) => !have.has(n));
  if (missing.length) {
    console.error(`Icons used in src but missing from the subset font: ${missing.join(", ")}\nRun: node scripts/icons.mjs --fetch`);
    process.exit(1);
  }
  console.log(`icons ok: ${used.length} used, ${have.size} in the subset`);
} else {
  console.error("Usage: node scripts/icons.mjs [--check|--list|--fetch]");
  process.exit(2);
}

/** Finds the Material Symbols icon names the app's source uses (shared by icons.mjs and icons-render.mjs). */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Every icon name Material Symbols knows (the package's type list). */
export function validNames() {
  const dts = readFileSync(join(root, "node_modules/material-symbols/index.d.ts"), "utf8");
  return new Set(dts.match(/"[a-z0-9_]+"/g).map((s) => s.slice(1, -1)));
}

function sourceFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (/\.(tsx?|jsx?)$/.test(name)) out.push(p);
  }
  return out;
}

export function usedIcons() {
  const valid = validNames();
  const used = new Set();
  // Quoted literals, including whole template literals without ${…}.
  const literal = /["'`]([a-z0-9_]+)["'`]/g;
  // Icon positions: name="x" / icon="x" / icon: "x", and every literal inside name={…} / icon={…}.
  // These catch older names the font still knows as aliases (expand_more…) but the
  // package's type list no longer includes.
  const iconProp = /\b(?:name|icon)=\{([^{}]*)\}|\b(?:name|icon)="([a-z0-9_]+)"|\bicon:\s*"([a-z0-9_]+)"/g;
  for (const file of sourceFiles(join(root, "src"))) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(literal)) if (valid.has(m[1])) used.add(m[1]);
    for (const m of text.matchAll(iconProp)) {
      if (m[2] || m[3]) used.add(m[2] || m[3]);
      else for (const l of m[1].matchAll(literal)) used.add(l[1]);
    }
  }
  return [...used].sort();
}

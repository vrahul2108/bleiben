// Re-encrypts every sealed value (gateway secrets, bank details, calendar
// links) with the current DATA_ENCRYPTION_KEY_ID. Run after adding a new key:
//   1. add it to DATA_ENCRYPTION_KEYS and set DATA_ENCRYPTION_KEY_ID to it
//   2. npm run keys:reseal            (dry run: counts only)
//   3. npm run keys:reseal -- --apply
//   4. once nothing is left on the old key, remove it from DATA_ENCRYPTION_KEYS
import { config } from "../src/config.js";
import { createDb, createMongoDb } from "../src/db.js";
import { SEALED_FIELDS, currentDataKeyId, needsReseal, open, seal } from "../src/keys.js";

const apply = process.argv.includes("--apply");
const db = config.mongodbUri ? await createMongoDb(config.mongodbUri, config.mongodbDb) : createDb();
console.log(`Current key: ${currentDataKeyId()} · ${db.kind === "mongodb" ? `MongoDB ${db.dbName}` : config.dataFile} · ${apply ? "APPLY" : "dry run"}`);

let total = 0;
for (const [collection, fields] of Object.entries(SEALED_FIELDS)) {
  let count = 0;
  for (const row of await db.findDocs(collection, {})) {
    const set = {};
    for (const f of fields) if (needsReseal(row[f])) set[f] = seal(open(row[f]));
    if (!Object.keys(set).length) continue;
    count += 1;
    if (apply) await db.updateDoc(collection, { id: row.id }, set);
  }
  console.log(`${collection}: ${count} row(s) ${apply ? "re-sealed" : "to re-seal"}`);
  total += count;
}
console.log(total ? (apply ? "Done." : "Run again with --apply to write.") : "Nothing to do.");
await db.close?.();

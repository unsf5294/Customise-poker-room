// Nightly backup: copies the SQLite database to a dated file and keeps the last KEEP days.
// Safe while the server is running (VACUUM INTO makes a consistent copy).
//   DATA_DIR    where poker.db lives (default ./data)
//   BACKUP_DIR  where copies go (default ./backups)
//   KEEP        how many daily copies to keep (default 14)
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const dataDir = resolve(process.env.DATA_DIR ?? "data");
const backupDir = resolve(process.env.BACKUP_DIR ?? "backups");
const keep = Number(process.env.KEEP ?? 14);
const source = join(dataDir, "poker.db");

if (!existsSync(source)) {
  console.log(`No database at ${source}; nothing to back up.`);
  process.exit(0);
}
mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 10);
const target = join(backupDir, `poker-${stamp}.db`);
rmSync(target, { force: true });

const db = new DatabaseSync(source);
db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
db.close();
console.log(`Backed up to ${target}`);

const old = readdirSync(backupDir).filter(f => /^poker-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse().slice(keep);
for (const f of old) {
  rmSync(join(backupDir, f));
  console.log(`Removed old backup ${f}`);
}

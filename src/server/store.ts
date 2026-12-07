// SQLite storage using Node's built-in node:sqlite (no native build needed on the VPS).
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { HandRecord, RoomSnapshot } from "./room.ts";

export interface HandSummary {
  number: number;
  startedAt: number;
  endedAt: number;
  /** Chips won or lost per player name. */
  results: { name: string; change: number }[];
}

export class Store {
  private db: DatabaseSync;

  constructor(file: string) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS games (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        state TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS hands (
        game_id TEXT NOT NULL,
        number INTEGER NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER NOT NULL,
        record TEXT NOT NULL,
        PRIMARY KEY (game_id, number)
      );
    `);
  }

  saveGame(snap: RoomSnapshot) {
    this.db.prepare(`
      INSERT INTO games (id, created_at, updated_at, state) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, state = excluded.state
    `).run(snap.id, snap.createdAt, Date.now(), JSON.stringify(snap));
  }

  loadGame(id: string): RoomSnapshot | null {
    const row = this.db.prepare("SELECT state FROM games WHERE id = ?").get(id) as { state: string } | undefined;
    return row ? JSON.parse(row.state) : null;
  }

  /** Every saved game, most recently active first. */
  listGames(): { snap: RoomSnapshot; updatedAt: number }[] {
    const rows = this.db.prepare("SELECT state, updated_at FROM games ORDER BY updated_at DESC").all() as
      { state: string; updated_at: number }[];
    return rows.map(r => ({ snap: JSON.parse(r.state), updatedAt: r.updated_at }));
  }

  /** Removes a game and its hand history for good. */
  deleteGame(id: string) {
    this.db.prepare("DELETE FROM hands WHERE game_id = ?").run(id);
    this.db.prepare("DELETE FROM games WHERE id = ?").run(id);
  }

  saveHand(rec: HandRecord) {
    this.db.prepare(`
      INSERT OR REPLACE INTO hands (game_id, number, started_at, ended_at, record) VALUES (?, ?, ?, ?, ?)
    `).run(rec.gameId, rec.number, rec.startedAt, rec.endedAt, JSON.stringify(rec));
  }

  /** Newest first. */
  listHands(gameId: string, limit = 50, before = Number.MAX_SAFE_INTEGER): HandSummary[] {
    const rows = this.db.prepare(`
      SELECT record FROM hands WHERE game_id = ? AND number < ? ORDER BY number DESC LIMIT ?
    `).all(gameId, before, Math.min(200, Math.max(1, limit))) as { record: string }[];
    return rows.map(r => {
      const rec = JSON.parse(r.record) as HandRecord;
      return {
        number: rec.number, startedAt: rec.startedAt, endedAt: rec.endedAt,
        results: rec.players.map(p => ({ name: p.name, change: p.endStack - p.startStack })),
      };
    });
  }

  getHand(gameId: string, number: number): HandRecord | null {
    const row = this.db.prepare("SELECT record FROM hands WHERE game_id = ? AND number = ?").get(gameId, number) as
      { record: string } | undefined;
    return row ? JSON.parse(row.record) : null;
  }

  close() { this.db.close(); }
}

// End to end: real HTTP and Socket.IO connections to a server on a random port.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as connect, type Socket } from "socket.io-client";
import { buildServer } from "../src/server/app.ts";
import { TIMING } from "../src/server/room.ts";
import { Store } from "../src/server/store.ts";
import type { TableView } from "../src/shared/protocol.ts";

let base = "";
let close: () => Promise<void>;
const sockets: Socket[] = [];

beforeAll(async () => {
  TIMING.startDelay = 50;
  TIMING.afterFoldWin = 100;
  const store = new Store(":memory:");
  const { app } = await buildServer({ store, hostPassword: "letmein" });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const addr = app.server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
  close = async () => { await app.close(); store.close(); };
});
afterAll(async () => {
  for (const s of sockets) s.disconnect();
  await close();
});

/** A socket that records every state it receives. */
function client(auth: Record<string, unknown>) {
  const s = connect(base, { auth, transports: ["websocket"], forceNew: true });
  sockets.push(s);
  const states: TableView[] = [];
  s.on("state", (v: TableView) => states.push(v));
  const until = (pred: (v: TableView) => boolean, ms = 3000) => new Promise<TableView>((res, rej) => {
    const hit = states.find(pred);
    if (hit) return res(hit);
    const t = setTimeout(() => rej(new Error("timed out waiting for state")), ms);
    const fn = (v: TableView) => { if (pred(v)) { clearTimeout(t); s.off("state", fn); res(v); } };
    s.on("state", fn);
  });
  const last = () => states[states.length - 1];
  return { s, states, until, last, ask: (ev: string, p: object = {}) => s.emitWithAck(ev, p) };
}

async function createGame(password = "letmein", settings = {}) {
  const r = await fetch(`${base}/api/games`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password, settings }),
  });
  return { status: r.status, body: await r.json() };
}

describe("server", () => {
  it("needs the host password to create a game", async () => {
    expect((await createGame("wrong")).status).toBe(401);
    expect((await createGame("letmein", { maxSeats: 99 })).status).toBe(400);
    const { status, body } = await createGame();
    expect(status).toBe(200);
    expect(body.playerPath).toBe(`/g/${body.gameId}`);
    expect(body.adminPath).toBe(`/admin/${body.gameId}?key=${body.adminKey}`);
  });

  it("the host lists games and closes one: players are told, and the game is gone", async () => {
    const manage = async (path: string, password = "letmein") => {
      const r = await fetch(`${base}/api/manage/games${path}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }),
      });
      return { status: r.status, body: await r.json() };
    };
    expect((await manage("", "wrong")).status).toBe(401);
    const { body: g } = await createGame("letmein", { smallBlind: 5, bigBlind: 10 });
    const p = client({ gameId: g.gameId });
    await p.until(v => v.gameId === g.gameId);
    expect((await p.ask("rtt")).ok).toBe(true);

    const list = (await manage("")).body.games as { gameId: string; adminPath: string; bigBlind: number; watching: number }[];
    const row = list.find(x => x.gameId === g.gameId)!;
    expect(row).toMatchObject({ adminPath: g.adminPath, bigBlind: 10, watching: 1 });

    expect((await manage(`/${g.gameId}/close`, "wrong")).status).toBe(401);
    const told = new Promise<{ error: string }>(res => p.s.once("fatal", res));
    expect((await manage(`/${g.gameId}/close`)).status).toBe(200);
    expect((await told).error).toBe("gameClosed");
    expect((await manage("")).body.games.some((x: { gameId: string }) => x.gameId === g.gameId)).toBe(false);
    expect((await manage(`/${g.gameId}/close`)).status).toBe(404);

    const again = client({ gameId: g.gameId });
    expect((await new Promise<{ error: string }>(res => again.s.once("fatal", res))).error).toBe("noGame");
    expect((await fetch(`${base}/api/games/${g.gameId}/hands?key=${g.adminKey}`)).status).toBe(404);
  });

  it("works over long-polling too (for networks that block WebSockets)", async () => {
    const { body } = await createGame();
    const s = connect(base, { auth: { gameId: body.gameId }, transports: ["polling"], forceNew: true });
    sockets.push(s);
    const v = await new Promise<TableView>(res => s.once("state", res));
    expect(v.gameId).toBe(body.gameId);
    expect(s.io.engine.transport.name).toBe("polling");
  });

  it("games survive a server restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "poker-"));
    const file = join(dir, "poker.db");
    let store = new Store(file);
    let srv = await buildServer({ store, hostPassword: "pw" });
    const res = await srv.app.inject({ method: "POST", url: "/api/games", payload: { password: "pw" } });
    const { gameId, adminKey } = res.json();
    srv.getRoom(gameId)!.requestSeat(null, { name: "Amy", seat: 2, amount: 100 });
    await srv.app.close();
    store.close();

    store = new Store(file);
    srv = await buildServer({ store, hostPassword: "pw" });
    const room = srv.getRoom(gameId)!;
    expect(room.isAdminKey(adminKey)).toBe(true);
    expect(room.seatHolder(2)?.name).toBe("Amy");
    await srv.app.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("refuses unknown games and wrong admin keys", async () => {
    const { body } = await createGame();
    for (const auth of [{ gameId: "zzzzzzzz" }, { gameId: body.gameId, adminKey: "guess" }]) {
      const c = client(auth);
      const fatal = await new Promise(res => c.s.on("fatal", res));
      expect(fatal).toMatchObject({ error: auth.gameId === "zzzzzzzz" ? "noGame" : "notAdmin" });
    }
    const r = await fetch(`${base}/api/games/${body.gameId}/hands?key=guess`);
    expect(r.status).toBe(404);
  });

  it("plays a hand over sockets: seats, approval, privacy, reconnect, history", async () => {
    const { body } = await createGame("letmein", { smallBlind: 5, bigBlind: 10 });
    const gameId = body.gameId as string;
    const admin = client({ gameId, adminKey: body.adminKey });
    const a = client({ gameId });
    const b = client({ gameId });
    await a.until(v => v.gameId === gameId);

    // Players ask for seats; spectators get no player id until then.
    expect(a.last().you).toBeNull();
    const ra = await a.ask("requestSeat", { name: "Amy", seat: 0, amount: 500 });
    const rb = await b.ask("requestSeat", { name: "Bob", seat: 4, amount: 500 });
    expect(ra).toMatchObject({ ok: true });
    expect(await b.ask("requestSeat", { name: "Bob", seat: 4, amount: 500 })).toMatchObject({ ok: false, error: "alreadySeated" });
    const reqs = await admin.until(v => v.requests.length === 2);
    expect(reqs.requests.map(r => r.name).sort()).toEqual(["Amy", "Bob"]);
    // Players cannot pick their chips: every request is for the table's buy-in.
    const buyIn = reqs.settings.defaultBuyIn;
    expect(reqs.requests.every(r => r.amount === buyIn)).toBe(true);

    // Only the host can approve.
    expect(await a.ask("admin:approveSeat", { playerId: ra.playerId })).toMatchObject({ ok: false, error: "notAdmin" });
    expect(await admin.ask("admin:approveSeat", { playerId: ra.playerId, amount: 400 })).toMatchObject({ ok: true });
    expect(await admin.ask("admin:approveSeat", { playerId: rb.playerId })).toMatchObject({ ok: true });
    expect(await admin.ask("admin:start")).toMatchObject({ ok: true });

    const live = (v: TableView) => !!v.hand && v.hand.phase !== "complete";
    const av = await a.until(live);
    const bv = await b.until(live);
    const adm = await admin.until(live);
    const cardsOf = (v: TableView, seat: number) => v.seats[seat]!.cards;
    // Each player sees their own cards and face-down cards for the other.
    expect(cardsOf(av, 0)!.every(c => typeof c === "string")).toBe(true);
    expect(cardsOf(av, 4)).toEqual([null, null]);
    expect(cardsOf(bv, 0)).toEqual([null, null]);
    // The host sees both, and they match what each player sees.
    expect(cardsOf(adm, 0)).toEqual(cardsOf(av, 0));
    expect(cardsOf(adm, 4)).toEqual(cardsOf(bv, 4));
    expect(adm.ledger!.map(r => r.buyIn).sort((x, y) => x - y)).toEqual([400, buyIn].sort((x, y) => x - y));
    expect(av.ledger).toBeNull();

    // Reconnect with the saved token: same player, same seat, same cards.
    a.s.disconnect();
    await admin.until(v => v.seats[0]?.connected === false);
    const a2 = client({ gameId, token: ra.token });
    const back = await a2.until(live);
    expect(back.you).toMatchObject({ playerId: ra.playerId, seat: 0, status: "seated" });
    expect(cardsOf(back, 0)).toEqual(cardsOf(av, 0));

    // Whoever is first to act folds; the hand ends and goes into the history.
    const actor = back.hand!.actor!;
    const mover = actor === 0 ? a2 : b;
    expect(await mover.ask("act", { type: "fold" })).toMatchObject({ ok: true });
    expect(await mover.ask("act", { type: "raise", to: "lots" })).toMatchObject({ ok: false, error: "badInput" });

    // A player's socket never got the other player's hole cards before they were shown.
    const bobCards = cardsOf(adm, 4)!;
    for (const v of [...a.states, ...a2.states]) {
      const json = JSON.stringify(v);
      const shown = v.hand?.events.some(e => e.t === "show" && e.seat === 4);
      if (!shown) for (const c of bobCards) expect(json).not.toContain(`"${c}"`);
    }

    await admin.until(v => (v.hand?.number ?? 0) >= 2);
    const hist = await (await fetch(`${base}/api/games/${gameId}/hands`, { headers: { "x-admin-key": body.adminKey } })).json();
    expect(hist[0]).toMatchObject({ number: 1 });
    const hand1 = await (await fetch(`${base}/api/games/${gameId}/hands/1?key=${body.adminKey}`)).json();
    expect(hand1.players.map((p: { hole: string[] }) => p.hole.length)).toEqual([2, 2]);
    const csv = await (await fetch(`${base}/api/games/${gameId}/ledger.csv?key=${body.adminKey}`)).text();
    expect(csv).toMatch(/player,buy_in,cash_out,stack,net/);
    expect(csv).toMatch(/Amy,400,0,\d+,-?\d+/);

    // Chat reaches everyone in the room.
    const got = new Promise(res => b.s.on("chat", res));
    expect(await a2.ask("chat", { text: "nice hand" })).toMatchObject({ ok: true });
    expect(await got).toMatchObject({ name: "Amy", text: "nice hand", kind: "player" });
  });
});

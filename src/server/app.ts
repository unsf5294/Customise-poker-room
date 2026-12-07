// HTTP (Fastify) and realtime (Socket.IO) server. Every request goes through a Room;
// every viewer gets their own filtered view after each change.
import { createReadStream, existsSync } from "node:fs";
import { extname, resolve } from "node:path";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { Server, type Socket } from "socket.io";
import type { Action } from "../engine/hand.ts";
import { type Ack, ERRORS } from "../shared/protocol.ts";
import { safeEqual } from "./ids.ts";
import { PRACTICE, Room, RoomError, type RoomHooks } from "./room.ts";
import type { Store } from "./store.ts";
import { type Viewer, viewFor } from "./view.ts";

export interface ServerOptions {
  store: Store;
  hostPassword: string;
  /** Built web app (vite build output). Optional. */
  webDir?: string;
  logger?: boolean;
  /** Branding printed on the felt. Anything left out shows a placeholder. */
  brand?: Brand;
  /** Extra room hooks, for tests (e.g. a fixed deck). */
  roomHooks?: Pick<RoomHooks, "deck">;
}

export interface Brand {
  /** Small name at the bottom of the felt, next to the spade mark. */
  roomName?: string;
  /** Big title at the top of the felt. */
  feltTitle?: string;
  /** Image file shown before the title: a path on the server, or "none" for no image. Unset shows a placeholder. */
  feltLogo?: string;
}

const LOGO_TYPES: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".gif": "image/gif",
};

interface SocketData extends Viewer {
  gameId: string;
}

const GAME_ID = /^[a-z2-9]{8}$/;

export async function buildServer(opts: ServerOptions) {
  const { store } = opts;
  const hideKey = (url: string) => url.replace(/([?&]key=)[^&]*/g, "$1***");
  const app = Fastify({
    // Never write admin keys from ?key= into the logs.
    logger: opts.logger ? { serializers: { req: r => ({ method: r.method, url: hideKey(r.url), ip: r.ip }) } } : false,
    trustProxy: true,
    bodyLimit: 32 * 1024,
  });
  const rooms = new Map<string, Room>();
  const viewers = new Map<string, Set<Socket>>();
  const dirty = new Set<string>();
  let flushQueued = false;

  // ---------- rooms ----------
  function hooksFor(id: () => string): RoomHooks {
    return {
      ...opts.roomHooks,
      onSave: snap => store.saveGame(snap),
      onHandDone: rec => store.saveHand(rec),
      onChange: () => markDirty(id()),
      onChat: msg => { for (const s of viewers.get(id()) ?? []) s.emit("chat", msg); },
    };
  }

  function getRoom(id: unknown): Room | null {
    if (typeof id !== "string" || !GAME_ID.test(id)) return null;
    let room = rooms.get(id);
    if (!room) {
      const snap = store.loadGame(id);
      if (!snap) return null;
      room = Room.restore(snap, hooksFor(() => id));
      rooms.set(id, room);
    }
    return room;
  }

  // The practice table is always there, in memory only (nothing saved, no hand history).
  const practice = Room.practice({
    ...opts.roomHooks,
    onChange: () => markDirty(PRACTICE.id),
    onChat: msg => { for (const s of viewers.get(PRACTICE.id) ?? []) s.emit("chat", msg); },
  });
  rooms.set(PRACTICE.id, practice);

  function createRoom(settings: Record<string, unknown>): Room {
    let id = "";
    const room = Room.create(settings, hooksFor(() => id));
    id = room.id;
    rooms.set(id, room);
    return room;
  }

  function markDirty(id: string) {
    dirty.add(id);
    if (flushQueued) return;
    flushQueued = true;
    setImmediate(() => {
      flushQueued = false;
      for (const rid of dirty) {
        const room = rooms.get(rid);
        if (room) for (const s of viewers.get(rid) ?? []) s.emit("state", viewFor(room, s.data as SocketData));
      }
      dirty.clear();
    });
  }

  // ---------- HTTP ----------
  app.addHook("onSend", async (_req, reply) => {
    reply.header("Referrer-Policy", "no-referrer"); // the admin link carries its key in the URL
    reply.header("X-Content-Type-Options", "nosniff");
  });

  app.get("/healthz", async () => ({ ok: true }));

  // The host password guards creating and managing games; 10 wrong tries from one address lock it out for 10 minutes.
  const failures = new Map<string, { n: number; since: number }>();
  function checkPassword(req: FastifyRequest, reply: FastifyReply): boolean {
    const ip = req.ip;
    const f = failures.get(ip);
    if (f && Date.now() - f.since < 10 * 60_000 && f.n >= 10) { reply.code(429).send({ error: "Too many tries. Wait 10 minutes." }); return false; }
    const body = (req.body ?? {}) as { password?: unknown };
    if (typeof body.password !== "string" || !safeEqual(body.password, opts.hostPassword)) {
      const cur = f && Date.now() - f.since < 10 * 60_000 ? f : { n: 0, since: Date.now() };
      cur.n++;
      failures.set(ip, cur);
      reply.code(401).send({ error: "Wrong host password." });
      return false;
    }
    failures.delete(ip);
    reply.header("Cache-Control", "no-store");
    return true;
  }

  app.post("/api/games", async (req, reply) => {
    if (!checkPassword(req, reply)) return;
    const body = (req.body ?? {}) as { settings?: unknown };
    const settings = body.settings && typeof body.settings === "object" ? body.settings as Record<string, unknown> : {};
    let room: Room;
    try {
      room = createRoom(settings);
    } catch (e) {
      if (e instanceof RoomError) return reply.code(400).send({ error: e.message });
      throw e;
    }
    return {
      gameId: room.id,
      adminKey: room.adminKey,
      playerPath: `/g/${room.id}`,
      adminPath: `/admin/${room.id}?key=${room.adminKey}`,
    };
  });

  // Game management: every game on the server, and closing one for good.
  app.post("/api/manage/games", async (req, reply) => {
    if (!checkPassword(req, reply)) return;
    const games = store.listGames().map(({ snap, updatedAt }) => {
      const live = rooms.get(snap.id);
      const s = live ? live.snapshot() : snap;
      return {
        gameId: s.id,
        adminPath: `/admin/${s.id}?key=${s.adminKey}`,
        createdAt: s.createdAt,
        updatedAt: live ? Date.now() : updatedAt,
        variant: s.settings.variant,
        mode: s.settings.mode,
        smallBlind: s.settings.smallBlind,
        bigBlind: s.settings.bigBlind,
        seated: s.players.filter(p => p.status === "seated").length,
        hands: s.handNumber,
        paused: s.paused,
        finished: s.tourney?.status === "finished",
        watching: viewers.get(s.id)?.size ?? 0,
      };
    });
    return { games };
  });

  app.post("/api/manage/games/:id/close", async (req, reply) => {
    if (!checkPassword(req, reply)) return;
    const { id } = req.params as { id: string };
    if (!GAME_ID.test(id) || !store.loadGame(id)) return reply.code(404).send({ error: "Not found" });
    const room = rooms.get(id);
    room?.dispose();
    rooms.delete(id);
    dirty.delete(id);
    for (const s of viewers.get(id) ?? []) {
      s.emit("fatal", { error: "gameClosed", message: ERRORS.gameClosed.en });
      s.disconnect(true);
    }
    viewers.delete(id);
    store.deleteGame(id);
    return { ok: true };
  });

  /** Admin-only HTTP routes take the key from the x-admin-key header or ?key=. */
  function adminRoom(req: FastifyRequest, reply: FastifyReply): Room | null {
    const { id } = req.params as { id: string };
    const key = req.headers["x-admin-key"] ?? (req.query as { key?: string }).key;
    const room = getRoom(id);
    if (!room || !room.isAdminKey(key)) { reply.code(404).send({ error: "Not found" }); return null; }
    reply.header("Cache-Control", "no-store");
    return room;
  }

  app.get("/api/games/:id/hands", async (req, reply) => {
    const room = adminRoom(req, reply);
    if (!room) return;
    const q = req.query as { limit?: string; before?: string };
    return store.listHands(room.id, Number(q.limit) || 50, Number(q.before) || undefined);
  });

  app.get("/api/games/:id/hands/:n", async (req, reply) => {
    const room = adminRoom(req, reply);
    if (!room) return;
    const rec = store.getHand(room.id, Number((req.params as { n: string }).n));
    return rec ?? reply.code(404).send({ error: "Not found" });
  });

  app.get("/api/games/:id/ledger.csv", async (req, reply) => {
    const room = adminRoom(req, reply);
    if (!room) return;
    const esc = (s: string | number) => /[",\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s);
    const lines = [["player", "buy_in", "cash_out", "stack", "net"].join(",")];
    for (const r of room.ledgerRows()) lines.push([r.name, r.buyIn, r.cashOut, r.stack, r.net].map(esc).join(","));
    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="ledger-${room.id}.csv"`);
    return String.fromCharCode(0xfeff) + lines.join("\n") + "\n"; // BOM so Excel reads Chinese names correctly
  });

  // Branding: the felt's title, logo and room name come from the server's settings, so the code stays generic.
  const brand = opts.brand ?? {};
  const logoFile = brand.feltLogo && brand.feltLogo !== "none" ? resolve(brand.feltLogo) : null;
  const logoType = logoFile ? LOGO_TYPES[extname(logoFile).toLowerCase()] : undefined;
  app.get("/api/brand", async (_req, reply) => {
    reply.header("Cache-Control", "no-cache");
    const logo = !brand.feltLogo ? "placeholder" : logoFile && logoType && existsSync(logoFile) ? "file" : "none";
    return { roomName: brand.roomName ?? null, feltTitle: brand.feltTitle ?? null, logo };
  });
  app.get("/brand/logo", async (_req, reply) => {
    if (!logoFile || !logoType || !existsSync(logoFile)) return reply.code(404).send({ error: "No logo." });
    reply.header("Cache-Control", "no-cache");
    return reply.type(logoType).send(createReadStream(logoFile));
  });

  // Web app: static files plus the two page routes.
  const webDir = opts.webDir ? resolve(opts.webDir) : null;
  const hasWeb = !!webDir && existsSync(resolve(webDir, "index.html"));
  if (hasWeb) await app.register(fastifyStatic, { root: webDir!, index: false });
  const page = async (_req: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "no-store");
    if (hasWeb) return reply.sendFile("index.html");
    return reply.type("text/plain; charset=utf-8").send("The web app is not built yet. Run: npm run build");
  };
  app.get("/", page);
  app.get("/g/:id", page);
  app.get("/admin/:id", page);

  // ---------- Socket.IO ----------
  const io = new Server(app.server, {
    // Short heartbeats notice dropped mobile connections quickly; polling fallback stays on.
    pingInterval: 10_000,
    pingTimeout: 20_000,
    maxHttpBufferSize: 16 * 1024,
    serveClient: false,
  });

  io.on("connection", socket => {
    const auth = (socket.handshake.auth ?? {}) as { gameId?: unknown; token?: unknown; adminKey?: unknown };
    const room = getRoom(auth.gameId);
    if (!room) {
      socket.emit("fatal", { error: "noGame", message: ERRORS.noGame.en });
      socket.disconnect(true);
      return;
    }
    const admin = auth.adminKey != null && room.isAdminKey(auth.adminKey);
    if (auth.adminKey != null && !admin) {
      socket.emit("fatal", { error: "notAdmin", message: ERRORS.notAdmin.en });
      socket.disconnect(true);
      return;
    }
    const player = admin ? null : room.byToken(auth.token);
    const data = socket.data as SocketData;
    data.gameId = room.id;
    data.admin = admin;
    data.playerId = player?.id ?? null;

    let set = viewers.get(room.id);
    if (!set) viewers.set(room.id, set = new Set());
    set.add(socket);
    if (data.playerId) room.connect(data.playerId);
    socket.emit("chatHistory", room.chat);
    socket.emit("state", viewFor(room, data));
    markDirty(room.id);

    socket.on("disconnect", () => {
      set!.delete(socket);
      if (data.playerId) room.disconnect(data.playerId);
    });

    // Every request answers through an ack: { ok: true, ... } or { ok: false, error, message }.
    const on = (event: string, fn: (p: Record<string, unknown>) => object | void) => {
      socket.on(event, (payload: unknown, ack?: unknown) => {
        let reply: Ack;
        try {
          const p = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
          reply = { ok: true, ...(fn(p) ?? {}) };
        } catch (e) {
          if (e instanceof RoomError) reply = { ok: false, error: e.code, message: e.message };
          else {
            app.log.error(e);
            reply = { ok: false, error: "server", message: "Something went wrong on the server." };
          }
        }
        if (typeof ack === "function") ack(reply);
      });
    };
    const me = () => data.playerId ?? (() => { throw new RoomError("notPlayer"); })();
    const host = (fn: (p: Record<string, unknown>) => object | void) => (p: Record<string, unknown>) => {
      if (!data.admin) throw new RoomError("notAdmin");
      return fn(p);
    };
    const pid = (p: Record<string, unknown>) => {
      if (typeof p.playerId !== "string") throw new RoomError("badInput");
      return p.playerId;
    };

    on("rtt", () => {}); // connection-quality check from the client

    // Players
    on("requestSeat", p => {
      if (data.admin) throw new RoomError("badInput"); // the host plays from a normal player link
      const rec = room.requestSeat(data.playerId, { name: p.name, seat: p.seat }); // chips: the host decides
      if (!data.playerId) {
        data.playerId = rec.id;
        room.connect(rec.id);
      }
      return { token: rec.token, playerId: rec.id };
    });
    on("cancelRequest", () => room.cancelRequest(me()));
    on("act", p => room.act(me(), parseAction(p)));
    on("voteRunItTwice", p => room.voteRunItTwice(me(), p.yes === true));
    on("show", () => room.show(me()));
    on("sitOut", p => room.setSittingOut(me(), p.value !== false));
    on("standUp", () => room.standUp(me()));
    on("straddle", p => room.setStraddle(me(), p.value !== false));
    on("chat", p => room.say(data.admin ? null : me(), p.text));

    // Host
    on("admin:approveSeat", host(p => room.approveSeat(pid(p), p.amount)));
    on("admin:rejectSeat", host(p => room.rejectSeat(pid(p))));
    on("admin:setStack", host(p => room.setStack(pid(p), p.stack)));
    on("admin:sitOut", host(p => room.setSittingOut(pid(p), p.value !== false)));
    on("admin:kick", host(p => room.kick(pid(p))));
    on("admin:setTimeBank", host(p => room.setTimeBank(typeof p.playerId === "string" ? p.playerId : null, p.seconds)));
    on("admin:addBot", host(p => { room.addBot(p.seat); }));
    on("admin:start", host(() => room.start()));
    on("admin:bombPot", host(p => room.callBombPot(p.value !== false)));
    on("admin:pause", host(() => room.pause()));
    on("admin:resume", host(() => room.resume()));
    on("admin:settings", host(p => {
      if (!p.settings || typeof p.settings !== "object") throw new RoomError("badInput");
      room.updateSettings(p.settings as Record<string, unknown>);
    }));
  });

  app.addHook("preClose", async () => {
    // Close sockets first, so held long-polling requests do not keep the HTTP server open.
    io.close();
    for (const r of rooms.values()) r.dispose();
  });

  return { app, io, rooms, getRoom };
}

function parseAction(p: Record<string, unknown>): Action {
  switch (p.type) {
    case "fold": case "check": case "call": return { type: p.type };
    case "raise":
      if (typeof p.to === "number" && Number.isInteger(p.to) && p.to > 0) return { type: "raise", to: p.to };
  }
  throw new RoomError("badInput");
}

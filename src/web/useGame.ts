// Socket connection to one game: the latest view, chat, and a request helper.
import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type { Ack, ChatMsg, TableView } from "../shared/protocol.ts";

const memory = new Map<string, string>();
export function loadToken(gameId: string): string | undefined {
  try { return localStorage.getItem(`poker.token.${gameId}`) ?? undefined; } catch { return memory.get(gameId); }
}
export function saveToken(gameId: string, token: string) {
  memory.set(gameId, token);
  try { localStorage.setItem(`poker.token.${gameId}`, token); } catch { /* memory only */ }
}

export type ConnStatus = "connecting" | "online" | "offline" | "fatal";

export interface GameConn {
  view: TableView | null;
  chat: ChatMsg[];
  status: ConnStatus;
  fatal: string | null;
  /** Round trip to the server in ms, measured every few seconds (null until known or while offline). */
  latency: number | null;
  /** Server time now (corrects for the device clock being off). */
  serverNow(): number;
  ask(event: string, payload?: object): Promise<Ack<Record<string, unknown>>>;
}

export function useGame(gameId: string, adminKey: string | null): GameConn {
  const [view, setView] = useState<TableView | null>(null);
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [status, setStatus] = useState<ConnStatus>("connecting");
  const [fatal, setFatal] = useState<string | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const skew = useRef(0);
  const sock = useRef<Socket | null>(null);

  useEffect(() => {
    // Default transport order (long-polling first, then upgrade) is the most reliable on Chinese mobile networks.
    const s = io({
      auth: cb => cb(adminKey ? { gameId, adminKey } : { gameId, token: loadToken(gameId) }),
      reconnectionDelayMax: 4000,
      timeout: 15000,
    });
    sock.current = s;
    s.on("connect", () => setStatus("online"));
    s.on("disconnect", () => { setLatency(null); setStatus(st => (st === "fatal" ? st : "offline")); });
    s.on("connect_error", () => setStatus(st => (st === "fatal" ? st : "offline")));
    s.on("fatal", (e: { error: string }) => { setFatal(e.error); setStatus("fatal"); s.disconnect(); });
    s.on("state", (v: TableView) => { skew.current = v.now - Date.now(); setView(v); });
    s.on("chatHistory", (list: ChatMsg[]) => setChat(list));
    s.on("chat", (m: ChatMsg) => setChat(c => [...c.slice(-199), m]));

    // Phones freeze a page in the background and its connection dies quietly; the socket only notices
    // after the heartbeat times out (up to 30 s), and taps in between go nowhere. So when the page comes
    // back after a few seconds away, or the network returns, start a fresh connection straight away.
    let hiddenAt = 0;
    const fresh = () => {
      if (!sock.current || s.disconnected && s.active) return; // already reconnecting by itself
      setStatus("offline");
      s.disconnect().connect();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
      if (!s.connected || Date.now() - hiddenAt > 3000) fresh();
    };
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) fresh(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("online", fresh);

    // Measure the round trip every 5 seconds.
    const ping = setInterval(async () => {
      if (!s.connected || document.visibilityState === "hidden") return;
      const t0 = performance.now();
      try {
        await s.timeout(8000).emitWithAck("rtt", {});
        setLatency(Math.round(performance.now() - t0));
      } catch { setLatency(null); }
    }, 5000);

    return () => {
      clearInterval(ping);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("online", fresh);
      s.disconnect();
      sock.current = null;
    };
  }, [gameId, adminKey]);

  const ask = useCallback(async (event: string, payload: object = {}) => {
    const s = sock.current;
    if (!s) return { ok: false as const, error: "offline", message: "Not connected" };
    // Just back from the background: wait briefly for the new connection instead of dropping the tap.
    if (!s.connected) {
      if (!s.active) s.connect();
      await new Promise<void>(done => {
        const t = setTimeout(done, 6000);
        s.once("connect", () => { clearTimeout(t); done(); });
      });
      if (!s.connected) return { ok: false as const, error: "offline", message: "Not connected" };
    }
    try {
      return await s.timeout(10000).emitWithAck(event, payload);
    } catch {
      return { ok: false as const, error: "timeout", message: "No answer from the server" };
    }
  }, []);

  const serverNow = useCallback(() => Date.now() + skew.current, []);
  return { view, chat, status, fatal, latency, serverNow, ask };
}

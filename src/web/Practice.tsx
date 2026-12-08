// The practice game: a private table with 2 bots that runs entirely in this browser.
// It uses the same game rules and table screen as a real game, but nothing is sent to the server,
// so anyone can try the app (and check their phone or browser) without using the server.
import { useCallback, useEffect, useRef, useState } from "react";
import { PRACTICE, parseAction, Room, RoomError } from "../server/room.ts";
import { viewFor } from "../server/view.ts";
import type { Ack, ChatMsg, TableView } from "../shared/protocol.ts";
import { GameView } from "./Game.tsx";
import type { GameConn } from "./useGame.ts";

function useLocalGame(): GameConn {
  const [view, setView] = useState<TableView | null>(null);
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const room = useRef<Room | null>(null);
  const me = useRef<string | null>(null);

  useEffect(() => {
    const show = () => { if (room.current) setView(viewFor(room.current, { playerId: me.current, admin: false })); };
    const r = Room.practice({
      onChange: show,
      onChat: msg => setChat(c => [...c.slice(-199), msg]),
    });
    room.current = r;
    show();
    return () => { r.dispose(); room.current = null; };
  }, []);

  const ask = useCallback(async (event: string, payload: object = {}): Promise<Ack<Record<string, unknown>>> => {
    const r = room.current;
    if (!r) return { ok: false, error: "offline", message: "Not ready" };
    const p = payload as Record<string, unknown>;
    const mine = () => me.current ?? (() => { throw new RoomError("notPlayer"); })();
    try {
      let out: Record<string, unknown> = {};
      switch (event) {
        case "rtt": break;
        case "requestSeat": {
          const rec = r.requestSeat(me.current, { name: p.name, seat: p.seat });
          if (!me.current) { me.current = rec.id; r.connect(rec.id); }
          out = { token: rec.token, playerId: rec.id };
          break;
        }
        case "cancelRequest": r.cancelRequest(mine()); break;
        case "act": r.act(mine(), parseAction(p)); break;
        case "voteRunItTwice": r.voteRunItTwice(mine(), p.yes === true); break;
        case "show": r.show(mine()); break;
        case "sitOut": r.setSittingOut(mine(), p.value !== false); break;
        case "standUp": r.standUp(mine()); break;
        case "straddle": r.setStraddle(mine(), p.value !== false); break;
        case "chat": r.say(mine(), p.text); break;
        default: throw new RoomError("badInput");
      }
      setView(viewFor(r, { playerId: me.current, admin: false }));
      return { ok: true, ...out };
    } catch (e) {
      if (e instanceof RoomError) return { ok: false, error: e.code, message: e.message };
      console.error(e);
      return { ok: false, error: "server", message: "Something went wrong." };
    }
  }, []);

  const serverNow = useCallback(() => Date.now(), []);
  return { view, chat, status: "online", fatal: null, latency: null, serverNow, ask };
}

export default function Practice() {
  const conn = useLocalGame();
  return <GameView gameId={PRACTICE.id} adminKey={null} conn={conn} />;
}

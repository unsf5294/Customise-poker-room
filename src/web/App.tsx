import { lazy, Suspense } from "react";
import { Game } from "./Game.tsx";
import { Home } from "./Home.tsx";
import { LangProvider } from "./i18n.tsx";

/**
 * The admin key arrives in ?key=. It is moved into this browser's storage and taken out of the
 * address bar, so it does not show up on a stream or in a screenshot.
 */
// The practice game runs its own copy of the game rules in the browser, so it loads only when opened.
const Practice = lazy(() => import("./Practice.tsx"));

function adminKeyFor(gameId: string): string | null {
  const url = new URL(location.href);
  const fromUrl = url.searchParams.get("key");
  const storeKey = `poker.admin.${gameId}`;
  if (fromUrl) {
    try { localStorage.setItem(storeKey, fromUrl); } catch { return fromUrl; }
    url.searchParams.delete("key");
    history.replaceState(null, "", url.pathname + url.search + url.hash);
    return fromUrl;
  }
  try { return localStorage.getItem(storeKey); } catch { return null; }
}

export function App() {
  const path = location.pathname;
  const player = path.match(/^\/g\/([a-z2-9]{8})\/?$/);
  const admin = path.match(/^\/admin\/([a-z2-9]{8})\/?$/);
  if (path === "/g/practice") location.replace("/practice"); // the old shared practice table
  let page = <Home />;
  if (path === "/practice" || path === "/practice/") page = <Suspense fallback={null}><Practice /></Suspense>;
  else if (player) page = <Game gameId={player[1]} adminKey={null} />;
  else if (admin) page = <Game gameId={admin[1]} adminKey={adminKeyFor(admin[1]) ?? "missing"} />;
  return <LangProvider>{page}</LangProvider>;
}

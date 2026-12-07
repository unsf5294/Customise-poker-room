// Starts the poker server. Settings come from environment variables (or a .env file):
//   PORT           default 3000
//   HOST           default 127.0.0.1 (Caddy in front handles HTTPS); use 0.0.0.0 to test on a LAN
//   HOST_PASSWORD  needed to create games; a random one is printed if it is not set
//   DATA_DIR       default ./data (SQLite database lives here)
//   ROOM_NAME      small name at the bottom of the felt (a placeholder if not set)
//   FELT_TITLE     big title at the top of the felt (a placeholder if not set)
//   FELT_LOGO      image file shown before the title; "none" for no image (a placeholder if not set)
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { buildServer } from "./app.ts";
import { secret } from "./ids.ts";
import { Store } from "./store.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
const dataDir = resolve(process.env.DATA_DIR ?? "data");
let hostPassword = process.env.HOST_PASSWORD ?? "";
if (!hostPassword) {
  hostPassword = secret().slice(0, 12);
  console.log(`No HOST_PASSWORD set. Host password for this run: ${hostPassword}`);
}

const store = new Store(resolve(dataDir, "poker.db"));
const env = (name: string) => process.env[name]?.trim() || undefined;
const brand = { roomName: env("ROOM_NAME"), feltTitle: env("FELT_TITLE"), feltLogo: env("FELT_LOGO") };
const { app } = await buildServer({ store, hostPassword, webDir: "dist", logger: true, brand });
await app.listen({ port, host });

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    await app.close();
    store.close();
    process.exit(0);
  });
}

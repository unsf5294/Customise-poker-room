// Felt branding comes from the server's settings; anything unset is a placeholder.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { type Brand, buildServer } from "../src/server/app.ts";
import { Store } from "../src/server/store.ts";

const dir = mkdtempSync(join(tmpdir(), "brand-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function get(brand: Brand | undefined, path: string) {
  const store = new Store(":memory:");
  const { app } = await buildServer({ store, hostPassword: "x", brand });
  const r = await app.inject({ method: "GET", url: path });
  await app.close();
  store.close();
  return r;
}

describe("brand", () => {
  it("shows placeholders when nothing is set", async () => {
    const r = await get(undefined, "/api/brand");
    expect(r.json()).toEqual({ roomName: null, feltTitle: null, logo: "placeholder" });
    expect((await get(undefined, "/brand/logo")).statusCode).toBe(404);
  });

  it("serves the configured names and logo", async () => {
    const file = join(dir, "logo.png");
    writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const brand = { roomName: "ACES", feltTitle: "FRIDAY GAME", feltLogo: file };
    expect((await get(brand, "/api/brand")).json()).toEqual({ roomName: "ACES", feltTitle: "FRIDAY GAME", logo: "file" });
    const img = await get(brand, "/brand/logo");
    expect(img.statusCode).toBe(200);
    expect(img.headers["content-type"]).toBe("image/png");
  });

  it("hides the logo when it is turned off or its file is missing", async () => {
    expect((await get({ feltLogo: "none" }, "/api/brand")).json().logo).toBe("none");
    expect((await get({ feltLogo: join(dir, "missing.png") }, "/api/brand")).json().logo).toBe("none");
    expect((await get({ feltLogo: join(dir, "missing.png") }, "/brand/logo")).statusCode).toBe(404);
  });
});

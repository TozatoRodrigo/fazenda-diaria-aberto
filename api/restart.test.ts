import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { expect, onTestFinished, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { openDatabase } from "../infra/database.js";
import { Browser, isolatedConfig, startApi } from "./client.test.support.js";

const gate = "A porteira do pasto 3 não está fechando direito.";

test("CA5, CA6 e F01-CA8 • 503 sem gravar, retomada com 1 recibo, 1 nota e a mesma queueKey após reiniciar", async () => {
  // O modo local guarda os dados entre reinícios. O de teste apaga ao parar.
  const config = { ...isolatedConfig(4), mode: "local" as const };
  onTestFinished(() => rmSync(config.directory, { recursive: true, force: true }));
  let db = await openDatabase(config);
  let app = await startApi(db, config);
  const key = randomUUID();
  let session: components["schemas"]["Session"];
  let receipt: components["schemas"]["Receipt"];
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const lia = new Browser(app, config);
    session = await lia.signIn("lia");
    expect((await lia.send("GET", "/health")).statusCode).toBe(200);
    await db.stop();
    const health = await lia.send("GET", "/health");
    expect(health.statusCode).toBe(503);
    expect(health.json()).toEqual({ api: "up", database: "down" });
    for (const refused of [
      await lia.addNote(gate, key),
      await lia.search(),
      await lia.send("GET", "/api/session"),
      await lia.send("GET", `/api/notes/${randomUUID()}`),
      await lia.send("POST", "/api/session/logout"),
      await lia.send("POST", "/api/session", { body: { identifier: "lia", password: "x" } }),
    ]) {
      expect(refused.statusCode).toBe(503);
      expect(refused.json()).toEqual({ code: "UNAVAILABLE" });
      expect(refused.headers["set-cookie"]).toBeUndefined();
    }
    await db.start();
    const created = await lia.addNote(gate, key);
    expect(created.statusCode).toBe(201);
    receipt = created.json();
    const repeated = await lia.addNote(gate, key);
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json()).toEqual(receipt);
    expect((await lia.addNote("Outro texto", key)).statusCode).toBe(409);
  } finally {
    await app.close();
    await db.close();
  }

  db = await openDatabase(config);
  app = await startApi(db, config);
  try {
    const lia = new Browser(app, config);
    lia.cookies.set("farm_device", session.deviceId);
    const { deviceId, queueKey } = await lia.signIn("lia");
    expect([deviceId, queueKey]).toEqual([session.deviceId, session.queueKey]);
    expect((await lia.addNote(gate, key)).json()).toEqual(receipt);
    expect((await lia.addNote("Outro texto", key)).statusCode).toBe(409);
    const page = (await lia.search()).json<components["schemas"]["NotePage"]>();
    expect(page).toMatchObject({ total: 1, items: [{ id: receipt.id, text: gate }] });
  } finally {
    await app.close();
    await db.close();
    vi.restoreAllMocks();
  }
  // O banco sobe três vezes dentro deste teste. Medido em 26/12/2026: 12,2, 14,1 e 12,2 s isolado e 20,6 s
  // com a máquina cheia. Limite aceito pelo QA. Se passar de 60 s, investigue: ele não sobe de novo.
}, 60_000);

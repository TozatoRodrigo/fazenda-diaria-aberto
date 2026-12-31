import { expect, test } from "vitest";
import { openDatabase } from "./database.js";
import { settings } from "./settings.js";

test("PostgreSQL local aceita escrita e leitura pela aplicação sem superusuário", async () => {
  const config = settings("test");
  const db = await openDatabase(config);
  try {
    const state = await db.pool.query(
      "SELECT inet_server_addr() AS host, inet_server_port() AS port, current_user AS name, rolsuper FROM pg_roles WHERE rolname = current_user",
    );
    expect(state.rows).toEqual([
      { host: "127.0.0.1", port: config.databasePort, name: "app", rolsuper: false },
    ]);
    const { rows } = await db.pool.query(`
      SELECT current_setting('TimeZone') AS zone,
        to_tsvector('simple', 'MANUTENÇÃO da porteira') @@ plainto_tsquery('simple', 'manutenção') AS found,
        (timestamptz '2026-06-09 01:10:00Z' AT TIME ZONE 'America/Sao_Paulo')::date::text AS day
    `);
    expect(rows).toEqual([{ zone: "UTC", found: true, day: "2026-06-08" }]);
    await db.pool.query("CREATE TABLE probe (value text NOT NULL)");
    await db.pool.query("INSERT INTO probe VALUES ($1)", ["ação ☕"]);
    expect((await db.pool.query("SELECT value FROM probe")).rows).toEqual([{ value: "ação ☕" }]);
  } finally {
    await db.close();
  }
});

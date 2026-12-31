import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { expect, onTestFinished, test } from "vitest";
import { openDatabase } from "../infra/database.js";
import { isolatedConfig } from "./client.test.support.js";
import { transaction } from "./database.js";
import { migrate } from "./migrations.js";

test("F00 001 • aplica, reaplica com dados e desfaz sem tocar no que já existia", async () => {
  const config = isolatedConfig(6);
  onTestFinished(() => rmSync(config.directory, { recursive: true, force: true }));
  const db = await openDatabase(config);
  const { pool } = db;
  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  try {
    await pool.query("CREATE TABLE previous_data AS SELECT 42 AS value");
    await Promise.all([run("up"), run("up")]);
    const person = randomUUID();
    await pool.query(
      "INSERT INTO users (id, identifier, alias, role, password_hash) VALUES ($1, 'x', 'X', 'field', 'x')",
      [person],
    );
    const insert =
      "INSERT INTO notes (id, author_id, occurred_at, text) VALUES ($1, $2, now(), $3)";
    await pool.query(insert, [randomUUID(), person, "Café ☕"]);
    await run("up");
    expect((await pool.query("SELECT text FROM notes")).rows).toEqual([{ text: "Café ☕" }]);
    for (const invalid of ["", "🙂".repeat(8001)]) {
      await expect(pool.query(insert, [randomUUID(), person, invalid])).rejects.toMatchObject({
        code: "23514",
      });
    }
    await expect(pool.query(insert, [randomUUID(), randomUUID(), "x"])).rejects.toMatchObject({
      code: "23503",
    });
    await expect(
      pool.query(
        "INSERT INTO users (id, identifier, alias, role, password_hash) VALUES ($1, 'y', 'Y', 'manager', 'x')",
        [randomUUID()],
      ),
    ).rejects.toMatchObject({ code: "23514" });
    // Cada "down" desfaz uma migração. A de F00 é a última a sair.
    const applied = () => pool.query("SELECT FROM schema_migrations");
    for (let left = (await applied()).rowCount; left; left--) await run("down");
    expect((await applied()).rowCount).toBe(0);
    const tables = await pool.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    expect(tables.rows).toEqual([
      { tablename: "previous_data" },
      { tablename: "schema_migrations" },
    ]);
    await run("up");
    expect((await pool.query("SELECT count(*)::int AS notes FROM notes")).rows).toEqual([
      { notes: 0 },
    ]);
    expect((await pool.query("SELECT value FROM previous_data")).rows).toEqual([{ value: 42 }]);
  } finally {
    await db.close();
  }
});

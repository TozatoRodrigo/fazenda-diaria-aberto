import type { PoolClient } from "pg";
import * as f00 from "./migrations/001_f00.js";
import * as f02 from "./migrations/003_f02.js";
import * as f03 from "./migrations/004_f03.js";
import * as f04 from "./migrations/005_f04.js";
import * as f05 from "./migrations/006_f05.js";
import * as f06 from "./migrations/007_f06.js";
import * as f07 from "./migrations/008_f07.js";
import * as f08 from "./migrations/009_f08.js";
import * as f09 from "./migrations/010_f09.js";
import * as f11 from "./migrations/012_f11.js";
import * as f12 from "./migrations/013_f12.js";
import * as f13 from "./migrations/014_f13.js";
import * as f14 from "./migrations/015_f14.js";
import * as f14Decisions from "./migrations/015_f14_decisions.js";
import * as f15 from "./migrations/016_f15.js";
import * as f16 from "./migrations/017_f16.js";
import * as f17 from "./migrations/018_f17.js";
import * as f20 from "./migrations/021_f20.js";
import * as f21 from "./migrations/022_f21.js";
import * as f21SameExit from "./migrations/022_f21_same_exit.js";
import * as f22 from "./migrations/023_f22.js";
import * as f02Prepared from "./migrations/024_f02_prepared.js";
import * as f28 from "./migrations/029_f28.js";

// SQL em módulos para entrar no build. A ordem é a de entrada em "main": a nova vai no fim.
// "down" desfaz só a última aplicada.
const migrations = [
  f00,
  f02,
  f03,
  f04,
  f05,
  f06,
  f15,
  f16,
  f07,
  f08,
  f09,
  f11,
  f12,
  f13,
  f14,
  f14Decisions,
  f02Prepared,
  f20,
  f21,
  f17,
  f21SameExit,
  f22,
  f28,
];

// Os limites de tempo protegem as consultas. Uma migração que refaz a tabela cresce com os dados e, cortada
// por eles, impediria a API de subir. Estes valem só para ela: 10 minutos na conexão, nenhum no banco.
const run = (client: PoolClient, text: string) => {
  const unhurried = { text, query_timeout: 600_000 };
  return client.query(unhurried);
};

export async function migrate(client: PoolClient, direction: "up" | "down") {
  await client.query("SET LOCAL statement_timeout = 0");
  await run(client, "SELECT pg_advisory_xact_lock(4120)");
  await client.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
  );
  const { rows } = await client.query<{ name: string }>("SELECT name FROM schema_migrations");
  const applied = new Set(rows.map((row) => row.name));
  if (direction === "down") {
    const last = migrations.findLast((migration) => applied.has(migration.name));
    if (!last) return;
    await run(client, last.down);
    await client.query("DELETE FROM schema_migrations WHERE name = $1", [last.name]);
    return;
  }
  for (const migration of migrations) {
    if (applied.has(migration.name)) continue;
    await run(client, migration.up);
    await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [migration.name]);
  }
}

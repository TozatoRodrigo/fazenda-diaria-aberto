import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import EmbeddedPostgres from "embedded-postgres";
import { Pool } from "pg";
import type { settings } from "./settings.js";

function credentials(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, ".env");
  if (!existsSync(file)) {
    const generate = () => randomBytes(32).toString("hex");
    writeFileSync(file, `PGPASSWORD=${generate()}\nPGADMIN=${generate()}\n`, {
      flag: "wx",
      mode: 0o600,
    });
  }
  const { PGPASSWORD, PGADMIN } = parseEnv(readFileSync(file, "utf8"));
  if (!PGPASSWORD || !PGADMIN) throw new Error("Credenciais locais ausentes.");
  return { password: PGPASSWORD, admin: PGADMIN };
}

export async function openDatabase(config: ReturnType<typeof settings>) {
  const { directory, databasePort: port, mode } = config;
  const { password, admin } = credentials(directory);
  const databaseDir = join(directory, "data");
  const host = "127.0.0.1";
  const cluster = new EmbeddedPostgres({
    databaseDir,
    port,
    user: "postgres",
    password: admin,
    authMethod: "scram-sha-256",
    autoRehydrateSymlinks: true,
    persistent: mode === "local" || mode === "demo",
    initdbFlags: ["--encoding=UTF8", "--locale=C.utf8"],
    postgresFlags: ["-h", host, "-c", "unix_socket_directories=", "-c", "timezone=UTC"],
    onLog: () => undefined,
    onError: () => console.error("Falha de conexão com o banco local."),
  });

  if (!existsSync(join(databaseDir, "PG_VERSION"))) {
    // O initdb grava uma senha transitória. Limitar o temporário à pasta privada.
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = directory;
    try {
      await cluster.initialise();
    } finally {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
    }
  }
  await cluster.start();
  const owner = cluster.getPgClient("postgres", host);
  try {
    await owner.connect();
    const role = await owner.query("SELECT 1 FROM pg_roles WHERE rolname = 'app'");
    if (!role.rowCount) {
      const result = await owner.query<{ sql: string }>(
        "SELECT format('CREATE ROLE app LOGIN PASSWORD %L', $1::text) AS sql",
        [password],
      );
      const command = result.rows[0];
      if (!command) throw new Error("Não foi possível preparar o papel local.");
      await owner.query(command.sql);
    }
    await owner.query("GRANT CREATE ON SCHEMA public TO app");
  } catch (error) {
    await cluster.stop();
    throw error;
  } finally {
    await owner.end();
  }

  const pool = new Pool({
    host,
    port,
    password,
    user: "app",
    database: "postgres",
    max: 5,
    connectionTimeoutMillis: 1500,
    statement_timeout: 3000,
    query_timeout: 4000,
  });
  pool.on("error", () => console.error("Conexão ociosa interrompida."));
  async function close() {
    try {
      await pool.end();
    } finally {
      await cluster.stop();
    }
  }
  try {
    await pool.query("SELECT 1");
  } catch (error) {
    await close();
    throw error;
  }
  return { pool, close, stop: () => cluster.stop(), start: () => cluster.start() };
}

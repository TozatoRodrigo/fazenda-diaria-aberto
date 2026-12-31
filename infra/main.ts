import { resolve } from "node:path";
import { createInterface } from "node:readline";
import fastifyStatic from "@fastify/static";
import { registerApi } from "../api/index.js";
import { openDatabase } from "./database.js";
import { registerHealth } from "./health.js";
import { createServer } from "./http.js";
import { settings } from "./settings.js";

async function run() {
  const mode = process.env.APP_MODE ?? "local";
  if (mode !== "local" && mode !== "e2e" && mode !== "demo") throw new Error("Modo inválido.");
  const config = settings(mode);
  const app = createServer(config.origin);
  const db = await openDatabase(config);
  try {
    registerHealth(app, db.pool);
    await registerApi(app, db.pool, config);
    await app.register(fastifyStatic, {
      root: resolve("dist/web"),
      serve: true,
      cacheControl: false,
    });
    await app.listen({ host: config.host, port: config.port });
    // Na demo, o endereço público é interno da casa e não vai para o registro.
    const address = `http://${config.host}:${config.port}`;
    console.info(`HTTP ${address} | PostgreSQL 127.0.0.1:${config.databasePort}`);
  } catch (error) {
    await app.close();
    await db.close();
    throw error;
  }

  // O embedded-postgres já encerra o processo filho ao receber SIGINT ou SIGTERM.
  const shutdown = () => void app.close().then(() => db.pool.end());
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  if (mode === "local") {
    // Controle do banco só pela entrada local do processo, sem rota administrativa.
    const input = createInterface({ input: process.stdin, terminal: false });
    let online = true;
    for await (const line of input) {
      if (line === "db:stop" && online) {
        await db.stop();
        online = false;
        console.info("PostgreSQL parado.");
      }
      if (line === "db:start" && !online) {
        await db.start();
        online = true;
        console.info("PostgreSQL retomado.");
      }
    }
  }
}

run().catch(() => {
  console.error("Falha na inicialização. Confira a cópia, as portas e o banco local.");
  process.exitCode = 1;
});

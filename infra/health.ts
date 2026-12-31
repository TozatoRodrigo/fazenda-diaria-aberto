import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { components } from "../contrato/generated.js";

export function registerHealth(app: FastifyInstance, pool: Pool) {
  app.get("/health", async (_request, reply) => {
    try {
      await pool.query("SELECT 1");
      return { api: "up", database: "up" } satisfies components["schemas"]["HealthUp"];
    } catch {
      return reply
        .code(503)
        .send({ api: "up", database: "down" } satisfies components["schemas"]["HealthDown"]);
    }
  });
}

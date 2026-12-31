import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { components } from "../contrato/generated.js";
import { isolatedConfig, openFarm } from "./client.test.support.js";
import { cursorFor } from "./cursor.js";
import { openSigner } from "./secrets.js";

type Page = components["schemas"]["DeliveryPage"];
type Line = { id: string; day: string; left: string };
const sale = randomUUID();
let farm: Awaited<ReturnType<typeof openFarm>>;
let lines: Line[];
let position: (index: number) => string | null;

beforeAll(async () => {
  const config = isolatedConfig(12);
  // Todo pedido com login grava a renovação da sessão, e o disco da máquina de teste às vezes leva mais de 1 s
  // para confirmar. Sem essa espera, o limite de 1 s mede a consulta. Deixa de ser medida a espera do disco
  // em cada pedido.
  farm = await openFarm(config, { diskWait: false });
  const { pool } = farm.db;
  const { session } = farm.signedIn("gestao");
  const page = cursorFor(
    openSigner(config.directory),
    { session, tokenHash: Buffer.alloc(0) },
    "searchDeliveries",
    sale,
  );
  // Só para volume: duas vendas de café, entregas de 0,001 saca distribuídas em 100 dias.
  for (const [id, quantity] of [
    [sale, 20],
    [randomUUID(), 80],
  ] as const) {
    await pool.query(
      `WITH lot AS (INSERT INTO lots (label, activity, unit) VALUES (gen_random_uuid()::text, 'coffee', 'bag60kg') RETURNING id)
       INSERT INTO sales (id, actor_id, day, lot_id, offer_id, subject, original, quantity)
       SELECT $1, $2, '2026-01-01', id, gen_random_uuid(), '{}', '{}', $3 FROM lot`,
      [id, session.person.id, quantity],
    );
    for (let i = 0; i < quantity; i += 10) {
      await pool.query(
        `INSERT INTO deliveries (id, sale_id, actor_id, day, quantity)
         SELECT gen_random_uuid(), s.id, s.actor_id, s.day + n % 100, 0.001
         FROM sales s, generate_series(1, 10000) n WHERE s.id = $1`,
        [id],
      );
    }
  }
  await pool.query("ANALYZE deliveries");
  lines = (
    await pool.query<Line>(
      `SELECT id, day::text AS day, trim_scale(20 - 0.001 * row_number() OVER (ORDER BY day, id))::text AS left
     FROM deliveries WHERE sale_id = $1 ORDER BY day DESC, id DESC`,
      [sale],
    )
  ).rows;
  expect(lines).toHaveLength(20000);
  position = (index) => {
    const last = lines[index - 1];
    return last && index < lines.length ? page.write("1", last.day, last.id) : null;
  };
});
afterAll(() => farm?.close());

// Blocos independentes para percorrer as 400 páginas sem mudar o limite de tempo de um teste.
test.each(Array.from({ length: 10 }, (_, i) => i * 40))(
  "F21 CA7 • 20.000 entregas na venda e 100.000 na fazenda, após %i páginas",
  async (offset) => {
    const { browser } = farm.signedIn("gestao");
    let cursor = position(offset * 50);
    const times: number[] = [];
    for (let i = offset; i < offset + 40; i++) {
      const start = performance.now();
      const response = await browser.send("POST", `/api/sales/${sale}/deliveries/search`, {
        body: { limit: 50, ...(cursor && { cursor }) },
      });
      const result = response.json<Page>();
      const elapsed = performance.now() - start;
      expect(response.statusCode).toBe(200);
      expect(elapsed).toBeLessThan(1000);
      times.push(elapsed);
      expect(
        result.items.map(({ id, day, reservedRemaining }) => ({
          id,
          day,
          left: reservedRemaining,
        })),
      ).toEqual(lines.slice(i * 50, (i + 1) * 50));
      cursor = result.nextCursor;
      expect(cursor).toBe(position((i + 1) * 50));
    }
    console.info(
      `F21 busca de entregas: ${offset + 1}ª ${times[0]?.toFixed()} ms, ${offset + 40}ª ${times.at(-1)?.toFixed()} ms, pior ${Math.max(...times).toFixed()} ms`,
    );
  },
);

import { afterAll, beforeAll, expect, test } from "vitest";
import type { components } from "../contrato/generated.js";
import { isolatedConfig, openFarm } from "./client.test.support.js";

type Today = components["schemas"]["Today"];
const body = { day: "2026-04-10", from: "2026-01-01" };
let farm: Awaited<ReturnType<typeof openFarm>>;
let lastNote: string | undefined;

beforeAll(async () => {
  // Todo pedido com login grava a renovação da sessão, e o disco da máquina de teste às vezes leva mais de 1 s
  // para confirmar. Sem essa espera, o limite de 1 s mede a consulta. Deixa de ser medida a espera do disco
  // em cada pedido.
  farm = await openFarm(isolatedConfig(12), { diskWait: false });
  const { pool } = farm.db;
  const author = farm.signedIn("lia").session.person.id;
  const actor = farm.signedIn("gestao").session.person.id;
  // Só para volume, em 100 dias. O gasto n vale 4n centavos, em 2 parcelas de 2n que vencem no dia dele,
  // e a primeira tem uma baixa de n: 5.000 custos, 10.000 parcelas e 5.000 baixas.
  // Em blocos, porque cada linha é conferida no fim da transação.
  for (let start = 1; start < 5000; start += 500) {
    await pool.query(
      `WITH wanted AS (
       SELECT n, gen_random_uuid() AS entry, gen_random_uuid() AS expense, gen_random_uuid() AS first,
         '2026-01-01'::date + n % 100 AS day FROM generate_series($3::int, $3::int + 499) n
     ), e AS (
       INSERT INTO entries (id, author_id, occurred_at, day, state, operation)
       SELECT entry, $1, day, day, 'reviewed', '{"kind": "expense"}' FROM wanted
     ), x AS (
       INSERT INTO expenses (id, entry_id, amount_cents, category, treatment, criterion)
       SELECT expense, entry, 4 * n, 'Insumo ' || n % 20, 'cost', 'Uso' FROM wanted
     ), a AS (
       INSERT INTO allocations (expense_id, activity, amount_cents)
       SELECT expense, (ARRAY['coffee', 'beef', 'milk', 'general'])[n % 4 + 1], 4 * n FROM wanted
     ), i AS (
       INSERT INTO installments (id, expense_id, position, due_on, amount_cents)
       SELECT first, expense, 1, day, 2 * n FROM wanted
       UNION ALL SELECT gen_random_uuid(), expense, 2, day, 2 * n FROM wanted
     )
     INSERT INTO cash_moves (installment_id, actor_id, day, amount_cents)
     SELECT first, $2, day, n FROM wanted`,
      [author, actor, start],
    );
  }
  // A última a chegar é a do fato mais antigo.
  for (let start = 1; start < 20000; start += 4000) {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO notes (author_id, occurred_at, received_at, text)
     SELECT $1, '2026-04-10'::timestamptz - n * interval '1 minute',
       '2026-04-10'::timestamptz + n * interval '1 second',
       'Porteira aberta no pasto de cima, gado conferido e cerca com arame novo. ' || n
     FROM generate_series($2::int, $2::int + 3999) n RETURNING id`,
      [author, start],
    );
    lastNote = rows.at(-1)?.id;
  }
  await pool.query("ANALYZE");
});
afterAll(() => farm?.close());

const sum = (wanted: (n: number) => boolean) =>
  Array.from({ length: 5000 }, (_, i) => i + 1)
    .filter(wanted)
    .reduce((total, n) => total + n, 0);
const cost = (activity: number) => 4 * sum((n) => n % 4 === activity);

test("F23 • painel com 20.000 notas e 20.000 linhas financeiras: 10 pedidos, 5 por vez, cada um em menos de 1 s", async () => {
  const { rows } = await farm.db.pool.query(
    `SELECT (SELECT count(*) FROM notes)::int AS notes, (SELECT count(*) FROM allocations)::int
       + (SELECT count(*) FROM installments)::int + (SELECT count(*) FROM cash_moves)::int AS lines`,
  );
  expect(rows).toEqual([{ notes: 20000, lines: 20000 }]);
  const { browser } = farm.signedIn("gestao");
  const times: number[] = [];
  const ask = async () => {
    const start = performance.now();
    const answer = await browser.send("POST", "/api/today", { body });
    times.push(performance.now() - start);
    return answer;
  };
  // O último dia é o dos gastos com resto 99.
  const today = sum((n) => n % 100 === 99);
  for (let round = 0; round < 2; round++) {
    for (const answer of await Promise.all(Array.from({ length: 5 }, ask))) {
      expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
      const found = answer.json<Today>();
      expect(found).toMatchObject({
        paidCents: today,
        dueTodayCents: 3 * today,
        costs: {
          coffeeCents: cost(0),
          beefCents: cost(1),
          milkCents: cost(2),
          generalCents: cost(3),
          totalCents: 4 * sum(() => true),
        },
      });
      expect(found.mostRecentNote?.id).toBe(lastNote);
    }
  }
  console.info(`F23 painel: ${times.map((ms) => ms.toFixed()).join(", ")} ms`);
  expect(Math.max(...times)).toBeLessThan(1000);
});

import { expect, type Page, test } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { dayKey, hourOf } from "../../web/time.js";
import { button, go, leave, received, slow, write } from "./screen.js";
import { createPhrase, enter, freshCode, inventWord, open, query } from "./server.js";

// Tempo com a API e o banco de verdade. A fonte é a simulada da própria API, sem pedido para fora.
test.describe.configure({ timeout: 300_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
  // A API não procura a fonte no minuto zero, e a virada da hora trocaria o primeiro bloco.
  const minute = () => new Date().getUTCMinutes();
  await expect.poll(() => minute() > 0 && minute() < 57, { timeout: 250_000 }).toBe(true);
  await query("DELETE FROM forecast_cache");
});

type Row = { attempted: Date; checked: Date; start: string; blocks: number };
const cached = () =>
  query<Row>(
    `SELECT attempted_at AS attempted, checked_at AS checked, intervals->0->>'start' AS start,
            jsonb_array_length(intervals) AS blocks FROM forecast_cache`,
  );
const next24h = (page: Page) => page.getByRole("region", { name: "Ecoporanga, próximas 24 horas" });
const days = (page: Page) => page.getByRole("region", { name: "Hoje e próximos 3 dias" });
const checkedAt = (page: Page) => page.getByRole("main").getByRole("status").first();

/** “08/06 às 08h07”, e “08/06 às 08h” na hora cheia. */
function moment(instant: string | number | Date) {
  const time = new Date(instant).getTime();
  const [, month, day] = dayKey(time).split("-");
  return `${day}/${month} às\u00a0${hourOf(time).replace(/00$/, "")}`;
}

test("F15-CA1, CA3 e CA8 • Lia e a gestão leem a mesma cópia, com as horas do banco, e a fonte é procurada uma vez só", async ({
  page,
}) => {
  await open(page, "lia");
  await go(page, "#/tempo", "Tempo");
  await expect(next24h(page)).toContainText("6 mm de chuva", slow);
  const [row, ...others] = await cached();
  if (!row) throw new Error("A previsão não ficou no banco.");
  expect(others).toEqual([]);
  const until = new Date(row.start).getTime() + 24 * 60 * 60_000;
  const reads = async () => {
    await expect(next24h(page)).toContainText("6 mm de chuva", slow);
    await expect(next24h(page)).toContainText(`De ${moment(row.start)} até ${moment(until)}`);
    await expect(next24h(page)).toContainText("Previsão simulada");
    await expect(next24h(page)).not.toContainText("desatualizada");
    await expect(checkedAt(page)).toHaveText(`Última consulta: ${moment(row.checked)}`);
    await expect(days(page).getByRole("listitem").first()).toContainText(/1\smm/);
  };
  await reads();
  await button(page, "Atualizar").click();
  await reads();
  await leave(page);

  await enter(page, "gestao", undefined, await freshCode());
  await createPhrase(page, "gestao");
  await go(page, "#/tempo", "Tempo");
  await reads();
  expect(await cached()).toEqual([row]);
});

test("F15-CA4 • a cópia vencida avisa, sem cópia não há número, e a pessoa continua anotando", async ({
  page,
}) => {
  await open(page, "lia");
  await go(page, "#/tempo", "Tempo");
  await expect(next24h(page)).toContainText("6 mm de chuva", slow);
  const update = async () => {
    const answer = page.waitForResponse("**/api/forecast");
    await button(page, "Atualizar").click();
    expect((await answer).status()).toBe(200);
  };

  // A fonte falhou na última tentativa e só pode ser procurada mais tarde.
  await query(`UPDATE forecast_cache SET attempted_at = now(), next_attempt_at = now() + interval '1 hour',
                      expires_at = now() - interval '1 minute'`);
  await update();
  await expect(next24h(page)).toContainText("Previsão desatualizada");
  await expect(next24h(page)).toContainText("6 mm de chuva");

  await query(`UPDATE forecast_cache SET intervals = NULL, issued_at = NULL, checked_at = NULL,
                      expires_at = NULL, modified_at = NULL`);
  await update();
  await expect(next24h(page)).toContainText("Sem previsão");
  await expect(next24h(page)).not.toContainText("mm");
  await expect(days(page)).toHaveCount(0);
  await expect(checkedAt(page)).toHaveText("Última consulta: sem dado");
  const text = `Porteira do pasto 3 aberta, ${inventWord()}.`;
  await write(page, text);
  await expect(received(page)).toBeVisible(slow);
  expect(await query("SELECT text FROM notes WHERE text = $1", [text])).toEqual([{ text }]);

  // Passada a espera, a fonte responde e o aviso some.
  await query("UPDATE forecast_cache SET next_attempt_at = now() - interval '1 second'");
  await go(page, "#/tempo", "Tempo");
  await expect(next24h(page)).toContainText("6 mm de chuva", slow);
  await expect(next24h(page)).not.toContainText("desatualizada");
});

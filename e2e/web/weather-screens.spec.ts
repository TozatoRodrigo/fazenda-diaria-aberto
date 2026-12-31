import { expect, test } from "@playwright/test";
import { gate, hold, next, note, reply, simulate } from "./farm.js";
import { type Forecast, forecastAt, noForecast, partialAt } from "./farm-weather.js";
import { matrix } from "./matrix.js";
import { button, go, title } from "./screen.js";

// Tempo e a faixa de Hoje em cada tamanho, com uma imagem por situação.
test.describe.configure({ timeout: 120_000 });

const api = "**/api/forecast";
const morning = "2026-06-08T08:07:00-03:00";
const old: Forecast = { ...forecastAt("2026-06-08T02:07:00-03:00"), status: "stale" };
const over: Forecast = { ...forecastAt("2026-06-07T07:07:00-03:00"), status: "stale" };

/** Um bloco por hora, como a fonte de verdade, e os textos mais compridos que o contrato aceita. */
function hourly(): Forecast {
  const start = Date.parse("2026-06-08T08:00:00-03:00");
  const at = (hours: number) => new Date(start + hours * 3_600_000).toISOString();
  const words = "Instituto Meteorológico inventado para conferir textos compridos. ";
  return {
    ...forecastAt(morning),
    // Na previsão simulada a origem é frase da tela. Só a real mostra o que o servidor manda.
    sample: false,
    source: words.repeat(2).slice(0, 120).trim(),
    credit: words.repeat(4).slice(0, 240).trim(),
    rainNext24hMm: 1234.5,
    intervals: Array.from({ length: 72 }, (_, hours) => ({
      start: at(hours),
      end: at(hours + 1),
      rainMm: hours % 5 ? 0.04 * hours : 120.5,
      rainChancePct: hours % 3 ? hours : null,
      temperatureC: 31.5 - (hours % 24),
      windMps: hours % 7 ? 12.5 : null,
    })),
  };
}

matrix("F15", (check, size) => {
  test("F15-CA1, CA4 e CA7 • Tempo em cada situação", async ({ page, context }) => {
    await page.clock.install({ time: new Date(morning) });
    const farm = await simulate(context, [], "lia");
    farm.weather.forecast = forecastAt(morning);
    const refresh = async (forecast: Forecast, text: string, name: string) => {
      farm.weather.forecast = forecast;
      await button(page, "Atualizar").click();
      await expect(page.getByRole("main")).toContainText(text);
      await check(page, name);
    };
    const first = await hold(farm, page, api);
    await page.goto("/#/tempo");
    await expect(page.getByText("Buscando a previsão…")).toBeVisible();
    await check(page, "tempo-buscando");
    first.lose();
    await expect(page.getByText("Não foi possível abrir a previsão")).toBeVisible();
    await check(page, "tempo-falhou");
    await button(page, "Tentar de novo").click();
    await expect(page.getByText("De 08/06 às 08h até 09/06 às 08h")).toBeVisible();
    await check(page, "tempo");
    await refresh(partialAt(morning), "Previsão parcial", "tempo-parcial");
    await refresh(old, "De 08/06 às 02h até 09/06 às 02h", "tempo-desatualizada");
    await refresh(over, "O último total valia até", "tempo-sem-total");
    await refresh(noForecast, "Sem previsão", "tempo-sem-previsao");
    await refresh(hourly(), "1.234,5 mm", "tempo-comprida");
    // Ao lado da lista por hora, o cartão azul acaba logo depois do texto dele.
    const spare = await page.locator(".next-day").evaluate((card) => {
      const last = card.lastElementChild ?? card;
      return card.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
    });
    expect(spare).toBeLessThan(2 * size.letter);
    await refresh(forecastAt(morning), "De 08/06 às 08h até 09/06 às 08h", "tempo-de-novo");
    await next(page, api, (route) => reply(route, 503, { code: "UNAVAILABLE" }));
    await button(page, "Atualizar").click();
    await expect(page.getByText("Dados anteriores")).toBeVisible();
    await check(page, "tempo-anterior");
    await next(page, api, (route) => reply(route, 403, { code: "FORBIDDEN" }));
    await button(page, "Atualizar").click();
    await expect(page.getByText("Sem permissão")).toBeVisible();
    await check(page, "tempo-sem-permissao");
  });

  test("F15-CA4 e CA7 • a faixa de Hoje em cada situação", async ({ page, context }) => {
    await page.clock.install({ time: new Date(morning) });
    const farm = await simulate(context, [note(1, "lia", "06-08T07:35", gate)], "gestao");
    await page.goto("/#/registros");
    const today = async (forecast: Forecast | null, text: string, name: string) => {
      farm.weather.forecast = forecast ?? noForecast;
      const answer = await hold(farm, page, api);
      await go(page, "#/hoje", "Hoje");
      await expect(page.getByText(gate)).toBeVisible();
      if (name === "hoje") await check(page, "hoje-buscando");
      if (forecast) answer.arrive();
      else answer.lose();
      const glance = page.locator("a.glance");
      await expect(glance.getByText(text).filter({ visible: true })).toBeVisible();
      await check(page, name);
      await go(page, "#/registros", "Meus registros");
    };
    await expect(title(page, "Meus registros")).toBeVisible();
    await today(forecastAt(morning), "6 mm de chuva", "hoje");
    await today(partialAt(morning), "Previsão parcial", "hoje-parcial");
    await today(old, "Previsão desatualizada", "hoje-desatualizada");
    await today(noForecast, "Sem previsão", "hoje-sem-previsao");
    await today(null, "Não foi possível buscar a previsão", "hoje-falhou");
  });
});

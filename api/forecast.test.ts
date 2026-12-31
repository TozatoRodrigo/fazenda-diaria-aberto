import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { Browser, isolatedConfig, openFarm, startApi } from "./client.test.support.js";

type Forecast = components["schemas"]["Forecast"];
type Interval = components["schemas"]["WeatherInterval"];
type Block = { [name in keyof Interval]?: unknown };

const minute = 60_000;
const hour = 60 * minute;
const at = (day: string, time: string) => new Date(`2026-06-${day}T${time}:00-03:00`);
const later = (from: Date, minutes: number) => new Date(from.getTime() + minutes * minute);
const hostile = "http://malicioso.invalid/previsao?pessoa=lia";

// Blocos de 6 horas a partir de 08/06 às 08h. Depois dos quatro do critério, 4 mm: um bloco a mais aparece no total.
const blocks = (size = 13): Interval[] =>
  Array.from({ length: size }, (_, index) => ({
    start: later(at("08", "08:00"), index * 360).toISOString(),
    end: later(at("08", "08:00"), (index + 1) * 360).toISOString(),
    rainMm: [1, 0, 2, 3][index] ?? 4,
    rainChancePct: null,
    temperatureC: 22,
    windMps: 3,
  }));
const changed = (index: number, change: Block): Block[] =>
  blocks().map((block, position) => (position === index ? { ...block, ...change } : block));
const without = (index: number, name: keyof Interval): Block[] =>
  blocks().map((block, position) =>
    position === index
      ? Object.fromEntries(Object.entries(block).filter(([key]) => key !== name))
      : block,
  );

type Answer = {
  issuedAt?: unknown;
  expires?: Date | string;
  status?: number;
  body?: object;
  headers?: Record<string, string>;
};
const dates = (issued: Date, expires: Date | string) => ({
  "Last-Modified": issued.toUTCString(),
  Expires: typeof expires === "string" ? expires : expires.toUTCString(),
});
const answer = (intervals: unknown = blocks(), more: Answer = {}) =>
  new Response(
    JSON.stringify({
      issuedAt: more.issuedAt ?? at("08", "07:30").toISOString(),
      intervals,
      ...more.body,
    }),
    {
      status: more.status ?? 200,
      headers: {
        ...dates(at("08", "07:30"), more.expires ?? at("08", "14:30")),
        ...more.headers,
      },
    },
  );
const unchanged = (expires: Date) =>
  new Response(null, { status: 304, headers: { Expires: expires.toUTCString() } });
const down = () => {
  throw new TypeError("fetch failed");
};

let clock: Date;
let reply: (init: RequestInit) => Response | Promise<Response>;
const source = vi.fn(async (_url: string, init: RequestInit) => reply(init));
const config = { ...isolatedConfig(12), forecast: { now: () => clock, source } };
// Uma chamada que escapasse seria recusada aqui, sem sair para a rede.
const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Rede proibida."));
let farm: Awaited<ReturnType<typeof openFarm>>;

beforeAll(async () => {
  farm = await openFarm(config);
});
afterAll(async () => {
  await farm?.close();
  expect(network).not.toHaveBeenCalled();
});
beforeEach(async () => {
  await farm.reset("forecast_cache");
  source.mockClear();
  clock = at("08", "08:07");
  reply = () => answer();
});

const ask = (person: "lia" | "beto" | "gestao" = "lia") =>
  farm.signedIn(person).browser.send("GET", "/api/forecast");
async function read(person?: "lia" | "beto" | "gestao") {
  const response = await ask(person);
  expect(response.statusCode).toBe(200);
  return response.json<Forecast>();
}
// Outro processo, com o mesmo banco: nada do primeiro fica na memória dele.
async function secondApp(forecast: { now: () => Date; source?: typeof source } = config.forecast) {
  const app = await startApi(farm.db, { ...config, forecast });
  const lia = new Browser(app, config);
  for (const [name, value] of farm.signedIn("lia").browser.cookies) lia.cookies.set(name, value);
  return {
    read: async () => (await lia.send("GET", "/api/forecast")).json<Forecast>(),
    close: () => app.close(),
  };
}
const period = (start: Date, end: Date) => ({
  start: start.toISOString(),
  end: end.toISOString(),
});
const firstDay = period(at("08", "08:00"), at("09", "08:00"));
const saved = { rainNext24hMm: 6, rainWindow: firstDay, intervals: blocks(), coverage: "full" };

test("F15 CA1 e CA5 • 08/06 às 08h07 com 1, 0, 2 e 3 mm: 6 mm, janela, intervalos, horas, fonte e licença", async () => {
  expect(await read()).toEqual({
    area: "Ecoporanga-ES",
    status: "current",
    sample: true,
    source: "Dados simulados, no formato do MET Norway",
    credit: "Na previsão real: “Baseado em dados do MET Norway”",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    issuedAt: at("08", "07:30").toISOString(),
    checkedAt: at("08", "08:07").toISOString(),
    expiresAt: at("08", "14:30").toISOString(),
    ...saved,
  });
});

test("F15 CA1 • a chuva dos intervalos, somada dentro da janela como a tela lê, dá o total", async () => {
  const added = ({ intervals, rainWindow }: Forecast) =>
    intervals
      .filter(({ start, end }) => rainWindow && start >= rainWindow.start && end <= rainWindow.end)
      .reduce((total, { rainMm }) => total + (rainMm ?? Number.NaN), 0);
  const first = await read();
  expect(added(first)).toBe(6);
  // O bloco das 08h já passou, mas o total ainda o contém: ele continua na lista.
  clock = at("08", "14:20");
  const passed = await read();
  expect([passed.rainNext24hMm, added(passed), passed.intervals[0]]).toEqual([6, 6, blocks()[0]]);
  clock = at("08", "14:37");
  reply = () => unchanged(at("08", "20:40"));
  const confirmed = await read();
  expect([confirmed.rainNext24hMm, added(confirmed)]).toEqual([9, 9]);
});

test("F15 CA1 • sem bloco em curso, a janela começa no primeiro que vem depois", async () => {
  reply = () => answer(blocks().slice(1));
  expect(await read()).toMatchObject({
    rainNext24hMm: 9,
    rainWindow: period(at("08", "14:00"), at("09", "14:00")),
    coverage: "full",
  });
});

test("F15 CA1 • o que não veio fica sem valor, e 0% e 70% que vieram continuam iguais", async () => {
  const [first, second, third, fourth, ...others] = blocks();
  reply = () =>
    answer([
      { ...first, rainChancePct: undefined },
      { ...second, temperatureC: undefined },
      { ...third, rainChancePct: 0 },
      { ...fourth, rainChancePct: 70, windMps: null },
      ...others,
    ]);
  const { intervals, rainNext24hMm } = await read();
  expect(intervals.slice(0, 4).map((block) => block.rainChancePct)).toEqual([null, null, 0, 70]);
  expect([intervals[1]?.temperatureC, intervals[3]?.windMps, rainNext24hMm]).toEqual([
    null,
    null,
    6,
  ]);
});

test("F15 CA1 e CA6 • sem fonte trocada, a amostra local parte da hora atual e cobre os 3 dias", async () => {
  const present = new Date();
  present.setUTCMinutes(7);
  const app = await secondApp({ now: () => present });
  try {
    const forecast = await app.read();
    const start = new Date(present);
    start.setUTCMinutes(0, 0, 0);
    expect(forecast).toMatchObject({
      sample: true,
      status: "current",
      coverage: "full",
      rainNext24hMm: 6,
      rainWindow: period(start, later(start, 24 * 60)),
      intervals: [{ temperatureC: 22, windMps: 3, rainChancePct: null }, ...Array(15).fill({})],
    });
    const end = Date.parse(forecast.intervals.at(-1)?.end ?? "");
    expect(end - start.getTime()).toBe(96 * hour);
    expect(source).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});

test("F15 CA2 • bloco repetido ou fora de ordem não muda os 6 mm", async () => {
  const [first, second, third, ...others] = blocks();
  for (const intervals of [[first, second, third, third, ...others], blocks().reverse()]) {
    await farm.reset("forecast_cache");
    reply = () => answer(intervals);
    expect(await read()).toMatchObject(saved);
  }
});

test("F15 CA2 • falta de 1 hora, de bloco ou de volume deixa parcial, sem total e sem janela", async () => {
  const cases: [string, unknown[]][] = [
    ["1 hora", changed(1, { end: at("08", "19:00").toISOString() })],
    ["1 bloco", blocks().filter((_, index) => index !== 1)],
    ["volume nulo", changed(2, { rainMm: null })],
    ["volume ausente", without(2, "rainMm")],
    ["o fim das 24 horas", blocks(3)],
    [
      "divisão no fim das 24 horas",
      changed(3, { end: at("09", "09:00").toISOString() }).slice(0, 4),
    ],
  ];
  for (const [missing, intervals] of cases) {
    await farm.reset("forecast_cache");
    reply = () => answer(intervals);
    const forecast = await read();
    expect(forecast, missing).toMatchObject({
      status: "current",
      coverage: "partial",
      rainNext24hMm: null,
      rainWindow: null,
    });
    expect(forecast.intervals, missing).toHaveLength(intervals.length);
    if (missing.startsWith("volume")) expect(forecast.intervals[2]?.rainMm).toBeNull();
  }
  await farm.reset("forecast_cache");
  reply = () => answer(blocks().filter((_, index) => index !== 10));
  expect(await read()).toMatchObject({ coverage: "full", rainNext24hMm: 6 });
});

test("F15 CA2 e CA9 • resposta inválida não substitui a cópia de 6 mm", async () => {
  const [first] = blocks();
  const cases: [string, () => Response][] = [
    ["ao contrário", () => answer(changed(0, { start: first?.end, end: first?.start }))],
    ["volume negativo", () => answer(changed(1, { rainMm: -1 }))],
    ["volume em texto", () => answer(changed(1, { rainMm: "1" }))],
    ["vento negativo", () => answer(changed(1, { windMps: -1 }))],
    ["chance de 101%", () => answer(changed(1, { rainChancePct: 101 }))],
    ["mesmo horário com outro volume", () => answer([...blocks(), { ...first, rainMm: 5 }])],
    ["sobreposição", () => answer(changed(1, { start: at("08", "13:00").toISOString() }))],
    ["hora sem fuso", () => answer(changed(0, { start: "2026-06-08T11:00:00" }))],
    ["sem blocos", () => answer([])],
    ["só blocos passados", () => answer(blocks(1))],
    ["blocos demais", () => answer(blocks(121))],
    ["emissão no futuro", () => answer(blocks(), { issuedAt: at("08", "20:00").toISOString() })],
    ["validade ilegível", () => answer(blocks(), { expires: "amanhã" })],
    ["validade sem fim", () => answer(blocks(), { expires: at("30", "08:00") })],
    ["página", () => new Response("<h1>manutenção</h1>", { headers: dates(clock, clock) })],
    ["erro 500", () => answer(blocks(), { status: 500 })],
    ["sem conexão", down],
  ];
  for (const [fault, bad] of cases) {
    await farm.reset("forecast_cache");
    clock = at("08", "08:07");
    reply = () => answer();
    const before = await read();
    source.mockClear();
    clock = at("08", "14:37");
    reply = bad;
    // A consulta que falhou não muda a hora da última consulta.
    expect(await read(), fault).toEqual({ ...before, status: "stale" });
    clock = at("08", "14:57");
    await read();
    expect(source, fault).toHaveBeenCalledTimes(1);
  }
});

test("F15 CA3 • só consulta depois do mais tardio entre 6 horas e o vencimento, fora da hora cheia", async () => {
  const cases: [expires: string, quiet: string[], due: string][] = [
    ["13:00", ["08:10", "13:10", "14:06"], "14:07"],
    ["15:30", ["14:07", "14:40", "15:29"], "15:30"],
    ["15:00", ["14:07", "14:59", "15:00"], "15:01"],
  ];
  for (const [expires, quiet, due] of cases) {
    await farm.reset("forecast_cache");
    clock = at("08", "08:07");
    reply = () => answer(blocks(), { expires: at("08", expires) });
    await read();
    source.mockClear();
    for (const time of quiet) {
      clock = at("08", time);
      const both = await Promise.all([read(), read("gestao")]);
      expect(both, time).toMatchObject([saved, saved]);
    }
    expect(source, `vence às ${expires}`).not.toHaveBeenCalled();
    clock = at("08", due);
    await read();
    expect(source, `devida às ${due}`).toHaveBeenCalledTimes(1);
  }
});

test("F15 CA3 • na hora cheia, nem o primeiro uso consulta a fonte", async () => {
  clock = at("08", "08:00");
  expect(await read()).toMatchObject({ status: "unavailable", checkedAt: null });
  expect(source).not.toHaveBeenCalled();
  clock = at("08", "08:01");
  expect(await read()).toMatchObject({ status: "current" });
});

test("F15 CA3 • doze pedidos juntos geram 1 tentativa e leem a mesma cópia", async () => {
  const together = async () =>
    Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        ask((["lia", "beto", "gestao"] as const)[index % 3]),
      ),
    );
  for (const [time, issued] of [
    ["08:07", "07:30"],
    ["14:37", "13:30"],
  ] as const) {
    source.mockClear();
    clock = at("08", time);
    reply = async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return answer(blocks(), {
        issuedAt: at("08", issued).toISOString(),
        expires: later(clock, 360),
      });
    };
    const responses = await together();
    expect(new Set(responses.map(({ statusCode, body }) => `${statusCode} ${body}`)).size).toBe(1);
    expect(responses[0]?.json()).toMatchObject({
      status: "current",
      issuedAt: at("08", issued).toISOString(),
    });
    expect(source).toHaveBeenCalledTimes(1);
  }
});

test("F15 CA3 • outro processo lê a cópia do banco e não repete a tentativa devida", async () => {
  const before = await read();
  const other = await secondApp();
  try {
    expect(await other.read()).toEqual(before);
    expect(source).toHaveBeenCalledTimes(1);
    clock = at("08", "14:37");
    reply = async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return unchanged(at("08", "20:40"));
    };
    await Promise.all([read(), other.read()]);
    expect(source).toHaveBeenCalledTimes(2);
  } finally {
    await other.close();
  }
});

test("F15 CA3 • a resposta 304 avança consulta, janela e total, e conserva a emissão", async () => {
  const before = await read();
  clock = at("08", "14:37");
  reply = () => unchanged(at("08", "20:40"));
  expect(await read()).toEqual({
    ...before,
    checkedAt: clock.toISOString(),
    expiresAt: at("08", "20:40").toISOString(),
    rainNext24hMm: 9,
    rainWindow: period(at("08", "14:00"), at("09", "14:00")),
    intervals: blocks().slice(1),
  });
  const headers = new Headers(source.mock.lastCall?.[1].headers);
  expect(headers.get("if-modified-since")).toBe(at("08", "07:30").toUTCString());
});

test("F15 CA3 • 304 sem cópia guardada conta como falha", async () => {
  reply = () => unchanged(at("08", "14:30"));
  expect(await read()).toMatchObject({ status: "unavailable", checkedAt: null, intervals: [] });
});

test("F15 CA4 • fica desatualizada ao vencer e quando a emissão passa de 12 horas", async () => {
  const cases: [expires: string, fine: string, late: string][] = [
    ["09:00", "08:59", "09:00"],
    ["20:30", "19:30", "19:31"],
  ];
  for (const [expires, fine, late] of cases) {
    await farm.reset("forecast_cache");
    clock = at("08", "08:07");
    reply = () => answer(blocks(), { expires: at("08", expires) });
    const before = await read();
    clock = at("08", fine);
    expect(await read()).toEqual(before);
    clock = at("08", late);
    expect(await read()).toEqual({ ...before, status: "stale" });
  }
});

test("F15 CA4 • o total some quando a janela termina, e sem intervalo útil não há previsão", async () => {
  await read();
  reply = down;
  clock = at("09", "07:59");
  expect(await read()).toMatchObject({ status: "stale", ...saved });
  clock = at("09", "08:00");
  expect(await read()).toMatchObject({
    status: "stale",
    rainNext24hMm: null,
    rainWindow: null,
    intervals: blocks().slice(4),
  });
  clock = at("11", "14:00");
  expect(await read()).toMatchObject({
    status: "unavailable",
    coverage: "none",
    rainNext24hMm: null,
    rainWindow: null,
    intervals: [],
    issuedAt: at("08", "07:30").toISOString(),
    checkedAt: at("08", "08:07").toISOString(),
  });
});

test("F15 CA4 • primeiro uso com a fonte fora: sem previsão e sem número inventado", async () => {
  reply = down;
  expect(await read()).toMatchObject({
    status: "unavailable",
    coverage: "none",
    issuedAt: null,
    checkedAt: null,
    expiresAt: null,
    rainNext24hMm: null,
    rainWindow: null,
    intervals: [],
  });
});

test("F15 CA4 • a espera pela fonte para em 5 segundos, e a anotação não espera por ela", async () => {
  reply = ({ signal }) =>
    new Promise((_, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason));
    });
  const started = Date.now();
  let answered = false;
  const forecast = read().finally(() => {
    answered = true;
  });
  await vi.waitFor(() => expect(source).toHaveBeenCalledTimes(1), 3000);
  const note = await farm.signedIn("lia").browser.addNote("Chuva fina na porteira.");
  expect([note.statusCode, answered]).toEqual([201, false]);
  expect(await forecast).toMatchObject({ status: "unavailable" });
  const waited = Date.now() - started;
  expect(waited).toBeGreaterThan(4500);
  expect(waited).toBeLessThan(6500);
  await read();
  expect(source).toHaveBeenCalledTimes(1);
});

test("F15 CA4 • depois da falha, espera 6 horas ou o que a fonte pedir, se for mais", async () => {
  const failed = at("08", "14:37");
  const cases: [wait: string | null, quiet: number, due: number][] = [
    [null, 359, 360],
    ["60", 359, 360],
    ["36000", 599, 600],
    [later(failed, 600).toUTCString(), 599, 600],
    ["9".repeat(400), 14399, 14400],
  ];
  for (const [wait, quiet, due] of cases) {
    await farm.reset("forecast_cache");
    clock = at("08", "08:07");
    reply = () => answer();
    await read();
    clock = failed;
    reply = () =>
      new Response(null, { status: 429, headers: wait === null ? {} : { "Retry-After": wait } });
    await read();
    source.mockClear();
    clock = later(failed, quiet);
    await read();
    expect(source, `${wait}`).not.toHaveBeenCalled();
    clock = later(failed, due);
    await read();
    expect(source, `${wait}`).toHaveBeenCalledTimes(1);
  }
});

test("F15 CA4 • resposta 203 serve como a 200", async () => {
  reply = () => answer(blocks(), { status: 203 });
  expect(await read()).toMatchObject({ status: "current", ...saved });
});

test("F15 CA6 • sem sessão válida: 401, sem previsão e sem consultar a fonte", async () => {
  const forged = farm.browser();
  for (const name of farm.signedIn("lia").browser.cookies.keys()) {
    forged.cookies.set(name, "inventada");
  }
  const expired = farm.signedIn("beto");
  await farm.db.pool.query(
    "UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1",
    [expired.session.person.id],
  );
  const refused = async () => {
    for (const browser of [farm.browser(), forged, expired.browser]) {
      const response = await browser.send("GET", "/api/forecast");
      expect([response.statusCode, response.json()]).toEqual([401, { code: "UNAUTHENTICATED" }]);
    }
  };
  await refused();
  expect(source).not.toHaveBeenCalled();
  await read();
  await refused();
});

test("F15 CA6 e CA8 • campo e gestão leem o mesmo, e a consulta só leva o ponto do município", async () => {
  const { browser } = farm.signedIn("lia");
  const field = await browser.send(
    "GET",
    `/api/forecast?lat=-20.1&lon=-40.3&url=${encodeURIComponent(hostile)}`,
  );
  const manager = await ask("gestao");
  expect(field.json()).toMatchObject({ status: "current" });
  expect(manager.body).toBe(field.body);
  expect(source).toHaveBeenCalledTimes(1);
  const [url, init] = source.mock.calls[0] ?? [];
  expect(url).toBe(
    "https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=-18.3731&lon=-40.8309",
  );
  expect(init).toEqual({
    redirect: "error",
    signal: expect.any(AbortSignal),
    headers: { "User-Agent": "fazenda-diaria" },
  });
});

test("F15 CA9 • endereço inesperado na resposta não muda destino, crédito nem licença", async () => {
  const more = {
    body: {
      url: hostile,
      next: hostile,
      licenseUrl: hostile,
      credit: hostile,
      source: hostile,
    },
    headers: { Link: `<${hostile}>; rel="next"`, Location: hostile },
  };
  const inverted = changed(0, { start: blocks()[0]?.end, end: blocks()[0]?.start });
  const before = await read();
  const [url] = source.mock.lastCall ?? [];
  clock = at("08", "14:37");
  reply = () => answer(inverted, more);
  expect(await read()).toEqual({ ...before, status: "stale" });
  expect(await read("gestao")).toEqual({ ...before, status: "stale" });
  for (const person of ["lia", "gestao"] as const) {
    const note = await farm.signedIn(person).browser.addNote("Porteira conferida.");
    expect(note.statusCode).toBe(201);
  }
  clock = at("08", "20:38");
  const marked = blocks().map((block) => ({ ...block, url: hostile }));
  reply = () => answer(marked, { ...more, expires: at("09", "02:40") });
  const good = await ask();
  expect(good.json()).toMatchObject({
    checkedAt: clock.toISOString(),
    credit: before.credit,
    source: before.source,
    licenseUrl: before.licenseUrl,
  });
  expect(good.body).not.toContain("malicioso");
  expect(source.mock.calls.map(([address]) => address)).toEqual([url, url, url]);
});

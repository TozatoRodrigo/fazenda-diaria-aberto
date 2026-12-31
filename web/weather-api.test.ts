import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { open, reply, serve } from "./testing.js";
import {
  byDay,
  createForecast,
  type Forecast,
  type Interval,
  isForecast,
  readOutlook,
} from "./weather-api.js";

const local = (time: string) => new Date(`2026-${time}-03:00`).toISOString();
const at = (time: string) => Date.parse(local(time));

const block = (start: string, end: string, rainMm: number | null): Interval => ({
  start: local(start),
  end: local(end),
  rainMm,
  rainChancePct: null,
  temperatureC: 22,
  windMps: 3,
});
const blocks = [
  block("06-08T08:00", "06-08T14:00", 1),
  block("06-08T14:00", "06-08T20:00", 0),
  block("06-08T20:00", "06-09T02:00", 2),
  block("06-09T02:00", "06-09T08:00", 3),
  block("06-09T08:00", "06-09T14:00", 9),
];
const good: Forecast = {
  area: "Ecoporanga-ES",
  status: "current",
  sample: true,
  source: "Fonte inventada",
  credit: "Crédito inventado",
  licenseUrl: null,
  issuedAt: local("06-08T06:30"),
  checkedAt: local("06-08T08:07"),
  expiresAt: local("06-08T14:07"),
  rainNext24hMm: 6,
  rainWindow: { start: local("06-08T08:00"), end: local("06-09T08:00") },
  intervals: blocks,
  coverage: "full",
};
const [first, second, ...others] = blocks as [Interval, Interval, ...Interval[]];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: at("06-08T08:10") });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("F15-CA2 • só passa o que está no contrato, em ordem e sem repetir horário", () => {
  expect(isForecast(good)).toBe(true);
  expect(isForecast({ ...good, intervals: [] })).toBe(true);
  const many = Array.from({ length: 121 }, (_, hours) => ({
    ...first,
    start: new Date(at("06-08T08:00") + hours * 3_600_000).toISOString(),
    end: new Date(at("06-08T09:00") + hours * 3_600_000).toISOString(),
  }));
  expect(isForecast({ ...good, intervals: many.slice(1) })).toBe(true);
  const wrong = {
    "outro lugar": { area: "Outro-ES" },
    "situação desconhecida": { status: "ok" },
    "chuva total negativa": { rainNext24hMm: -1 },
    "total sem período": { rainWindow: null },
    "período sem total": { rainNext24hMm: null },
    "período sem início": { rainWindow: { end: local("06-09T08:00") } },
    "período sem fim": { rainWindow: { start: local("06-08T08:00") } },
    "período invertido": { rainWindow: { start: local("06-09T08:00"), end: local("06-08T08:00") } },
    "período de 23 h": { rainWindow: { start: local("06-08T08:00"), end: local("06-09T07:00") } },
    "consulta sem hora": { checkedAt: "2026-06-08" },
    "sem crédito": { credit: " " },
    "bloco invertido": { intervals: [{ ...first, start: first.end, end: first.start }] },
    "chuva negativa": { intervals: [{ ...first, rainMm: -0.1 }] },
    "chuva em texto": { intervals: [{ ...first, rainMm: "1" }] },
    "chance acima de 100": { intervals: [{ ...first, rainChancePct: 101 }] },
    "bloco repetido": { intervals: [first, first, second, ...others] },
    "blocos fora de ordem": { intervals: [second, first] },
    "blocos demais": { intervals: many },
  };
  for (const [what, change] of Object.entries(wrong))
    expect([what, isForecast({ ...good, ...change })]).toEqual([what, false]);
});

test("F15-CA1 e CA3 • o período vem da cópia, mesmo quando muda a data da consulta", () => {
  const now = at("06-08T14:30");
  const window = { start: local("06-08T08:00"), end: local("06-09T08:00") };
  const outlook = (change: Partial<Forecast>) => readOutlook({ ...good, ...change }, now);
  // O relógio da consulta e os blocos visíveis não decidem a que horas o total começa.
  for (const checkedAt of [good.checkedAt, local("06-08T14:00"), local("06-08T05:00"), null])
    expect(outlook({ checkedAt }).window).toEqual(window);
  expect(
    outlook({ checkedAt: local("06-08T16:00"), intervals: [first, ...others] }).window,
  ).toEqual(window);
  // A confirmação da fonte pode trazer outra janela sem alterar a emissão.
  const confirmed = { start: local("06-08T14:00"), end: local("06-09T14:00") };
  expect(outlook({ rainWindow: confirmed }).window).toEqual(confirmed);
  expect(outlook({ rainNext24hMm: null, rainWindow: null })).toMatchObject({
    rain: null,
    window: null,
  });
  expect(isForecast({ ...good, rainNext24hMm: null, rainWindow: null })).toBe(true);
});

test("F15-CA4 e CA9 • o total não muda quando um bloco passa e some quando a janela termina", () => {
  const old: Forecast = { ...good, status: "stale" };
  const starts = (time: string) =>
    readOutlook(old, at(time)).coming.map(({ start }) => Date.parse(start));
  // Dois blocos já passaram. Eles saem da lista e o total continua o mesmo, com a mesma janela.
  expect(readOutlook(old, at("06-08T21:00"))).toMatchObject({
    rain: 6,
    outdated: true,
    ended: false,
    window: { start: local("06-08T08:00"), end: local("06-09T08:00") },
  });
  expect(starts("06-08T21:00")).toEqual([at("06-08T20:00"), at("06-09T02:00"), at("06-09T08:00")]);
  // A resposta ainda traz os 6 mm, mas as 24 horas acabaram.
  expect(readOutlook(old, at("06-09T07:59"))).toMatchObject({ rain: 6 });
  expect(readOutlook(old, at("06-09T08:00"))).toMatchObject({ rain: null, ended: true });
  expect(starts("06-09T08:00")).toEqual([at("06-09T08:00")]);
  expect(starts("06-09T14:00")).toEqual([]);
});

test("F15-CA2 e CA4 • parcial não tem total, a validade vencida desatualiza e bloco vazio não conta", () => {
  const now = at("06-08T08:10");
  expect(readOutlook(good, now)).toMatchObject({ rain: 6, outdated: false, partial: false });
  expect(readOutlook(good, now, true)).toMatchObject({ rain: 6, outdated: true, partial: false });
  expect(readOutlook({ ...good, coverage: "partial" }, now)).toMatchObject({
    rain: null,
    partial: true,
  });
  expect(readOutlook(good, at("06-08T14:07"))).toMatchObject({ rain: 6, outdated: true });
  // Emitida às 6h30 e ainda na validade: depois de 12 horas ela está desatualizada, sem perguntar.
  const long = { ...good, expiresAt: local("06-09T08:07") };
  expect(readOutlook(long, at("06-08T18:30"))).toMatchObject({ rain: 6, outdated: false });
  expect(readOutlook(long, at("06-08T18:31"))).toMatchObject({ rain: 6, outdated: true });
  expect(readOutlook({ ...long, issuedAt: null }, at("06-08T18:31")).outdated).toBe(false);
  // Sem total conhecido, não há “último total” para citar depois das 24 horas.
  expect(readOutlook({ ...good, coverage: "partial" }, at("06-09T09:00"))).toMatchObject({
    rain: null,
    ended: false,
  });
  const empty = { ...first, rainMm: null, temperatureC: null, windMps: null };
  expect(readOutlook({ ...good, intervals: [empty] }, now).coming).toEqual([]);
  expect(readOutlook({ ...good, status: "unavailable" }, now).coming).toEqual([]);
});

test("F15-CA1 • os blocos se juntam pelo dia da fazenda, de hoje aos 3 dias seguintes", () => {
  const far = ["10", "11", "12"].map((day) => block(`06-${day}T23:00`, `06-${day}T23:30`, 0));
  const days = (time: string) =>
    byDay(readOutlook({ ...good, intervals: [...blocks, ...far] }, at(time)).coming, at(time)).map(
      ([day, intervals]) => [day, intervals.length],
    );
  expect(days("06-08T08:10")).toEqual([
    ["2026-06-08", 3],
    ["2026-06-09", 2],
    ["2026-06-10", 1],
    ["2026-06-11", 1],
  ]);
  // Depois da meia-noite, o bloco que começou ontem e ainda não acabou é de hoje.
  expect(days("06-09T01:00")[0]).toEqual(["2026-06-09", 3]);
});

test("F15-CA2 e CA9 • falha e resposta inválida guardam a última previsão boa", async () => {
  const inverted = [{ ...first, start: first.end, end: first.start }];
  serve(
    reply(200, good),
    reply(200, { ...good, intervals: inverted, rainNext24hMm: 99 }),
    reply(503, { code: "UNAVAILABLE" }),
    reply(200, { ...good, rainNext24hMm: 7 }),
    reply(403, { code: "FORBIDDEN" }),
  );
  const forecast = createForecast(open().farm);
  await forecast.load();
  const valid = forecast.read();
  expect(valid).toEqual({
    state: "ready",
    forecast: good,
    readAt: at("06-08T08:10"),
    busy: false,
    failed: null,
  });
  await forecast.load();
  expect(forecast.read()).toEqual({ ...valid, failed: "NO_ANSWER" });
  await forecast.load();
  expect(forecast.read()).toEqual({ ...valid, failed: "UNAVAILABLE" });
  await forecast.load();
  expect(forecast.read()).toMatchObject({ forecast: { rainNext24hMm: 7 }, failed: null });
  // Quem perdeu a permissão deixa de ver.
  await forecast.load();
  expect(forecast.read()).toEqual({ state: "failed", problem: "FORBIDDEN" });
});

test("F15-CA6 • uma sessão vencida também descarta a previsão anterior", async () => {
  serve(reply(200, good), reply(401, { code: "UNAUTHENTICATED" }));
  const forecast = createForecast(open().farm);
  await forecast.load();
  expect(forecast.read()).toMatchObject({ forecast: good });
  await forecast.load();
  expect(forecast.read()).toEqual({ state: "failed", problem: "UNAUTHENTICATED" });
});

test("F15-CA4 e CA7 • um pedido por vez, e ao voltar só com a validade vencida", async () => {
  const calls = serve(reply(200, good), reply(200, good), reply(503, { code: "UNAVAILABLE" }));
  const forecast = createForecast(open().farm);
  await Promise.all([forecast.load(), forecast.load()]);
  expect(calls).toHaveLength(1);
  vi.setSystemTime(at("06-08T14:06"));
  await forecast.refresh();
  expect(calls).toHaveLength(1);
  vi.setSystemTime(at("06-08T14:07"));
  await Promise.all([forecast.refresh(), forecast.refresh()]);
  expect(calls).toHaveLength(2);
  await forecast.refresh();
  expect(forecast.read()).toMatchObject({ forecast: good, failed: "UNAVAILABLE" });
  expect(calls.map(({ path }) => path)).toEqual(Array(3).fill("/api/forecast"));
});

import type { components } from "../contrato/generated.js";
import { type Farm, isInstant, isRecord, isText, isWhole, type Problem, problemOf } from "./api.js";
import { createStore } from "./store.js";
import { dayKey } from "./time.js";

type Schemas = components["schemas"];
export type Forecast = Schemas["Forecast"];
export type Interval = Schemas["WeatherInterval"];

const hour = 60 * 60_000;

/** Endereço fixo. O que vem na resposta nunca vira destino de um toque. */
export const license = "https://creativecommons.org/licenses/by/4.0/";

const isNumber = (value: unknown, least = Number.NEGATIVE_INFINITY) =>
  typeof value === "number" && Number.isFinite(value) && value >= least;

const isInterval = (value: unknown): value is Interval =>
  isRecord(value) &&
  isInstant(value.start) &&
  isInstant(value.end) &&
  Date.parse(value.start) < Date.parse(value.end) &&
  (value.rainMm === null || isNumber(value.rainMm, 0)) &&
  (value.rainChancePct === null ||
    (isWhole(value.rainChancePct, 0) && value.rainChancePct <= 100)) &&
  (value.temperatureC === null || isNumber(value.temperatureC)) &&
  (value.windMps === null || isNumber(value.windMps, 0));

/** Em ordem e sem horário repetido, para ninguém ler a mesma chuva duas vezes. */
const inOrder = (intervals: Interval[]) =>
  intervals.every(({ start }, index) => {
    const before = intervals[index - 1];
    return !before || Date.parse(before.end) <= Date.parse(start);
  });

/** Só há um total se ele trouxer as 24 horas a que se refere. */
const hasRainPeriod = (total: unknown, period: unknown) =>
  total === null
    ? period === null
    : isNumber(total, 0) &&
      isRecord(period) &&
      isInstant(period.start) &&
      isInstant(period.end) &&
      Date.parse(period.end) - Date.parse(period.start) === 24 * hour;

export const isForecast = (value: unknown): value is Forecast =>
  isRecord(value) &&
  value.area === "Ecoporanga-ES" &&
  (value.status === "current" || value.status === "stale" || value.status === "unavailable") &&
  typeof value.sample === "boolean" &&
  isText(value.source) &&
  isText(value.credit) &&
  (value.licenseUrl === null || isText(value.licenseUrl)) &&
  [value.issuedAt, value.checkedAt, value.expiresAt].every(
    (instant) => instant === null || isInstant(instant),
  ) &&
  hasRainPeriod(value.rainNext24hMm, value.rainWindow) &&
  (value.coverage === "full" || value.coverage === "partial" || value.coverage === "none") &&
  Array.isArray(value.intervals) &&
  value.intervals.length <= 120 &&
  value.intervals.every(isInterval) &&
  inOrder(value.intervals);

const isUseful = ({ rainMm, rainChancePct, temperatureC, windMps }: Interval) =>
  [rainMm, rainChancePct, temperatureC, windMps].some((value) => value !== null);

/** O que esta cópia ainda diz na hora `now`. O total é o do servidor: nada é somado aqui. */
export function readOutlook(forecast: Forecast, now: number, failed = false) {
  const { status, coverage, issuedAt, expiresAt, intervals, rainNext24hMm } = forecast;
  const ahead = intervals.filter(({ end }) => Date.parse(end) > now);
  const coming = status !== "unavailable" && ahead.some(isUseful) ? ahead : [];
  const window = forecast.rainWindow;
  const total = coverage === "full" ? rainNext24hMm : null;
  const ended = total !== null && window !== null && Date.parse(window.end) <= now;
  // As duas regras do servidor. Com a tela parada, ninguém pergunta a ele, e a cópia envelhece aqui.
  const expired = expiresAt !== null && Date.parse(expiresAt) <= now;
  const old = issuedAt !== null && Date.parse(issuedAt) + 12 * hour < now;
  return {
    /** Só o que ainda não terminou. Vazio quer dizer sem previsão. */
    coming,
    outdated: failed || status === "stale" || expired || old,
    partial: coverage !== "full",
    window,
    /** Havia um total, e as 24 horas dele acabaram. */
    ended,
    rain: window && !ended ? total : null,
  };
}
export type Outlook = ReturnType<typeof readOutlook>;

/** Os intervalos de hoje e dos 3 dias seguintes. O que está em curso conta como de hoje. */
export function byDay(intervals: Interval[], now: number): [day: string, intervals: Interval[]][] {
  const last = dayKey(now + 72 * hour);
  const days = new Map<string, Interval[]>();
  for (const interval of intervals) {
    const day = dayKey(Math.max(Date.parse(interval.start), now));
    if (day <= last) days.set(day, [...(days.get(day) ?? []), interval]);
  }
  return [...days];
}

export type ForecastView =
  | { state: "loading" }
  | { state: "failed"; problem: Problem }
  | {
      state: "ready";
      forecast: Forecast;
      readAt: number;
      busy: boolean;
      failed: Problem | null;
    };

/** Previsão da tela. Falha ou resposta inválida não apaga a última boa, salvo perda de acesso. */
export function createForecast(farm: Pick<Farm, "get">) {
  const view = createStore<ForecastView>({ state: "loading" });
  let asking = false;

  async function load() {
    if (asking) return;
    asking = true;
    const before = view.read();
    const kept = before.state === "ready" ? before : null;
    view.put(kept ? { ...kept, busy: true, failed: null } : { state: "loading" });
    const answer = await farm.get("/api/forecast", isForecast).catch(problemOf);
    asking = false;
    if (typeof answer !== "string")
      view.put({
        state: "ready",
        forecast: answer,
        readAt: Date.now(),
        busy: false,
        failed: null,
      });
    else if (kept && answer !== "FORBIDDEN" && answer !== "UNAUTHENTICATED")
      view.put({ ...kept, busy: false, failed: answer });
    else view.put({ state: "failed", problem: answer });
  }

  return {
    read: view.read,
    subscribe: view.subscribe,
    load,
    /** A pessoa voltou para a tela. Só pede de novo se a validade já passou. */
    async refresh() {
      const current = view.read();
      const expiresAt = current.state === "ready" && current.forecast.expiresAt;
      if (expiresAt && Date.parse(expiresAt) <= Date.now()) await load();
    },
  };
}

import type { components } from "../../contrato/generated.js";
import type { Ask, Reply } from "./farm.js";

type Schemas = components["schemas"];
export type Forecast = Schemas["Forecast"];
type Interval = Schemas["WeatherInterval"];

const hour = 60 * 60_000;
const at = (time: number) => new Date(time).toISOString();

/** Chuva, temperatura e vento de cada bloco de 6 horas, em 3 dias. Os números são inventados. */
const blocks = [
  [1, 22, 3],
  [0, 27, 4],
  [2, 21, 2],
  [3, 18, 1.5],
  [0.4, 24, 3],
  [0, 28.5, 4.5],
  [0, 22, 2],
  [0, 17, 1],
  [0, 25, 3],
  [12.5, 23, 6],
  [6, 19, 3.5],
  [0.2, 18, 2],
] as const;

/** Endereço que o crédito pede. */
export const license = "https://creativecommons.org/licenses/by/4.0/";

/**
 * Previsão que chegou em `time`. O primeiro bloco já está em curso, e às 08h07 de 08/06 os quatro
 * primeiros dão os 6 mm do critério. A fonte não informa a chance de chuva.
 */
export function forecastAt(time: string | number | Date): Forecast {
  const checkedAt = new Date(time).getTime();
  const start = Math.floor(checkedAt / hour) * hour;
  return {
    area: "Ecoporanga-ES",
    status: "current",
    sample: true,
    source: "Dados simulados, no formato do MET Norway",
    credit: "Na previsão real: “Baseado em dados do MET Norway”",
    licenseUrl: license,
    issuedAt: at(checkedAt - 1.5 * hour),
    checkedAt: at(checkedAt),
    expiresAt: at(checkedAt + 6 * hour),
    rainNext24hMm: 6,
    rainWindow: { start: at(start), end: at(start + 24 * hour) },
    intervals: blocks.map(
      ([rainMm, temperatureC, windMps], index): Interval => ({
        start: at(start + 6 * index * hour),
        end: at(start + 6 * (index + 1) * hour),
        rainMm,
        rainChancePct: null,
        temperatureC,
        windMps,
      }),
    ),
    coverage: "full",
  };
}

/** Falta 1 hora do segundo bloco e a chuva do terceiro. Alguns blocos trazem a chance de chuva. */
export function partialAt(time: string | number | Date): Forecast {
  const whole = forecastAt(time);
  const gaps: Partial<Interval>[] = [
    { rainChancePct: 40 },
    { rainChancePct: 0, start: at(Date.parse(whole.intervals[1]?.start ?? "") + hour) },
    { rainMm: null },
    { temperatureC: null, windMps: null, rainChancePct: 100 },
  ];
  return {
    ...whole,
    rainNext24hMm: null,
    rainWindow: null,
    coverage: "partial",
    intervals: whole.intervals.map((interval, index) => ({ ...interval, ...gaps[index] })),
  };
}

/** A fonte ainda não respondeu nenhuma vez. */
export const noForecast: Forecast = {
  ...forecastAt(0),
  status: "unavailable",
  licenseUrl: null,
  issuedAt: null,
  checkedAt: null,
  expiresAt: null,
  rainNext24hMm: null,
  rainWindow: null,
  intervals: [],
  coverage: "none",
};

/** Tempo no servidor de mentira. A mesma resposta para a equipe e para a gestão. */
export function createWeather() {
  return {
    /** Previsão que o servidor tem agora. Um teste com relógio fixo troca pela da hora dele. */
    forecast: forecastAt(Date.now()),
    answer({ path }: Ask): Reply | null {
      return path === "GET /api/forecast" ? { status: 200, body: this.forecast } : null;
    },
  };
}

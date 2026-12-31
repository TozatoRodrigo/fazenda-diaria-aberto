import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { components } from "../contrato/generated.js";
import { instant, utcInstant } from "./validation.js";

type Forecast = components["schemas"]["Forecast"];
type Interval = components["schemas"]["WeatherInterval"];
type Source = (url: string, init: RequestInit) => Promise<Response>;

// Relógio e fonte trocáveis no teste. Sem opções, vale a fonte simulada local.
export type ForecastOptions = { now?: () => Date; source?: Source };

type Copy = { intervals: Interval[]; issued_at: Date; expires_at: Date; modified_at: Date | null };
type Row = { attempted_at: Date; next_attempt_at: Date } & (
  | (Copy & { checked_at: Date })
  | { checked_at: null }
);

const hour = 60 * 60_000;
const day = 24 * hour;
const area = "Ecoporanga-ES";
// Ponto público do município, nunca o da fazenda.
const url = "https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=-18.3731&lon=-40.8309";
// A fonte prevê até 10 dias. Prazo maior que isso não é aceito, para uma resposta ruim não parar as consultas.
const horizon = 10 * day;

const after = (from: Date, time: number) => new Date(from.getTime() + time);
const later = (one: Date, other: Date) => (one > other ? one : other);

// Dados inventados, em blocos de 6 horas a partir da hora atual.
const simulated =
  (now: () => Date): Source =>
  async () => {
    const present = now();
    const start = new Date(present);
    start.setUTCMinutes(0, 0, 0);
    const intervals = Array.from({ length: 16 }, (_, index) => ({
      start: after(start, index * 6 * hour),
      end: after(start, (index + 1) * 6 * hour),
      rainMm: [1, 0, 2, 3][index % 4],
      temperatureC: [22, 27, 21, 18][index % 4],
      windMps: [3, 4, 2, 1.5][index % 4],
    }));
    return Response.json(
      { issuedAt: after(present, -hour), intervals },
      { headers: { Expires: after(present, 6 * hour).toUTCString() } },
    );
  };

const invalid = () => new Error("Resposta inválida da fonte.");

function readInstant(value: unknown) {
  if (typeof value !== "string" || !new RegExp(instant.pattern).test(value)) throw invalid();
  return utcInstant(value);
}

// Valor ausente é desconhecido, nunca zero. Nenhuma das medidas chega a 1000.
function readNumber(value: unknown, least: number, most = 1000) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !(value >= least && value <= most)) throw invalid();
  return value;
}

function readInterval(value: Record<string, unknown>): Interval {
  const interval = {
    start: readInstant(value.start),
    end: readInstant(value.end),
    rainMm: readNumber(value.rainMm, 0),
    rainChancePct: readNumber(value.rainChancePct, 0, 100),
    temperatureC: readNumber(value.temperatureC, -1000),
    windMps: readNumber(value.windMps, 0),
  };
  if (interval.start >= interval.end || !Number.isInteger(interval.rainChancePct ?? 0)) {
    throw invalid();
  }
  return interval;
}

// Bloco repetido igual conta uma vez. Outra sobreposição não diz qual chuva vale, então recusa tudo.
function readIntervals(values: Record<string, unknown>[]) {
  const unique = new Map(
    values.map(readInterval).map((interval) => [JSON.stringify(interval), interval]),
  );
  const intervals = [...unique.values()].sort((a, b) => (a.start < b.start ? -1 : 1));
  const overlaps = intervals.some(({ end }, index) => end > (intervals[index + 1]?.start ?? end));
  if (overlaps || intervals.length > 120) throw invalid();
  return intervals;
}

function readDate(header: string | null, latest: Date) {
  const date = new Date(header ?? "");
  return date <= latest ? date : null;
}

const isUseful = ({ end, rainMm, rainChancePct, temperatureC, windMps }: Interval, now: Date) =>
  new Date(end) > now &&
  [rainMm, rainChancePct, temperatureC, windMps].some((value) => value !== null);

async function readCopy(response: Response, row: Row, now: Date): Promise<Copy> {
  const latest = after(now, horizon);
  const expires_at = readDate(response.headers.get("expires"), latest);
  if (!expires_at) throw invalid();
  if (response.status === 304 && row.checked_at) return { ...row, expires_at };
  if (response.status !== 200 && response.status !== 203) throw invalid();
  const body = (await response.json()) as {
    issuedAt: unknown;
    intervals: Record<string, unknown>[];
  };
  const issued_at = new Date(readInstant(body.issuedAt));
  const intervals = readIntervals(body.intervals);
  if (issued_at > now || !intervals.some((interval) => isUseful(interval, now))) throw invalid();
  const modified_at = readDate(response.headers.get("last-modified"), latest);
  return { intervals, issued_at, expires_at, modified_at };
}

// Segundos ou data, como o HTTP permite.
function retryAt(header: string | null | undefined, now: Date) {
  const latest = after(now, horizon);
  if (!header) return now;
  if (!/^\d+$/.test(header)) return readDate(header, latest) ?? now;
  return after(now, Math.min(Number(header) * 1000, horizon));
}

// O total das 24 horas a partir do bloco em curso em "from", só com cobertura contínua e todos os volumes.
function rainFrom(intervals: Interval[], from: Date) {
  const ahead = intervals.filter(({ end }) => new Date(end) > from);
  const start = ahead[0]?.start;
  if (!start) return null;
  const limit = after(new Date(start), day).toISOString();
  let reached = start;
  let total = 0;
  for (const interval of ahead) {
    if (reached >= limit) break;
    if (interval.start !== reached || interval.rainMm === null) return null;
    total += interval.rainMm;
    reached = interval.end;
  }
  // Bloco que passa do limite não se divide: não se sabe em que hora dele choveu.
  return reached === limit
    ? { window: { start, end: limit }, total: Number(total.toFixed(3)) }
    : null;
}

function toForecast(row: Row | undefined, now: Date): Forecast {
  const copy = row?.checked_at ? row : null;
  const origin = {
    area,
    sample: true,
    source: "Dados simulados, no formato do MET Norway",
    credit: "Na previsão real: “Baseado em dados do MET Norway”",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    issuedAt: copy?.issued_at.toISOString() ?? null,
    checkedAt: copy?.checked_at.toISOString() ?? null,
    expiresAt: copy?.expires_at.toISOString() ?? null,
  } as const;
  if (!copy?.intervals.some((interval) => isUseful(interval, now))) {
    return {
      ...origin,
      status: "unavailable",
      coverage: "none",
      rainNext24hMm: null,
      rainWindow: null,
      intervals: [],
    };
  }
  const rain = rainFrom(copy.intervals, copy.checked_at);
  const current = rain && now < new Date(rain.window.end) ? rain : null;
  const since = current ? copy.checked_at : now;
  const stale =
    copy.attempted_at > copy.checked_at ||
    now >= copy.expires_at ||
    now > after(copy.issued_at, 12 * hour);
  return {
    ...origin,
    status: stale ? "stale" : "current",
    coverage: rain ? "full" : "partial",
    rainNext24hMm: current?.total ?? null,
    rainWindow: current?.window ?? null,
    intervals: copy.intervals.filter(({ end }) => new Date(end) > since),
  };
}

export function registerForecast(
  everyone: FastifyInstance,
  pool: Pool,
  { now = () => new Date(), source = simulated(now) }: ForecastOptions = {},
) {
  const read = async () =>
    (await pool.query<Row>("SELECT * FROM forecast_cache WHERE area = $1", [area])).rows[0];

  // Marca a tentativa antes de sair. Quem chega depois, mesmo em outro processo, não consegue outra.
  async function claim(at: Date) {
    const { rows } = await pool.query<Row>(
      `INSERT INTO forecast_cache AS cache (area, attempted_at, next_attempt_at) VALUES ($1, $2, $3)
       ON CONFLICT (area) DO UPDATE
       SET attempted_at = excluded.attempted_at, next_attempt_at = excluded.next_attempt_at
       WHERE cache.next_attempt_at <= excluded.attempted_at
       RETURNING *`,
      [area, at, after(at, 6 * hour)],
    );
    return rows[0];
  }

  // Nenhuma conexão do banco fica presa durante a espera pela fonte.
  async function consult(row: Row) {
    let response: Response | undefined;
    let copy: Copy | undefined;
    const since = row.checked_at && row.modified_at;
    try {
      response = await source(url, {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        headers: {
          "User-Agent": "fazenda-diaria",
          ...(since && { "If-Modified-Since": since.toUTCString() }),
        },
      });
      copy = await readCopy(response, row, now());
    } catch {
      // Falha da fonte: a cópia anterior fica, e a tentativa marcada já a deixa desatualizada.
    }
    if (!copy) {
      const next = later(row.next_attempt_at, retryAt(response?.headers.get("retry-after"), now()));
      await pool.query("UPDATE forecast_cache SET next_attempt_at = $2 WHERE area = $1", [
        area,
        next,
      ]);
      return;
    }
    await pool.query(
      `UPDATE forecast_cache SET next_attempt_at = $2, intervals = $3, issued_at = $4,
         checked_at = $5, expires_at = $6, modified_at = $7 WHERE area = $1`,
      [
        area,
        later(row.next_attempt_at, copy.expires_at),
        JSON.stringify(copy.intervals),
        copy.issued_at,
        now(),
        copy.expires_at,
        copy.modified_at,
      ],
    );
  }

  async function refresh() {
    const row = await read();
    const at = now();
    // Fora da hora cheia, quando todos consultam a fonte ao mesmo tempo.
    if (at.getUTCMinutes() === 0 || (row && at < row.next_attempt_at)) return row;
    const claimed = await claim(at);
    if (claimed) await consult(claimed);
    return read();
  }

  // Pedidos simultâneos esperam a mesma leitura e a mesma tentativa.
  let pending: Promise<Row | undefined> | undefined;
  everyone.get("/forecast", async () => {
    pending ??= refresh().finally(() => {
      pending = undefined;
    });
    return toForecast(await pending, now());
  });
}

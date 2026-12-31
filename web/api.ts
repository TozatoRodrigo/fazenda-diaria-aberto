import type { components } from "../contrato/generated.js";
import { type Place, sessionLock } from "./cipher.js";
import { type Moment, now } from "./clock.js";
import { isLanguage, type Language } from "./language.js";
import { timeZone } from "./time.js";

type Schemas = components["schemas"];
export type Credentials = Schemas["Access"];
/** `queueKey` nunca passa daqui como texto: vira `lock`, que não se exporta. */
export type Session = Omit<Schemas["Session"], "queueKey"> & { lock: CryptoKey | null };
export type Note = Schemas["Note"];
export type NoteInput = Schemas["NoteInput"];
export type EntryInput = Schemas["EntryInput"];
export type NotePage = Schemas["NotePage"];
export type Receipt = Schemas["Receipt"];

/**
 * Motivo da recusa. REFUSED: o servidor não aceita este conteúdo. NO_ANSWER: nada chegou, ou
 * chegou algo fora do contrato.
 */
export type Problem =
  | Extract<
      Schemas["ApiError"]["code"],
      | "INVALID_INPUT"
      | "UNAUTHENTICATED"
      | "FORBIDDEN"
      | "NOT_FOUND"
      | "KEY_CONFLICT"
      | "RATE_LIMITED"
      | "UNAVAILABLE"
    >
  | "REFUSED"
  | "NO_ANSWER";

const problems: Partial<Record<number, Problem>> = {
  400: "INVALID_INPUT",
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "KEY_CONFLICT",
  413: "REFUSED",
  415: "REFUSED",
  422: "REFUSED",
  429: "RATE_LIMITED",
  503: "UNAVAILABLE",
};

/** Regra da fazenda que o servidor aplicou. As telas de lote, preço e venda explicam cada uma. */
const rules = [
  "VERSION_CONFLICT",
  "NAME_TAKEN",
  "INVALID_DESTINATION",
  "FUTURE_DAY",
  "BEFORE_OPENING",
  "DUPLICATE_SUSPECTED",
  "INSUFFICIENT_STOCK",
  "INVALID_STATE",
  "INCOMPATIBLE_UNIT",
  "INCOMPLETE_DATA",
  "EXPIRED_OFFER",
] as const satisfies Schemas["ApiError"]["code"][];
/** A gestão retirou a anotação deste envio. É a única recusa que autoriza apagar o que está aqui. */
const withdrawn = "RECORD_WITHDRAWN" satisfies Schemas["ApiError"]["code"];
export type Rule = (typeof rules)[number] | typeof withdrawn;

export type Suspicions = Pick<Schemas["ApiError"], "suspectedEntries" | "suspectedDeliveries">;

class Refusal extends Error {
  readonly problem: Problem;
  readonly rule: Rule | undefined;
  readonly suspicions: Suspicions | undefined;
  constructor(problem: Problem, rule?: Rule, suspicions?: Suspicions) {
    super(problem);
    this.problem = problem;
    this.rule = rule;
    this.suspicions = suspicions;
  }
}

export const problemOf = (error: unknown): Problem =>
  error instanceof Refusal ? error.problem : "NO_ANSWER";

/** Como `problemOf`, com a regra da fazenda quando o servidor disse qual foi. */
export const refusalOf = (error: unknown): Problem | Rule =>
  (error instanceof Refusal && error.rule) || problemOf(error);

export const suspicionsOf = (error: unknown) =>
  error instanceof Refusal ? error.suspicions : undefined;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
export const isText = (value: unknown): value is string =>
  typeof value === "string" && /\S/.test(value);
export const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export const isInstant = (value: unknown): value is string =>
  typeof value === "string" &&
  /T.*(?:Z|[+-]\d\d:\d\d)$/i.test(value) &&
  !Number.isNaN(Date.parse(value));
/** Dia do calendário da fazenda, sem hora: “2026-06-08”. */
export const isDay = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d\d-\d\d$/.test(value) &&
  new Date(`${value}T00:00:00Z`).toJSON()?.slice(0, 10) === value;
export const isWhole = (value: unknown, least: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= least;
export const isPerson = (value: unknown): value is Session["person"] =>
  isRecord(value) && isId(value.id) && isText(value.alias);

export const isSession = (value: unknown): value is Schemas["Session"] =>
  isRecord(value) &&
  isPerson(value.person) &&
  (value.role === "field" || value.role === "manager") &&
  isId(value.deviceId) &&
  isInstant(value.expiresAt) &&
  isText(value.csrf) &&
  typeof value.queueKey === "string" &&
  /^[\w-]{43}$/.test(value.queueKey) &&
  value.timeZone === timeZone;

export const isNote = (value: unknown): value is Note =>
  isRecord(value) &&
  isId(value.id) &&
  isWhole(value.version, 1) &&
  isPerson(value.author) &&
  isInstant(value.occurredAt) &&
  isInstant(value.receivedAt) &&
  isText(value.text);

export const isPage = (value: unknown): value is NotePage =>
  isRecord(value) &&
  Array.isArray(value.items) &&
  value.items.every(isNote) &&
  (value.nextCursor === null || isText(value.nextCursor)) &&
  isWhole(value.total, value.items.length);

export const isReceipt = (value: unknown): value is Receipt =>
  isRecord(value) && isId(value.id) && isWhole(value.version, 1) && isInstant(value.receivedAt);

const activities: readonly unknown[] = ["coffee", "beef", "milk"] satisfies Place["activity"][];
const stockUnits: readonly unknown[] = [
  "kgHarvest",
  "bag60kg",
  "head",
  "litre",
] satisfies Place["unit"][];
const isPlace = (value: unknown): value is Place =>
  isRecord(value) &&
  isId(value.id) &&
  isText(value.label) &&
  activities.includes(value.activity) &&
  stockUnits.includes(value.unit);
export const isOptions = (value: unknown): value is Schemas["Options"] =>
  isRecord(value) &&
  Array.isArray(value.destinations) &&
  value.destinations.every(isPlace) &&
  (value.nextCursor === null || isText(value.nextCursor));

const isSignedOut = (value: unknown): value is { signedOut: true } =>
  isRecord(value) && value.signedOut === true;

/** Resposta aceita e os dois horários que contam o prazo do acesso. */
export type Answer<T> = { value: T; sentAt: Moment; servedAt: number };

async function ask<T>(
  path: string,
  init: RequestInit,
  accepts: (value: unknown) => value is T,
  manager = false,
): Promise<Answer<T>> {
  const sentAt = now();
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Refusal("NO_ANSWER");
  }
  if (!response.ok) throw await refused(response, path, manager);
  const value: unknown = await response.json().catch(() => null);
  const servedAt = Date.parse(response.headers.get("Date") ?? "");
  const known = response.status === 200 || response.status === 201;
  if (!known || !accepts(value) || Number.isNaN(servedAt)) throw new Refusal("NO_ANSWER");
  return { value, sentAt, servedAt };
}

const suggestions = (value: unknown): value is unknown[] =>
  Array.isArray(value) &&
  value.length >= 1 &&
  value.length <= 10 &&
  new Set(value.map((item) => isRecord(item) && item.id)).size === value.length;

export const isSuspectedDeliveries = (value: unknown): value is Schemas["SuspectedDelivery"][] =>
  suggestions(value) &&
  value.every(
    (item) =>
      isRecord(item) &&
      Object.keys(item).length === 3 &&
      isId(item.id) &&
      isId(item.saleId) &&
      isInstant(item.receivedAt),
  );

const isSuspectedEntries = (value: unknown): value is Schemas["SuspectedEntry"][] =>
  suggestions(value) &&
  value.every(
    (item) =>
      isRecord(item) &&
      Object.keys(item).length === 2 &&
      isId(item.id) &&
      (item.state === "pending" || item.state === "reviewed"),
  );

async function refused(response: Response, path: string, manager: boolean) {
  const problem = problems[response.status] ?? "NO_ANSWER";
  if (![409, 410, 422].includes(response.status)) return new Refusal(problem);
  const body: unknown = await response.json().catch(() => null);
  if (!isRecord(body)) return new Refusal(problem);
  if (response.status === 410) {
    // Só no envio da anotação, e só com o corpo exato do contrato.
    const exact = body.code === withdrawn && Object.keys(body).length === 1;
    return new Refusal(problem, exact && path === "/api/notes" ? withdrawn : undefined);
  }
  const rule = rules.find((rule) => {
    const conflict = rule === "VERSION_CONFLICT" || rule === "NAME_TAKEN";
    return rule === body.code && response.status === (conflict ? 409 : 422);
  });
  if (rule !== "DUPLICATE_SUSPECTED") return new Refusal(problem, rule);
  // Somente a gestão, na rota correspondente. Uma lista incompleta não pode orientar uma baixa.
  const { suspectedDeliveries, suspectedEntries } = body;
  if (
    manager &&
    /^\/api\/sales\/[^/]+\/deliveries$/.test(path) &&
    isSuspectedEntries(suspectedEntries) &&
    !("suspectedDeliveries" in body)
  )
    return new Refusal(problem, rule, { suspectedEntries });
  if (
    manager &&
    /^\/api\/entries\/[^/]+\/reviews$/.test(path) &&
    isSuspectedDeliveries(suspectedDeliveries) &&
    !("suspectedEntries" in body)
  )
    return new Refusal(problem, rule, { suspectedDeliveries });
  if ("suspectedEntries" in body || "suspectedDeliveries" in body) return new Refusal(problem);
  return new Refusal(problem, rule);
}

const json = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  headers: { ...headers, "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

async function askSession(init: RequestInit): Promise<Answer<Session>> {
  const { value, ...times } = await ask("/api/session", init, isSession);
  const { queueKey, ...session } = value;
  // A resposta sem idioma, ou com um que a tela não tem, entra como conta sem escolha.
  const language = isLanguage(session.language) ? session.language : null;
  return { ...times, value: { ...session, language, lock: await sessionLock(queueKey) } };
}

export const signIn = (credentials: Credentials) => askSession(json(credentials));

export const currentSession = () => askSession({});

/** Encerra a sessão no servidor. A que já terminou lá também conta como saída. */
export async function signOut({ csrf }: Session) {
  const init = { method: "POST", headers: { "X-CSRF-Token": csrf } };
  const refusal = await ask("/api/session/logout", init, isSignedOut).then(() => null, problemOf);
  if (refusal && refusal !== "UNAUTHENTICATED") throw new Refusal(refusal);
}

export type Farm = ReturnType<typeof connect>;
export type NoteFilter = Pick<Schemas["NoteSearch"], "word" | "day">;

/**
 * Pedidos de uma sessão aberta. Quando `scope` termina, por saída, prazo ou troca de conta,
 * a resposta que ainda estava a caminho é descartada. Só a da saída e a do idioma continuam valendo.
 */
export function connect(
  session: Session,
  scope: AbortSignal,
  onAccepted: (sentAt: Moment) => void,
  onRefused: (problem: Problem) => void,
) {
  const csrf = { "X-CSRF-Token": session.csrf };

  async function call<T>(
    path: string,
    init: RequestInit,
    accepts: (value: unknown) => value is T,
    accepted = onAccepted,
    outlives = false,
  ): Promise<T> {
    // O acesso que já terminou não faz pedido novo.
    scope.throwIfAborted();
    try {
      const { value, sentAt } = await ask(path, init, accepts, session.role === "manager");
      if (!outlives) scope.throwIfAborted();
      accepted(sentAt);
      return value;
    } catch (error) {
      scope.throwIfAborted();
      onRefused(problemOf(error));
      throw error;
    }
  }

  /** Pedido que o aplicativo faz sozinho. Não conta como uso da tela. */
  const alone = () => {};

  return {
    session,
    save: (key: string, note: NoteInput) =>
      call("/api/notes", json(note, { ...csrf, "Idempotency-Key": key }), isReceipt, alone),
    /** Só os campos do contrato saem do aparelho. O nome do destino fica. */
    record: (key: string, { occurredAt, day, operation }: EntryInput) =>
      call(
        "/api/entries",
        json({ occurredAt, day, operation }, { ...csrf, "Idempotency-Key": key }),
        isReceipt,
        alone,
      ),
    /**
     * A lista inteira de destinos. Uma página que falta derruba todas: com meia lista, a pessoa
     * escolheria o tanque errado. Só estes quatro campos podem ir ao aparelho, por decisão do SI.
     * Uma continuação que se repete não teria fim, e também derruba a lista.
     */
    async places(): Promise<Place[]> {
      const places: Place[] = [];
      const asked = new Set<string>();
      let cursor: string | null = null;
      do {
        const page: Schemas["Options"] = await call(
          "/api/options/search",
          json({ limit: 50, ...(cursor && { cursor }) }, csrf),
          isOptions,
          alone,
        );
        for (const { id, label, activity, unit } of page.destinations)
          places.push({ id, label, activity, unit });
        cursor = page.nextCursor;
        if (cursor && asked.has(cursor)) throw new Error("A lista de destinos não termina.");
        if (cursor) asked.add(cursor);
      } while (cursor);
      return places;
    },
    search: (limit: number, cursor?: string, filter: NoteFilter = {}) =>
      call(
        "/api/notes/search",
        json({ limit, ...(cursor && { cursor }), ...filter }, csrf),
        isPage,
      ),
    /**
     * Guarda na conta o idioma escolhido. O reenvio é do aplicativo e não conta como uso. A resposta
     * vale mesmo depois da saída: sem ela, este aparelho mandaria de novo uma escolha já guardada.
     */
    speak: (language: Language) =>
      call(
        "/api/session/language",
        json({ language }, csrf),
        (value): value is { language: Language } => isRecord(value) && value.language === language,
        alone,
        true,
      ),
    read: (id: string) =>
      call(`/api/notes/${id}`, {}, (value): value is Note => isNote(value) && value.id === id),
    /** Leitura e gravação das telas da fazenda. Cada tela confere a resposta dela. */
    get: <T>(path: string, accepts: (value: unknown) => value is T) => call(path, {}, accepts),
    /** Quem grava manda também a chave, para a repetição não valer duas vezes. */
    post: <T>(path: string, body: object, accepts: (value: unknown) => value is T, key?: string) =>
      call(path, json(body, key ? { ...csrf, "Idempotency-Key": key } : csrf), accepts),
    leave: () => signOut(session),
  };
}

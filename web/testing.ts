import { vi } from "vitest";
import { connect, type Note, type Session } from "./api.js";
import { id } from "./testing-id.js";

// Peças dos testes, com dados inventados. Fora do que vai para o navegador.
export { id };

export const session: Session = {
  person: { id: id(1), alias: "Lia" },
  role: "field",
  deviceId: id(9),
  expiresAt: "2026-06-08T19:50:00.000Z",
  csrf: "csrf-ficticio-com-mais-de-32-caracteres",
  lock: null,
  timeZone: "America/Sao_Paulo",
  language: null,
};

/** A mesma sessão como o servidor responde. */
const { lock: _lock, ...answered } = session;
export const served = { ...answered, queueKey: "chave-da-fila-ficticia-com-43-caracteres-ok" };

export const note = (order: number, text = `Nota ${order}`): Note => ({
  id: id(100 + order),
  version: 1,
  author: session.person,
  text,
  occurredAt: "2026-06-08T19:35:00.000Z",
  receivedAt: "2026-06-08T19:42:00.000Z",
});

export const reply = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { Date: "Mon, 08 Jun 2026 19:35:00 GMT" } });

type Call = { path: string; init: RequestInit };

/** Troca o servidor por respostas em fila. Devolve os pedidos que a tela fez. */
export function serve(...answers: (Response | Promise<Response>)[]) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    calls.push({ path, init });
    const answer = answers.shift();
    if (!answer) throw new TypeError("sem conexão");
    return answer;
  });
  return calls;
}

/** Sessão aberta de Lia e o que ela contou à tela. */
export function open(scope = new AbortController()) {
  const told: string[] = [];
  const farm = connect(
    session,
    scope.signal,
    () => told.push("aceito"),
    (problem) => told.push(problem),
  );
  return { farm, told, scope };
}

/** O que a pessoa lê: cada frase guardada como função, dita no idioma de agora. */
export type Said<T> = T extends () => infer Told
  ? Told
  : T extends object
    ? { [K in keyof T]: Said<T[K]> }
    : T;
export function said<T>(value: T): Said<T>;
export function said(value: unknown): unknown {
  if (typeof value === "function") return value();
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => said(item));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, said(item)]));
}

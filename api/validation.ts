import type { components } from "../contrato/generated.js";
import { ApiError, invalidInput } from "./errors.js";

export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Mesmos limites do contrato. O validador da base conta pontos de código e recusa campo extra.
export const text = (maxLength: number) => ({
  type: "string",
  minLength: 1,
  maxLength,
  pattern: "\\S",
});
export const instant = {
  type: "string",
  format: "date-time",
  // O formato sozinho aceita espaço no lugar do T e fuso sem minutos.
  pattern: "^\\d{4}-\\d\\d-\\d\\d[Tt]\\d\\d:\\d\\d:\\d\\d(\\.\\d+)?([Zz]|[+-]\\d\\d:\\d\\d)$",
};
// O formato recusa dia que não existe, e o PostgreSQL não tem o ano zero.
export const day = { type: "string", format: "date", pattern: "^(?!0000)" };
export const version = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
export const activity = { type: "string", enum: ["coffee", "beef", "milk"] };
// Destino de dinheiro: uma atividade ou Geral.
export const center = { type: "string", enum: ["coffee", "beef", "milk", "general"] };
// Teto de R$ 100 milhões por gasto, parcela e parte.
export const cents = { type: "integer", minimum: 1, maximum: 10_000_000_000 };
export const paging = {
  cursor: { type: "string", minLength: 1, maxLength: 512 },
  limit: { type: "integer", minimum: 1, maximum: 50 },
};
export const reason = {
  type: "string",
  enum: [
    "wrong_unit",
    "wrong_quantity",
    "wrong_date",
    "wrong_destination",
    "wrong_value",
    "wrong_text",
    "missing_data",
    "duplicate",
    "mismatch",
    "privacy",
    "other",
  ],
};
export const nullable = (schema: object) => ({ anyOf: [schema, { type: "null" }] });

export const accessBody = {
  type: "object",
  additionalProperties: false,
  required: ["identifier", "password"],
  properties: {
    identifier: text(64),
    password: { type: "string", minLength: 1, maxLength: 256 },
    secondFactor: { type: "string", minLength: 1, maxLength: 128 },
  },
};

export const languageBody = {
  type: "object",
  additionalProperties: false,
  required: ["language"],
  properties: { language: { type: "string", enum: ["pt-BR", "en", "es"] } },
};

export const noteBody = {
  type: "object",
  additionalProperties: false,
  required: ["text", "occurredAt"],
  properties: {
    text: text(8000),
    occurredAt: instant,
  },
};

export const searchBody = {
  type: "object",
  additionalProperties: false,
  properties: { word: text(100), day, ...paging },
};
export type SearchBody = Pick<components["schemas"]["NoteSearch"], "cursor" | "limit">;

// O PostgreSQL não guarda o caractere nulo, e metade solta de um par Unicode seria trocada em silêncio.
export function rejectInvalidText(value: unknown) {
  if (typeof value === "string") {
    if (value.includes("\0") || /\p{Surrogate}/u.test(value)) throw invalidInput();
  } else if (typeof value === "object" && value !== null) {
    for (const part of Object.values(value)) rejectInvalidText(part);
  }
}

// Devolve o instante em UTC com milissegundos, dentro dos anos que a saída ISO de 4 dígitos representa.
export function utcInstant(value: string) {
  const date = new Date(value.toUpperCase());
  const iso = Number.isNaN(date.getTime()) ? "" : date.toISOString();
  if (!/^(?!0000)\d{4}-/.test(iso)) throw invalidInput();
  return iso;
}

export function idempotencyKey(header: string | string[] | undefined) {
  if (typeof header !== "string" || !uuid.test(header)) throw new ApiError(400, "INVALID_KEY");
  return header;
}

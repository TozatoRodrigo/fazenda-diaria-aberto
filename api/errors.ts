import type { components } from "../contrato/generated.js";

type Body = components["schemas"]["ApiError"];
type Code = Body["code"];

export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: Code,
    // Só em rota da gestão: os registros que levantaram a suspeita.
    readonly details: Omit<Body, "code"> = {},
  ) {
    super(code);
  }
}

export const invalidInput = () => new ApiError(400, "INVALID_INPUT");
export const unauthenticated = () => new ApiError(401, "UNAUTHENTICATED");
export const forbidden = () => new ApiError(403, "FORBIDDEN");
export const notFound = () => new ApiError(404, "NOT_FOUND");
export const keyConflict = () => new ApiError(409, "KEY_CONFLICT");
export const versionConflict = () => new ApiError(409, "VERSION_CONFLICT");
export const rateLimited = () => new ApiError(429, "RATE_LIMITED");
export const unavailable = () => new ApiError(503, "UNAVAILABLE");

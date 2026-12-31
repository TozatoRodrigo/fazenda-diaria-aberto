import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { unavailable } from "./errors.js";

export type Sign = (purpose: string, ...parts: string[]) => Buffer;

// Fica fora do banco e sobrevive ao reinício. Trocar o valor invalida cursores, CSRF, recibos por
// chave e a abertura da fila pela sessão.
export function openSigner(directory: string): Sign {
  const file = join(directory, ".env.api");
  if (!existsSync(file)) {
    writeFileSync(file, `API_SECRET=${randomBytes(32).toString("hex")}\n`, {
      flag: "wx",
      mode: 0o600,
    });
  }
  const { API_SECRET: secret } = parseEnv(readFileSync(file, "utf8"));
  if (!secret) throw new Error("Segredo local da API ausente.");
  return (...parts) => createHmac("sha256", secret).update(JSON.stringify(parts)).digest();
}

export function matches(value: string, expected: Buffer) {
  const received = Buffer.from(value, "base64url");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

const saltBytes = 16;

function derive(password: string, salt: Buffer) {
  const cost = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
  return new Promise<Buffer>((done, fail) => {
    scrypt(password, salt, 32, cost, (error, hash) => (error ? fail(error) : done(hash)));
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(saltBytes);
  return Buffer.concat([salt, await derive(password, salt)]);
}

// O cálculo ocupa as vagas internas do Node, as mesmas que leem os arquivos da página e autenticam
// conexão nova com o banco. O teto vale para o processo inteiro e deixa vaga para quem já entrou.
const simultaneous = 2;
const queued = 16;
let admitted = 0;
let running = 0;
const waiting: (() => void)[] = [];

// Quem passa do teto é recusado na hora, antes de contar tentativa.
export async function admitVerification<T>(work: () => Promise<T>) {
  if (admitted >= simultaneous + queued) throw unavailable();
  admitted++;
  try {
    return await work();
  } finally {
    admitted--;
  }
}

async function takeTurn<T>(work: () => Promise<T>) {
  if (running < simultaneous) running++;
  else await new Promise<void>((proceed) => waiting.push(proceed));
  try {
    return await work();
  } finally {
    // A vez passa direto ao próximo da fila. Só sobra vaga quando ninguém espera.
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

// Sem conta, faz o mesmo cálculo contra um valor impossível para não revelar pelo tempo que ela não existe.
export async function verifyPassword(
  password: string,
  stored: Buffer = Buffer.alloc(saltBytes + 32),
) {
  const hash = await takeTurn(() => derive(password, stored.subarray(0, saltBytes)));
  return timingSafeEqual(hash, stored.subarray(saltBytes));
}

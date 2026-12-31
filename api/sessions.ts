import { createHash, randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Secret, TOTP } from "otpauth";
import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { transaction } from "./database.js";
import { forbidden, rateLimited, unauthenticated } from "./errors.js";
import { admitVerification, matches, type Sign, verifyPassword } from "./secrets.js";
import { uuid } from "./validation.js";

type Session = components["schemas"]["Session"];

// Parâmetros de ensaio do SI. Calibrar antes do uso real.
const inactivity = "interval '15 minutes'";
const attemptWindow = "interval '15 minutes'";
const accountFailures = 5;
const originFailures = 50;

const cookie = { path: "/", httpOnly: true, secure: true, sameSite: "strict" } as const;
const deviceSeconds = 400 * 24 * 60 * 60;

export type Access = { tokenHash: Buffer; session: Session };

// Uma só definição de sessão que vale, usada na chegada do pedido, de novo na gravação e depois de esperar.
const active = (token = "$1", device = "$2") =>
  `s.token_hash = ${token} AND s.device_id = ${device} AND s.revoked_at IS NULL AND s.expires_at > now()
  AND d.id = s.device_id AND d.revoked_at IS NULL
  AND u.id = s.user_id AND (u.role <> 'manager' OR s.second_factor)`;
// A função de quem ainda tem acesso, ou nenhuma linha. Quem lê depois de esperar põe isto na mesma consulta.
export const currentRole = (token?: string, device?: string) =>
  `SELECT u.role FROM sessions s, devices d, users u WHERE ${active(token, device)}`;
export const credentials = ({ tokenHash, session }: Access) => [tokenHash, session.deviceId];

const digest = (token: string) => createHash("sha256").update(token).digest();

function presentedDevice(request: FastifyRequest) {
  const value = request.cookies.farm_device;
  return value && uuid.test(value) ? value : null;
}

function sessionBody(
  sign: Sign,
  row: {
    id: string;
    alias: string;
    role: Session["role"];
    language: Session["language"];
    device_id: string;
    expires_at: Date;
  },
  csrf: Buffer,
): Session {
  return {
    person: { id: row.id, alias: row.alias },
    role: row.role,
    deviceId: row.device_id,
    expiresAt: row.expires_at.toISOString(),
    csrf: csrf.toString("base64url"),
    queueKey: sign("queue", row.id, row.device_id).toString("base64url"),
    timeZone: "America/Sao_Paulo",
    language: row.language,
  };
}

// Devolve o início da janela em que contou, como texto, porque o Date perderia os microssegundos.
async function countAttempt(client: PoolClient, key: Buffer, allowed: number) {
  const { rows } = await client.query<{ failures: number; window: string }>(
    `INSERT INTO login_attempts AS a (key, failures) VALUES ($1, 1)
     ON CONFLICT (key) DO UPDATE SET
       failures = CASE WHEN a.started_at <= now() - ${attemptWindow} THEN 1
         ELSE a.failures + 1 END,
       started_at = CASE WHEN a.started_at <= now() - ${attemptWindow} THEN now()
         ELSE a.started_at END
     RETURNING failures, started_at::text AS window`,
    [key],
  );
  if (!rows[0] || rows[0].failures > allowed) throw rateLimited();
  return rows[0].window;
}

// Quem já está barrado nem chega à fila, para não tirar a vaga de quem tenta entrar de verdade.
async function refuseBarred(pool: Pool, origin: Buffer, account: Buffer) {
  const { rowCount } = await pool.query(
    `SELECT 1 FROM login_attempts WHERE started_at > now() - ${attemptWindow}
       AND ((key = $1 AND failures >= $2) OR (key = $3 AND failures >= $4))`,
    [origin, originFailures, account, accountFailures],
  );
  if (rowCount) throw rateLimited();
}

// Conta a tentativa antes de conferir a senha, para que pedidos simultâneos não passem do limite.
// A recusa desfaz as duas contagens: origem barrada não gasta a conta, nem conta barrada a origem.
// A pessoa é lida junto: se o banco falhar aqui, a senha não será conferida, e a contagem também volta.
async function reserveAttempt(pool: Pool, origin: Buffer, account: Buffer, identifier: string) {
  await pool.query(
    `DELETE FROM login_attempts WHERE key IN (
       SELECT key FROM login_attempts WHERE started_at <= now() - ${attemptWindow}
       FOR UPDATE SKIP LOCKED)`,
  );
  return transaction(pool, async (client) => {
    const window = await countAttempt(client, origin, originFailures);
    await countAttempt(client, account, accountFailures);
    const { rows } = await client.query<{
      id: string;
      alias: string;
      role: Session["role"];
      language: Session["language"];
      password_hash: Buffer;
      totp_secret: string | null;
    }>(
      `SELECT id, alias, role, language, password_hash, totp_secret FROM users
       WHERE identifier = $1`,
      [identifier],
    );
    return { person: rows[0], window };
  });
}

// Entrada certa não é falha: zera a conta e devolve à origem só a tentativa que reservou. Se a janela
// virou, a reserva já saiu com a antiga, e as falhas da nova são de outras tentativas.
// A origem vem primeiro, como na reserva, para duas entradas não se travarem.
async function forgiveAttempt(client: PoolClient, origin: Buffer, window: string, account: Buffer) {
  const reserved = "key = $1 AND started_at = $2::timestamptz";
  const values = [origin, window];
  await client.query(`DELETE FROM login_attempts WHERE ${reserved} AND failures <= 1`, values);
  await client.query(`UPDATE login_attempts SET failures = failures - 1 WHERE ${reserved}`, values);
  await client.query("DELETE FROM login_attempts WHERE key = $1", [account]);
}

function totpCounter(secret: string, token: string | undefined) {
  if (!token) return null;
  const timestamp = Date.now();
  const totp = new TOTP({ secret: Secret.fromBase32(secret) });
  const delta = totp.validate({ token, timestamp, window: 1 });
  return delta === null ? null : totp.counter({ timestamp }) + delta;
}

export async function signIn(
  pool: Pool,
  sign: Sign,
  request: FastifyRequest<{ Body: components["schemas"]["Access"] }>,
  reply: FastifyReply,
) {
  const { password, secondFactor } = request.body;
  const identifier = request.body.identifier.trim().toLowerCase();
  const account = sign("login", identifier);
  // O IP é o da conexão. Cabeçalho que diz outro endereço é escolha de quem envia.
  const origin = sign("origin", request.socket.remoteAddress ?? "");
  await refuseBarred(pool, origin, account);
  const { user, window } = await admitVerification(async () => {
    const { person, window } = await reserveAttempt(pool, origin, account, identifier);
    const correct = await verifyPassword(password, person?.password_hash);
    return { user: correct ? person : undefined, window };
  });
  if (!user) throw unauthenticated();
  const counter = user.totp_secret === null ? null : totpCounter(user.totp_secret, secondFactor);
  if (user.totp_secret !== null && counter === null) throw unauthenticated();

  const token = randomBytes(32).toString("base64url");
  const previous = request.cookies.farm_session;
  const opened = await transaction(pool, async (client) => {
    // A pessoa antes da sessão, como em toda gravação: na ordem contrária, uma troca de idioma e uma
    // entrada no mesmo navegador esperariam uma pela outra.
    await client.query("SELECT FROM users WHERE id = $1 FOR NO KEY UPDATE", [user.id]);
    if (previous) await revoke(client, digest(previous));
    if (counter !== null) {
      // O mesmo código não abre uma segunda sessão, nem em pedidos simultâneos.
      const { rowCount } = await client.query(
        "UPDATE users SET totp_counter = $2 WHERE id = $1 AND (totp_counter IS NULL OR totp_counter < $2)",
        [user.id, counter],
      );
      if (!rowCount) throw unauthenticated();
    }
    await forgiveAttempt(client, origin, window, account);
    const { rows: opened } = await client.query<{ device_id: string; expires_at: Date }>(
      `WITH known AS (SELECT id FROM devices WHERE id = $4 AND revoked_at IS NULL),
         created AS (INSERT INTO devices SELECT WHERE NOT EXISTS (SELECT FROM known) RETURNING id)
       INSERT INTO sessions (token_hash, user_id, device_id, second_factor, expires_at)
       SELECT $1, $2, id, $3, now() + ${inactivity} FROM (TABLE known UNION ALL TABLE created) device
       RETURNING device_id, expires_at`,
      [digest(token), user.id, counter !== null, presentedDevice(request)],
    );
    return opened[0];
  });
  if (!opened) throw new Error("Sessão não criada.");
  reply.setCookie("farm_session", token, cookie);
  reply.setCookie("farm_device", opened.device_id, { ...cookie, maxAge: deviceSeconds });
  return sessionBody(sign, { ...user, ...opened }, sign("csrf", token));
}

// Valida pessoa, aparelho e perfil, e renova o prazo só quando o pedido é aceito.
export async function authenticate(
  pool: Pool,
  sign: Sign,
  request: FastifyRequest,
): Promise<Access> {
  const token = request.cookies.farm_session;
  const device = presentedDevice(request);
  if (!token || !device) throw unauthenticated();
  const csrf = sign("csrf", token);
  const received = request.headers["x-csrf-token"];
  const accepted =
    request.method === "GET" ||
    request.method === "HEAD" ||
    (typeof received === "string" && matches(received, csrf));
  const tokenHash = digest(token);
  const { rows } = await pool.query(
    `UPDATE sessions s
     SET expires_at = CASE WHEN $3::boolean THEN now() + ${inactivity} ELSE s.expires_at END
     FROM users u, devices d WHERE ${active()}
     RETURNING u.id, u.alias, u.role, u.language, s.device_id, s.expires_at`,
    [tokenHash, device, accepted],
  );
  if (!rows[0]) throw unauthenticated();
  if (!accepted) throw forbidden();
  return { tokenHash, session: sessionBody(sign, rows[0], csrf) };
}

export const accessOf = (request: FastifyRequest) => request.getDecorator<Access>("access");

// Porta das rotas da gestão, antes de ler o corpo.
export async function requireManager(request: FastifyRequest) {
  if (accessOf(request).session.role !== "manager") throw forbidden();
}

// Repete a conferência dentro da gravação e segura saída, revogação ou troca de função até ela terminar.
// O banco prende na ordem escrita aqui: a pessoa primeiro, como na entrada e na troca de idioma.
export async function holdSession(client: PoolClient, access: Access) {
  const { rows } = await client.query<{ role: Session["role"] }>(
    `${currentRole()} FOR SHARE OF u, s, d`,
    credentials(access),
  );
  assertUnchanged(access, rows[0]?.role);
}

export function assertUnchanged(access: Access, role: Session["role"] | null | undefined) {
  if (!role) throw unauthenticated();
  if (role !== access.session.role) throw forbidden();
}

// Guarda o idioma na conta de quem pediu. A pessoa fica presa antes da conferência, que a prende de leve:
// na ordem contrária, duas trocas ao mesmo tempo esperariam uma pela outra e uma cairia.
export async function chooseLanguage(
  pool: Pool,
  access: Access,
  { language }: { language: components["schemas"]["Language"] },
) {
  const person = access.session.person.id;
  await transaction(pool, async (client) => {
    await client.query("SELECT FROM users WHERE id = $1 FOR NO KEY UPDATE", [person]);
    await holdSession(client, access);
    await client.query("UPDATE users SET language = $2 WHERE id = $1", [person, language]);
  });
  return { language };
}

async function revoke(client: Pool | PoolClient, tokenHash: Buffer) {
  await client.query(
    "UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL",
    [tokenHash],
  );
}

export async function signOut(pool: Pool, access: Access, reply: FastifyReply) {
  await revoke(pool, access.tokenHash);
  reply.clearCookie("farm_session", cookie);
  return { signedOut: true as const };
}

import type { Pool, PoolClient } from "pg";
import type { components } from "../contrato/generated.js";
import { transaction } from "./database.js";
import { keyConflict } from "./errors.js";
import { type Access, holdSession } from "./sessions.js";

type Receipt = components["schemas"]["Receipt"];
type ReceiptRow = { record_id: string; version: number; received_at: Date; fingerprint: Buffer };
type Command = { key: string; fingerprint: Buffer; recordId: string; version: number };

// Mesmo conteúdo com os campos em outra ordem é a mesma intenção.
export const canonical = (body: unknown) =>
  JSON.stringify(body, (_name, value: unknown) =>
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value,
  );

// Recibo e efeito na mesma transação. O recibo entra primeiro: a repetição simultânea espera aqui e
// relê o que ficou. Se o efeito falhar, nenhum dos dois fica.
export async function runCommand(
  pool: Pool,
  access: Access,
  { key, fingerprint, recordId, version }: Command,
  effect: (client: PoolClient) => Promise<unknown>,
  // Só na repetição da mesma intenção: recusa se o recibo guardado não pode mais sair.
  assertRepeatable?: (client: PoolClient, recordId: string) => Promise<unknown>,
): Promise<{ created: boolean; receipt: Receipt }> {
  const actor = access.session.person.id;
  return transaction(pool, async (client) => {
    await holdSession(client, access);
    const inserted = await client.query<ReceiptRow>(
      `INSERT INTO commands (actor_id, idempotency_key, fingerprint, record_id, version)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING
       RETURNING record_id, version, received_at, fingerprint`,
      [actor, key, fingerprint, recordId, version],
    );
    const created = inserted.rows[0] !== undefined;
    if (created) await effect(client);
    const command =
      inserted.rows[0] ??
      (
        await client.query<ReceiptRow>(
          "SELECT record_id, version, received_at, fingerprint FROM commands WHERE actor_id = $1 AND idempotency_key = $2",
          [actor, key],
        )
      ).rows[0];
    if (!command) throw new Error("Recibo ausente.");
    if (!command.fingerprint.equals(fingerprint)) throw keyConflict();
    if (!created) await assertRepeatable?.(client, command.record_id);
    return {
      created,
      receipt: {
        id: command.record_id,
        version: command.version,
        receivedAt: command.received_at.toISOString(),
      },
    };
  });
}

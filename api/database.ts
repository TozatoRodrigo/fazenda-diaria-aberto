import type { Pool, PoolClient } from "pg";

export async function transaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  let broken: Error | undefined;
  // Fora da fila ociosa o pg não trata a queda da conexão, e o evento sem ouvinte encerra o processo.
  const onError = (error: Error) => {
    broken = error;
  };
  client.on("error", onError);
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(onError);
    throw error;
  } finally {
    client.release(broken);
    client.off("error", onError);
  }
}

// Classe 08 é conexão. 57014 e 57P0x são limite de tempo e banco parando. 53300 é excesso de conexões.
const states = /^(08...|57014|57P0[123]|53300|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE)$/;
const messages =
  /^(timeout |Query read timeout|Connection terminated|Client (was closed|has encountered a connection error) and is not queryable)/;

export function isUnavailable(error: unknown) {
  if (!(error instanceof Error)) return false;
  const code = "code" in error ? String(error.code) : "";
  return states.test(code) || messages.test(error.message);
}

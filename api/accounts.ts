import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Secret } from "otpauth";
import type { PoolClient } from "pg";
import { hashPassword } from "./secrets.js";

type Account = {
  identifier: string;
  alias: string;
  role: "field" | "manager";
  password: string;
  totpSecret?: string;
};

function openAccounts(directory: string) {
  const file = join(directory, "contas.json");
  if (!existsSync(file)) {
    const password = () => randomBytes(12).toString("base64url");
    const accounts: Account[] = [
      { identifier: "lia", alias: "Lia", role: "field", password: password() },
      { identifier: "beto", alias: "Beto", role: "field", password: password() },
      {
        identifier: "gestao",
        alias: "Gestão",
        role: "manager",
        password: password(),
        totpSecret: new Secret({ size: 20 }).base32,
      },
    ];
    writeFileSync(file, `${JSON.stringify({ accounts }, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  }
  return (JSON.parse(readFileSync(file, "utf8")) as { accounts: Account[] }).accounts;
}

export async function seedAccounts(client: PoolClient, directory: string) {
  const { rowCount } = await client.query("SELECT 1 FROM users LIMIT 1");
  if (rowCount) return;
  const accounts = openAccounts(directory);
  const hashes = await Promise.all(accounts.map(({ password }) => hashPassword(password)));
  for (const [index, { identifier, alias, role, totpSecret }] of accounts.entries()) {
    await client.query(
      "INSERT INTO users (identifier, alias, role, password_hash, totp_secret) VALUES ($1, $2, $3, $4, $5)",
      [identifier, alias, role, hashes[index], totpSecret ?? null],
    );
  }
}

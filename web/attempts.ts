import { type OpenVault, openVault, pretend, type StoredVault, vaultFormat } from "./cipher.js";
import { disk, isFull } from "./disk.js";

/**
 * WRONG: frase ou nome não abrem nada aqui. WAIT: erros demais, sem novo cálculo. NO_SPACE: não deu
 * para contar a tentativa, e sem contar não há cálculo.
 */
export type Denial = "WRONG" | "WAIT" | "NO_SPACE";

const limit = 5;
const pause = 60_000;
/** Depois deste tempo sem erro, a contagem recomeça. */
const quiet = 15 * 60_000;

/**
 * Tenta a frase em todos os cofres escolhidos, uma tentativa por vez no aparelho inteiro. A contagem
 * é uma só, qualquer que seja o nome: a frase certa de uma pessoa não apaga os erros de outra.
 */
export const tryPhrase = (...attempt: Parameters<typeof countedTry>) =>
  navigator.locks
    .request("fazenda-diaria:frase", () => countedTry(...attempt))
    .catch((error: unknown) => {
      if (isFull(error)) return "NO_SPACE" as const;
      throw error;
    });

/** O erro vai ao disco antes do cálculo: fechar a aba no meio não devolve a tentativa. */
async function countedTry(
  phrase: string,
  accepts: (vault: StoredVault) => boolean,
  opens: (vault: OpenVault) => boolean = () => true,
): Promise<OpenVault[] | Denial> {
  const { errors: past, last } = (await disk.attempts()) ?? { errors: 0, last: 0 };
  const since = Date.now() - last;
  if (past >= limit && since < pause) {
    // Alguém atrasou o relógio. A espera recomeça, sem durar mais do que um minuto.
    if (since < 0) await disk.putAttempts({ errors: past, last: Date.now() });
    return "WAIT";
  }
  const errors = since < quiet ? past : 0;
  await disk.putAttempts({ errors: errors + 1, last: Date.now() });
  const chosen = (await disk.vaults())
    .filter((vault) => vault.format === vaultFormat)
    .filter(accepts);
  if (!chosen.length) await pretend(phrase);
  const opened = await Promise.all(chosen.map((vault) => openVault(vault, { phrase })));
  const vaults = opened.filter((vault) => vault !== null).filter(opens);
  if (vaults.length) {
    // A frase certa devolve só a própria tentativa. Se não der para gravar, ela continua contada.
    await disk.putAttempts({ errors, last }).catch(() => {});
    return vaults;
  }
  return errors + 1 >= limit ? "WAIT" : "WRONG";
}

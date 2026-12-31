// Cifras da fila do aparelho, como no ADR 003. Só WebCrypto.
// A chave de dados fica exportável apenas dentro de `createVault` e `rewrap`.
import type { components } from "../contrato/generated.js";

type Schemas = components["schemas"];

/** Voltas do PBKDF2. Pode subir. Nunca baixar. */
const rounds = 600_000;
/** Formato do cofre. O dos itens é contado à parte, em `shapes`. */
export const vaultFormat = 1;

type Bytes = Uint8Array<ArrayBuffer>;
type Sealed = { iv: Bytes; sealed: ArrayBuffer };

/** Embrulhos da mesma chave de dados e o apelido cifrado. É só isto que vai ao disco. */
export type StoredVault = {
  format: number;
  person: string;
  device: string;
  salt: Bytes;
  rounds: number;
  byPhrase: ArrayBuffer;
  bySession: ArrayBuffer;
  iv: Bytes;
  profile: ArrayBuffer;
  /** Última lista inteira de destinos. Ela falta ou estraga sem afetar o resto do cofre. */
  places?: Sealed;
};

export type Status = "waiting" | "unconfirmed" | "refused";

/** Anotação ou lançamento guardado. O conteúdo e a hora do fato estão em `sealed`. */
export type StoredItem = {
  key: string;
  format: number;
  person: string;
  device: string;
  status: Status;
  iv: Bytes;
  sealed: ArrayBuffer;
};

export type Profile = { alias: string; role: "field" | "manager"; since: number };
export type NoteText = { text: string; occurredAt: string };
/** Lançamento como vai ao servidor, e o nome do destino como a pessoa viu, que nunca sai daqui. */
export type Work = Schemas["EntryInput"] & { place: string | null };
export const isWork = (content: NoteText | Work): content is Work => "operation" in content;
/** Destino de um lançamento: tanque, talhão ou lote de gado. */
export type Place = Schemas["Options"]["destinations"][number];

/** Os dois tipos de item. O rótulo autenticado sai daqui, nunca do disco. */
export type Kind = "note" | "work";
const shapes = {
  note: { format: 1, label: "anotação" },
  work: { format: 2, label: "lançamento" },
} as const;

/** Nulo para o formato que só um aplicativo mais novo conhece. */
export function kindOf({ format }: Pick<StoredItem, "format">): Kind | null {
  if (format === shapes.note.format) return "note";
  return format === shapes.work.format ? "work" : null;
}

/** O tamanho entregaria o tipo do lançamento. Completado até aqui, todos ficam iguais. */
const block = 1024;

export const canCipher = () => typeof crypto !== "undefined" && crypto.subtle !== undefined;

const random = (size: number): Bytes => crypto.getRandomValues(new Uint8Array(size));
const bytesOf = (text: string): Bytes => new TextEncoder().encode(text);

/** Tira acentos, espaços e maiúsculas. Serve para comparar, nunca para abrir o cofre. */
export const plain = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\p{M}\s]/gu, "")
    .toLowerCase();

/** O teclado do celular deixa um espaço no fim. Ele não faz parte da frase. */
const phraseOf = (typed: string) => typed.normalize("NFC").trim();

async function stretch(
  secret: string,
  salt: Bytes,
  iterations: number,
  target: AesDerivedKeyParams | HmacImportParams,
  uses: KeyUsage[],
) {
  const base = await crypto.subtle.importKey("raw", bytesOf(secret), "PBKDF2", false, [
    "deriveKey",
  ]);
  const way = { name: "PBKDF2", hash: "SHA-256", salt, iterations };
  return crypto.subtle.deriveKey(way, base, target, false, uses);
}

const phraseLock = (phrase: string, salt: Bytes, iterations: number) =>
  stretch(phraseOf(phrase), salt, iterations, { name: "AES-KW", length: 256 }, [
    "wrapKey",
    "unwrapKey",
  ]);

/** A chave da sessão chega como texto e vira na hora uma chave que não se exporta. */
export async function sessionLock(queueKey: string): Promise<CryptoKey | null> {
  if (!canCipher()) return null;
  const text = atob(queueKey.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = Uint8Array.from(text, (letter) => letter.charCodeAt(0));
  const lock = await crypto.subtle.importKey("raw", bytes, "AES-KW", false, [
    "wrapKey",
    "unwrapKey",
  ]);
  bytes.fill(0);
  return lock;
}

const wrap = (key: CryptoKey, lock: CryptoKey) => crypto.subtle.wrapKey("raw", key, lock, "AES-KW");

const unwrap = (wrapped: ArrayBuffer, lock: CryptoKey, extractable = false) =>
  crypto.subtle.unwrapKey("raw", wrapped, lock, "AES-KW", "AES-GCM", extractable, [
    "encrypt",
    "decrypt",
  ]);

/** `size` completa com espaços até um múltiplo dele. O `JSON.parse` os ignora. */
async function seal(key: CryptoKey, value: unknown, about: unknown[], size = 1): Promise<Sealed> {
  const iv = random(12);
  const additionalData = bytesOf(JSON.stringify(about));
  const text = bytesOf(JSON.stringify(value));
  const data = new Uint8Array(Math.ceil(text.length / size) * size).fill(32);
  data.set(text);
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, key, data);
  return { iv, sealed };
}

async function unseal<T>(key: CryptoKey, { iv, sealed }: Sealed, about: unknown[]): Promise<T> {
  const additionalData = bytesOf(JSON.stringify(about));
  const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData }, key, sealed);
  return JSON.parse(new TextDecoder().decode(data)) as T;
}

type VaultPlace = Pick<StoredVault, "format" | "person" | "device">;
const aboutVault = ({ format, person, device }: VaultPlace) => ["cofre", format, person, device];
const aboutPlaces = ({ person, device }: VaultMark) => ["destinos", vaultFormat, person, device];
const aboutItem = (kind: Kind, { person, device, key }: ItemPlace) => {
  const { label, format } = shapes[kind];
  return [label, format, person, device, key];
};
type ItemPlace = Pick<StoredItem, "person" | "device" | "key">;

/** Cria a chave de dados e guarda as duas formas de abri-la. */
export async function createVault(
  place: Omit<VaultPlace, "format">,
  profile: Profile,
  phrase: string,
  session: CryptoKey,
): Promise<StoredVault> {
  const salt = random(16);
  const algorithm = { name: "AES-GCM", length: 256 };
  const key = await crypto.subtle.generateKey(algorithm, true, ["encrypt", "decrypt"]);
  const vault = { format: vaultFormat, person: place.person, device: place.device };
  const { iv, sealed } = await seal(key, profile, aboutVault(vault));
  return {
    ...vault,
    salt,
    rounds,
    byPhrase: await wrap(key, await phraseLock(phrase, salt, rounds)),
    bySession: await wrap(key, session),
    iv,
    profile: sealed,
  };
}

/** Uma das duas formas de abrir o cofre. */
export type Opener = { phrase: string } | { session: CryptoKey };

async function unlock(vault: StoredVault, opener: Opener, extractable = false) {
  try {
    return "phrase" in opener
      ? await unwrap(
          vault.byPhrase,
          await phraseLock(opener.phrase, vault.salt, vault.rounds),
          extractable,
        )
      : await unwrap(vault.bySession, opener.session, extractable);
  } catch {
    // Chave errada ou embrulho mexido: o AES-KW recusa os dois do mesmo jeito.
    return null;
  }
}

/** O sorteio `iv` nasce com a chave de dados e não muda com a frase: identifica o cofre. */
type VaultMark = Pick<StoredVault, "person" | "device" | "iv">;

export type OpenVault = VaultMark & { profile: Profile; key: CryptoKey };

/** Falso para outro cofre criado no mesmo lugar, que tem outra chave. */
export const isSame = (one: VaultMark, other: VaultMark) =>
  one.person === other.person &&
  one.device === other.device &&
  one.iv.toString() === other.iv.toString();

export async function openVault(vault: StoredVault, opener: Opener): Promise<OpenVault | null> {
  const key = await unlock(vault, opener);
  if (!key) return null;
  try {
    const { iv, profile: sealed, person, device } = vault;
    const profile = await unseal<Profile>(key, { iv, sealed }, aboutVault(vault));
    return { person, device, iv, profile, key };
  } catch {
    return null;
  }
}

/** Faz o mesmo cálculo de uma tentativa, quando não há cofre para testar. */
export async function pretend(phrase: string) {
  await phraseLock(phrase, random(16), rounds);
}

/** Troca um dos embrulhos. A chave de dados e o que já foi cifrado continuam os mesmos. */
export async function rewrap(
  vault: StoredVault,
  opener: Opener,
  next: Opener,
): Promise<StoredVault | null> {
  const key = await unlock(vault, opener, true);
  if (!key) return null;
  if ("session" in next) return { ...vault, bySession: await wrap(key, next.session) };
  const salt = random(16);
  const byPhrase = await wrap(key, await phraseLock(next.phrase, salt, rounds));
  return { ...vault, salt, rounds, byPhrase };
}

async function sealItem(
  { person, device, key: lock }: OpenVault,
  key: string,
  kind: Kind,
  content: NoteText | Work,
): Promise<StoredItem> {
  const item = { key, format: shapes[kind].format, person, device };
  const size = kind === "work" ? block : 1;
  return {
    ...item,
    status: "waiting",
    ...(await seal(lock, content, aboutItem(kind, item), size)),
  };
}

export const sealNote = (vault: OpenVault, key: string, { text, occurredAt }: NoteText) =>
  sealItem(vault, key, "note", { text, occurredAt });

export const sealWork = (vault: OpenVault, key: string, work: Work) => {
  const { occurredAt, day, operation, place } = work;
  return sealItem(vault, key, "work", { occurredAt, day, operation, place });
};

/** Nulo quando alguém mexeu no conteúdo, no tipo, na pessoa, no aparelho ou na chave de envio. */
export async function openItem(vault: OpenVault, item: StoredItem) {
  const kind = kindOf(item);
  if (!kind) return null;
  return unseal<NoteText | Work>(vault.key, item, aboutItem(kind, item)).catch(() => null);
}

export const sealPlaces = (vault: OpenVault, places: Place[]) =>
  seal(vault.key, places, aboutPlaces(vault), block);

/** Nulo quando a lista foi mexida ou é de outra pessoa. Vale como se não houvesse lista. */
export const openPlaces = (vault: OpenVault, places: Sealed) =>
  unseal<Place[]>(vault.key, places, aboutPlaces(vault)).catch(() => null);

/** Derivada da senha, só para recusar a frase igual. Fica na memória desta aba por pouco tempo. */
export type Rival = { key: CryptoKey; salt: Bytes };

const hmac = { name: "HMAC", hash: "SHA-256", length: 256 };

export async function createRival(password: string): Promise<Rival> {
  const salt = random(16);
  return { key: await stretch(plain(password), salt, rounds, hmac, ["sign"]), salt };
}

export async function isRival({ key, salt }: Rival, phrase: string) {
  const other = await stretch(plain(phrase), salt, rounds, hmac, ["verify"]);
  const challenge = random(32);
  const signature = await crypto.subtle.sign("HMAC", key, challenge);
  return crypto.subtle.verify("HMAC", other, signature, challenge);
}

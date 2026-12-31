import {
  isSame,
  type OpenVault,
  type Status,
  type StoredItem,
  type StoredVault,
  vaultFormat,
} from "./cipher.js";

/** Erros seguidos ao digitar a frase. Vale para todas as abas e resiste a recarregar. */
type Attempts = { id: "phrase"; errors: number; last: number };

const name = "fazenda-diaria";

let opened: Promise<IDBDatabase> | null = null;
let onClose = () => {};

/** O navegador fechou o banco com o aplicativo aberto, como faz ao apagar o que está guardado. */
export const onDiskClosed = (then: () => void) => {
  onClose = then;
};

/** Sem número de versão: cria a primeira ou abre a que existir, que só pode ter acréscimos. */
const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("vaults", { keyPath: ["person", "device"] }).createIndex(
        "person",
        "person",
      );
      db.createObjectStore("items", { keyPath: "key" }).createIndex("owner", ["person", "device"]);
      db.createObjectStore("attempts", { keyPath: "id" });
    };
    request.onsuccess = () => {
      const db = request.result;
      const forget = () => {
        opened = null;
        onClose();
      };
      db.onclose = forget;
      // Uma versão mais nova do aplicativo pode precisar acrescentar algo.
      db.onversionchange = () => {
        db.close();
        forget();
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });

/** Enquanto apaga o que está guardado, o navegador recusa quem abre. Logo depois ele aceita. */
async function insist(tries: number): Promise<IDBDatabase> {
  try {
    return await open();
  } catch (error) {
    if (tries === 1) throw error;
    await new Promise((resolve) => setTimeout(resolve, 200));
    return insist(tries - 1);
  }
}

function connect() {
  opened ??= insist(4).catch((error: unknown) => {
    opened = null;
    throw error;
  });
  return opened;
}

export const isFull = (error: unknown) =>
  error instanceof Error && error.name === "QuotaExceededError";

type Store = "vaults" | "items" | "attempts";

/** Só termina quando o navegador confirma a transação inteira. */
async function transact<T>(
  stores: Store[],
  mode: "readonly" | "readwrite",
  work: (transaction: IDBTransaction) => () => T,
): Promise<T> {
  const db = await connect();
  let cut = () => {};
  const done = new Promise<T>((resolve, reject) => {
    // Com o banco já fechado, o Chromium não termina nem desfaz a transação. Só avisa que fechou.
    cut = () => reject(new Error("O navegador fechou o banco."));
    db.addEventListener("close", cut);
    const transaction = db.transaction(stores, mode, { durability: "strict" });
    const result = work(transaction);
    transaction.oncomplete = () => resolve(result());
    transaction.onabort = () => reject(transaction.error ?? new Error("Gravação desfeita."));
  });
  return done.finally(() => db.removeEventListener("close", cut));
}

const run = <T>(
  store: Store,
  mode: "readonly" | "readwrite",
  work: (store: IDBObjectStore) => IDBRequest<T>,
) =>
  transact([store], mode, (transaction) => {
    const request = work(transaction.objectStore(store));
    return () => request.result;
  });

/** Grava só enquanto o cofre aberto é o que está no disco. Falso quando ele sumiu ou é outro. */
async function within(
  vault: OpenVault | StoredVault,
  write: (transaction: IDBTransaction) => IDBRequest,
) {
  let kept = true;
  try {
    await transact(["vaults", "items"], "readwrite", (transaction) => {
      const place = [vault.person, vault.device];
      const stored: IDBRequest<StoredVault | undefined> = transaction
        .objectStore("vaults")
        .get(place);
      stored.onsuccess = () => {
        kept = stored.result !== undefined && isSame(stored.result, vault);
        if (!kept) transaction.abort();
      };
      write(transaction);
      return () => {};
    });
  } catch (error) {
    if (kept) throw error;
  }
  return kept;
}

export type Disk = typeof disk;

export const disk = {
  vaults: (): Promise<StoredVault[]> => run("vaults", "readonly", (store) => store.getAll()),
  /** Alguém preparou este aparelho, e a frase abre aqui. */
  isPrepared: async () => (await disk.vaults()).some((vault) => vault.format === vaultFormat),
  /** Nunca escreve por cima de um cofre que já existe. */
  addVault: (vault: StoredVault) => run("vaults", "readwrite", (store) => store.add(vault)),
  /** Troca um dos embrulhos do cofre que já está lá. */
  putVault: (vault: StoredVault) =>
    within(vault, (transaction) => transaction.objectStore("vaults").put(vault)),
  /** Troca só a lista de destinos. O resto do cofre volta ao disco como está lá agora. */
  putPlaces: (vault: OpenVault, places: NonNullable<StoredVault["places"]>) =>
    within(vault, (transaction) => {
      const store = transaction.objectStore("vaults");
      const request: IDBRequest<StoredVault | undefined> = store.get([vault.person, vault.device]);
      // `within` já conferiu que é o mesmo cofre: os pedidos da transação se atendem em ordem.
      request.onsuccess = () => {
        if (request.result) store.put({ ...request.result, places });
      };
      return request;
    }),

  /** Os cofres e as anotações de uma pessoa no mesmo instante. */
  read: (person: string): Promise<{ vaults: StoredVault[]; items: StoredItem[] }> =>
    transact(["vaults", "items"], "readonly", (transaction) => {
      // Nas chaves [pessoa, aparelho], uma lista vem depois de qualquer texto.
      const every = IDBKeyRange.bound([person], [person, []]);
      const vaults = transaction.objectStore("vaults").getAll(every);
      const items = transaction.objectStore("items").index("owner").getAll(every);
      return () => ({ vaults: vaults.result, items: items.result });
    }),
  addItem: (item: StoredItem, vault: OpenVault) =>
    within(vault, (transaction) => transaction.objectStore("items").add(item)),
  removeItem: (key: string) => run("items", "readwrite", (store) => store.delete(key)),
  /** Muda só a situação. O conteúdo cifrado volta ao disco como estava. */
  mark: (key: string, status: Status) =>
    run("items", "readwrite", (store) => {
      const request: IDBRequest<StoredItem | undefined> = store.get(key);
      request.onsuccess = () => {
        if (request.result) store.put({ ...request.result, status });
      };
      return request;
    }),

  attempts: (): Promise<Attempts | undefined> =>
    run("attempts", "readonly", (store) => store.get("phrase")),
  putAttempts: (attempts: Omit<Attempts, "id">) =>
    run("attempts", "readwrite", (store) => store.put({ id: "phrase", ...attempts })),
};

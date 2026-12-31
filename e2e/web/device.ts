import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type BrowserContext, chromium, expect, type Page, test as simple } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { settings } from "../../infra/settings.js";
import {
  createVault,
  type NoteText,
  type OpenVault,
  openVault,
  type StoredItem,
  type StoredVault,
  sealNote,
  sessionLock,
} from "../../web/cipher.js";

// Aparelho já preparado, como o de quem criou a frase em um dia anterior. As frases são inventadas.

type Owner = Pick<components["schemas"]["Session"], "person" | "role">;

export const phrases = {
  lia: "abacate viola neblina sino",
  beto: "girassol trovão canoa pente",
  gestao: "moinho cipó estrela balde",
};

/** Chave da fila que o servidor de mentira entrega. Muda com a pessoa, o aparelho e o segredo. */
export const queueKeyOf = (who: string, device: string, secret: string) =>
  Buffer.from(`${who}/${device.slice(-3)}/${secret}`.padEnd(32, "-")).toString("base64url");

/** Um cofre novo, com outra chave de dados, como o aplicativo guarda. */
export async function newVault(who: keyof typeof phrases, { person, role }: Owner, device: string) {
  const session = await sessionLock(queueKeyOf(who, device, "segredo"));
  if (!session) throw new Error("Falta o WebCrypto.");
  const place = { person: person.id, device };
  return createVault(place, { alias: person.alias, role, since: 1 }, phrases[who], session);
}

const made = new Map<string, Promise<StoredVault>>();

/** O mesmo cofre a cada pedido. Cada um custa um segundo de cálculo, por isso fica pronto. */
export function vaultOf(who: keyof typeof phrases, owner: Owner, device: string) {
  const place = `${who}/${device}`;
  const vault = made.get(place) ?? newVault(who, owner, device);
  made.set(place, vault);
  return vault;
}

const binary = ["salt", "byPhrase", "bySession", "iv", "profile"] as const;

/**
 * Grava os cofres antes de o aplicativo abrir, no formato 1 do ADR 003. Serve também de prova de
 * que o aplicativo continua abrindo o que uma versão anterior deixou no aparelho.
 */
export async function prepare(context: BrowserContext, vaults: StoredVault[]) {
  const packed = vaults.map((vault) => {
    const { format, person, device, rounds } = vault;
    const bytes = binary.map((name) => [name, [...new Uint8Array(vault[name])]] as const);
    return { plain: { format, person, device, rounds }, bytes };
  });
  await context.addInitScript((vaults) => {
    if (origin === "null") return;
    const request = indexedDB.open("fazenda-diaria");
    request.onupgradeneeded = () => {
      const db = request.result;
      const store = db.createObjectStore("vaults", { keyPath: ["person", "device"] });
      store.createIndex("person", "person");
      db.createObjectStore("items", { keyPath: "key" }).createIndex("owner", ["person", "device"]);
      db.createObjectStore("attempts", { keyPath: "id" });
      for (const { plain, bytes } of vaults) {
        const parts = bytes.map(([name, values]) => {
          const part = Uint8Array.from(values);
          return [name, name === "salt" || name === "iv" ? part : part.buffer];
        });
        store.add({ ...plain, ...Object.fromEntries(parts) });
      }
    };
    request.onsuccess = () => request.result.close();
  }, packed);
}

const opening = new Map<StoredVault, Promise<OpenVault | null>>();

/** Uma anotação cifrada como o aplicativo cifra, para o teste gravar ou estragar por fora. */
export async function sealFor(vault: StoredVault, phrase: string, key: string, note: NoteText) {
  const known = opening.get(vault) ?? openVault(vault, { phrase });
  opening.set(vault, known);
  const opened = await known;
  if (!opened) throw new Error("A frase não abre este cofre.");
  return sealNote(opened, key, note);
}

/** Grava no disco por fora do aplicativo. O banco já existe. */
export async function put(page: Page, store: "vaults" | "items", record: StoredVault | StoredItem) {
  const fields = Object.entries(record).map(([name, value]) => {
    if (typeof value === "object" && "sealed" in value) throw new Error("Grave sem a lista.");
    const bytes = typeof value === "object" ? [...new Uint8Array(value)] : null;
    return { name, value: bytes ? null : value, bytes, raw: value instanceof ArrayBuffer };
  });
  await page.evaluate(
    ([store, fields]) =>
      new Promise<void>((resolve, reject) => {
        const built = fields.map(({ name, value, bytes, raw }) => {
          const view = bytes && Uint8Array.from(bytes);
          return [name, view ? (raw ? view.buffer : view) : value];
        });
        const request = indexedDB.open("fazenda-diaria");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction(store, "readwrite");
          transaction.objectStore(store).put(Object.fromEntries(built));
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
    [store, fields] as const,
  );
}

/** Segura as gravações nessa parte do disco até o teste soltar, como em um aparelho lento. */
export async function holdDisk(page: Page, store: "vaults" | "items") {
  const holding = await page.evaluateHandle(
    (store) =>
      new Promise<{ held: boolean }>((resolve) => {
        const state = { held: true };
        const request = indexedDB.open("fazenda-diaria");
        request.onsuccess = () => {
          const db = request.result;
          const place = db.transaction(store, "readwrite").objectStore(store);
          const again = () => {
            if (state.held) place.count().onsuccess = again;
            else db.close();
          };
          again();
          resolve(state);
        };
      }),
    store,
  );
  return {
    release: () =>
      holding.evaluate((state) => {
        state.held = false;
      }),
  };
}

/**
 * Um navegador com o perfil em disco, como o de uma pessoa. `launch` abre e, chamado de novo, fecha
 * por inteiro e reabre na mesma pasta. No fim a pasta é apagada.
 */
export const test = simple.extend<{ folder: string; launch: () => Promise<BrowserContext> }>({
  // biome-ignore lint/correctness/noEmptyPattern: o Playwright lê daqui o que o teste precisa.
  folder: async ({}, use) => {
    const folder = resolve(await mkdtemp(join(tmpdir(), "perfil-")));
    await use(folder);
    await rm(folder, { recursive: true, force: true });
  },
  launch: async (
    { folder, launchOptions, viewport, hasTouch, isMobile, baseURL, timezoneId, locale },
    use,
  ) => {
    let context: BrowserContext | undefined;
    await use(async () => {
      await context?.close();
      context = await chromium.launchPersistentContext(folder, {
        ...launchOptions,
        ...{ viewport, hasTouch, isMobile },
        ...(baseURL && { baseURL }),
        ...(timezoneId && { timezoneId }),
        ...(locale && { locale }),
      });
      return context;
    });
    await context?.close();
  },
});

/**
 * Deixa o aparelho sem espaço. Precisa do perfil em disco e de nenhuma página com o banco aberto:
 * o Chromium guarda o limite antigo por 2 s depois que a última fecha, e por 30 s se o perfil
 * está só na memória.
 */
export async function fill(page: Page) {
  const browser = await page.context().newCDPSession(page);
  const { origin } = settings("e2e");
  await page.waitForTimeout(3000);
  await browser.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: 1 });
  return { free: () => browser.send("Storage.overrideQuotaForOrigin", { origin }) };
}

/** O navegador apaga a guarda com o aplicativo aberto, como faz quando falta espaço no aparelho. */
export async function wipe(page: Page, storageTypes = "indexeddb") {
  const browser = await page.context().newCDPSession(page);
  const { origin } = settings("e2e");
  // A conexão fica aberta: ao fechar, ela devolveria o sinal que o teste tirou.
  await browser.send("Storage.clearDataForOrigin", { origin, storageTypes });
}

/** Tira as anotações do disco por fora do aplicativo. As abas abertas não ficam sabendo. */
export const dropItems = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("fazenda-diaria");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction("items", "readwrite");
          transaction.objectStore("items").clear();
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
  );

/** O navegador desfaz esse pedido ao disco: só o primeiro, ou todos. */
export const undo = (page: Page, name: "put" | "delete", store: string, { always = false } = {}) =>
  page.evaluate(
    ([name, store, always]) => {
      const real = IDBObjectStore.prototype[name];
      const undone = function (this: IDBObjectStore, ...values: unknown[]) {
        const request = Reflect.apply(real, this, values) as IDBRequest;
        if (this.name === store) {
          if (!always) Object.assign(IDBObjectStore.prototype, { [name]: real });
          request.addEventListener("success", () => this.transaction.abort());
        }
        return request;
      };
      Object.assign(IDBObjectStore.prototype, { [name]: undone });
    },
    [name, store, always] as const,
  );

/** O próximo registro do aplicativo nessa parte do disco começa e só termina quando o teste soltar. */
export async function holdPut(page: Page, store: string) {
  const holding = await page.evaluateHandle((store) => {
    const state = { reached: false, held: true };
    const real = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...values) {
      const request = Reflect.apply(real, this, values) as IDBRequest<IDBValidKey>;
      if (this.name === store) {
        IDBObjectStore.prototype.put = real;
        state.reached = true;
        const again = () => {
          if (state.held) this.count().onsuccess = again;
        };
        again();
      }
      return request;
    };
    return state;
  }, store);
  return {
    reached: () => expect.poll(() => holding.evaluate(({ reached }) => reached)).toBe(true),
    release: () =>
      holding.evaluate((state) => {
        state.held = false;
      }),
  };
}

/** Segura a próxima conta da cifra até o teste soltar, para mexer no disco no meio dela. */
export async function holdCipher(page: Page, name: "encrypt" | "wrapKey") {
  const holding = await page.evaluateHandle((name) => {
    const state = { reached: false, release: () => {} };
    const released = new Promise<void>((resolve) => {
      state.release = resolve;
    });
    const real = SubtleCrypto.prototype[name];
    const held = async function (this: SubtleCrypto, ...values: unknown[]) {
      Object.assign(SubtleCrypto.prototype, { [name]: real });
      state.reached = true;
      await released;
      return Reflect.apply(real, this, values);
    };
    Object.assign(SubtleCrypto.prototype, { [name]: held });
    return state;
  }, name);
  return {
    reached: () =>
      expect.poll(() => holding.evaluate(({ reached }) => reached), { timeout: 20_000 }).toBe(true),
    release: () => holding.evaluate(({ release }) => release()),
  };
}

/** Conta os cálculos de frase que cada aba começa. Ler a conta recomeça do zero. */
export async function countSums(context: BrowserContext) {
  await context.addInitScript(() => {
    if (origin === "null") return;
    const { deriveKey } = SubtleCrypto.prototype;
    Object.assign(window, { sums: 0 });
    SubtleCrypto.prototype.deriveKey = function (...values) {
      const counting = window as unknown as { sums: number };
      counting.sums += 1;
      return deriveKey.apply(this, values);
    };
  });
  return (tab: Page) =>
    tab.evaluate(() => {
      const counting = window as unknown as { sums: number };
      const { sums } = counting;
      counting.sums = 0;
      return sums;
    });
}

/** Cofres e anotações do disco, com todos os bytes. Igual antes e depois: ninguém mexeu. */
export const diskOf = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const request = indexedDB.open("fazenda-diaria");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction(["vaults", "items"]);
          const [vaults, items] = [
            transaction.objectStore("vaults").getAll(),
            transaction.objectStore("items").getAll(),
          ];
          transaction.oncomplete = () => {
            db.close();
            const bytes = (_: string, value: unknown) =>
              value instanceof ArrayBuffer || value instanceof Uint8Array
                ? [...new Uint8Array(value)].join()
                : value;
            resolve(JSON.stringify({ vaults: vaults.result, items: items.result }, bytes));
          };
        };
      }),
  );

/** O que está no disco agora, lido por fora do aplicativo. */
export const itemsOf = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Omit<StoredItem, "iv" | "sealed">[]>((resolve, reject) => {
        const request = indexedDB.open("fazenda-diaria");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const all = db.transaction("items").objectStore("items").getAll();
          all.onsuccess = () => {
            db.close();
            resolve(
              all.result.map(({ key, format, person, device, status }) => ({
                key,
                format,
                person,
                device,
                status,
              })),
            );
          };
        };
      }),
  );

/** De onde cada caso parte. O sinal, o toque e a palavra na tela mudam com o aparelho. */
export const origins = [
  ["celular", { width: 390, height: 844 }, true],
  ["tablet", { width: 768, height: 1024 }, true],
  ["computador", { width: 1280, height: 900 }, false],
] as const;

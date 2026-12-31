import { readFileSync } from "node:fs";
import type { BrowserContext } from "@playwright/test";
import type { StoredItem, StoredVault } from "../../web/cipher.js";

// O aparelho como a versão e975113, de antes dos três idiomas, o deixou: o arquivo é o disco dela,
// lido no navegador depois que Lia e a gestão criaram as frases e Lia anotou sem sinal. Os bytes estão
// em base64. Pessoas, frases e texto são inventados.
const written = readFileSync(new URL("old-device.json", import.meta.url), "utf8");
const bytes = (text: string) => Uint8Array.from(Buffer.from(text, "base64"));

export const oldDevice = JSON.parse(written, (_, value) => {
  if (typeof value?.buffer === "string") return bytes(value.buffer).buffer;
  return typeof value?.bytes === "string" ? bytes(value.bytes) : value;
}) as { version: number; vaults: StoredVault[]; items: StoredItem[] };

/** Põe esse disco no navegador antes de o aplicativo abrir. */
export const plantOldDevice = (context: BrowserContext) =>
  context.addInitScript((written) => {
    if (origin === "null") return;
    const bytes = (text: string) => Uint8Array.from(atob(text), (one) => one.charCodeAt(0));
    const { version, vaults, items } = JSON.parse(written, (_, value) => {
      if (typeof value?.buffer === "string") return bytes(value.buffer).buffer;
      return typeof value?.bytes === "string" ? bytes(value.bytes) : value;
    });
    const request = indexedDB.open("fazenda-diaria", version);
    request.onupgradeneeded = () => {
      const db = request.result;
      const store = db.createObjectStore("vaults", { keyPath: ["person", "device"] });
      store.createIndex("person", "person");
      const queue = db.createObjectStore("items", { keyPath: "key" });
      queue.createIndex("owner", ["person", "device"]);
      db.createObjectStore("attempts", { keyPath: "id" });
      for (const vault of vaults) store.add(vault);
      for (const item of items) queue.add(item);
    };
    request.onsuccess = () => request.result.close();
  }, written);

import { expect, test } from "vitest";
import { oldDevice } from "../e2e/web/old-device.js";
import {
  createRival,
  createVault,
  isRival,
  type NoteText,
  openItem,
  openPlaces,
  openVault,
  type Place,
  rewrap,
  type StoredVault,
  sealNote,
  sealPlaces,
  sealWork,
  sessionLock,
  type Work,
} from "./cipher.js";
import { id } from "./testing.js";

const place = { person: id(1), device: id(9) };
const profile = { alias: "Lia", role: "field", since: 1 } as const;
const phrase = "abacate viola neblina sino";
const note: NoteText = { text: "Consertar a porteira", occurredAt: "2026-06-09T02:58:00.000Z" };

const lockOf = async (letter: string) => {
  const lock = await sessionLock(`${letter.repeat(42)}A`);
  if (!lock) throw new Error("Sem WebCrypto.");
  return lock;
};
const vault = lockOf("b").then((session) => createVault(place, profile, phrase, session));

test("F01 CA8 • o cofre abre com a frase ou com a sessão, e com nada mais", async () => {
  const stored = await vault;
  expect(await openVault(stored, { phrase: ` ${phrase} ` })).toMatchObject({ ...place, profile });
  expect(await openVault(stored, { session: await lockOf("b") })).toMatchObject({ profile });
  expect(await openVault(stored, { phrase: phrase.toUpperCase() })).toBeNull();
  expect(await openVault(stored, { session: await lockOf("c") })).toBeNull();
});

test("F28-SI7 • o cofre criado na versão e975113 abre com a frase antiga, e traz a lista e a anotação daquele dia", async () => {
  const [lia, manager] = oldDevice.vaults;
  const [item] = oldDevice.items;
  if (!lia?.places || !manager || !item) throw new Error("Falta parte do aparelho antigo.");
  const opened = await openVault(lia, { phrase });
  if (!opened) throw new Error("O cofre não abriu.");
  expect(opened.profile).toMatchObject({ alias: "Lia", role: "field" });
  expect((await openPlaces(opened, lia.places))?.length).toBeGreaterThan(0);
  expect(await openItem(opened, item)).toMatchObject({
    text: "A porteira do pasto 3 não está fechando direito.",
  });
  // A frase com acento segue igual, venha o acento junto da letra ou separado, como em alguns teclados.
  const accented = "moinho cipó estrela balde";
  for (const typed of [accented, accented.normalize("NFD")])
    expect(await openVault(manager, { phrase: typed })).toMatchObject({
      profile: { alias: "Gestão", role: "manager" },
    });
  expect(await openVault(lia, { phrase: accented })).toBeNull();
});

test("F01 CA8 • as chaves em uso não se exportam", async () => {
  const lock = await lockOf("b");
  const opened = await openVault(await vault, { session: lock });
  const rival = await createRival("senha-ficticia");
  expect(opened?.key.extractable).toBe(false);
  expect(lock.extractable).toBe(false);
  expect(rival.key.extractable).toBe(false);
});

test("F01 CA9 • item mexido no disco não abre", async () => {
  const opened = await openVault(await vault, { phrase });
  if (!opened) throw new Error("O cofre não abriu.");
  const item = await sealNote(opened, id(50), note);
  expect(await openItem(opened, item)).toEqual(note);
  const sealed = Uint8Array.from(new Uint8Array(item.sealed), (byte) => byte ^ 1).buffer;
  const changed = [
    { sealed },
    { person: id(2) },
    { device: id(8) },
    { key: id(51) },
    { format: 2 },
    { format: 3 },
  ];
  for (const part of changed) expect(await openItem(opened, { ...item, ...part })).toBeNull();
});

const milking = (quantity: string, place: string | null = "Tanque 1"): Work => ({
  occurredAt: "2026-06-09T02:58:00.000Z",
  day: "2026-06-08",
  operation: {
    kind: "milk_production",
    lotId: place && id(70),
    quantity,
    unit: "litre",
    measurement: { mode: "day" },
  },
  place,
});

test("F05 CA5 • lançamento abre igual, e trocar o tipo, a pessoa ou a chave no disco não abre", async () => {
  const opened = await openVault(await vault, { phrase });
  if (!opened) throw new Error("O cofre não abriu.");
  const work = milking("520");
  const item = await sealWork(opened, id(50), work);
  expect(item).toMatchObject({ format: 2, status: "waiting", ...place });
  expect(await openItem(opened, item)).toEqual(work);
  const changed = [
    { format: 1 },
    { format: 3 },
    { person: id(2) },
    { device: id(8) },
    { key: id(51) },
  ];
  for (const part of changed) expect(await openItem(opened, { ...item, ...part })).toBeNull();
});

test("F05 • lançamentos de tipos e valores diferentes têm um só tamanho no disco", async () => {
  const opened = await openVault(await vault, { phrase });
  if (!opened) throw new Error("O cofre não abriu.");
  const { occurredAt, day } = milking("1");
  const works: Work[] = [
    milking("12.5", null),
    milking("999999999.999", "Tanque açúcar ç".repeat(4)),
    { occurredAt, day, operation: { kind: "no_activity", activity: "beef" }, place: null },
  ];
  const sizes = await Promise.all(
    works.map(async (work) => (await sealWork(opened, id(50), work)).sealed.byteLength),
  );
  expect(new Set(sizes)).toEqual(new Set([1024 + 16]));
});

test("F05 • a lista de destinos só abre no cofre em que foi guardada", async () => {
  const session = await lockOf("b");
  const places: Place[] = [{ id: id(70), label: "Tanque 1", activity: "milk", unit: "litre" }];
  const opened = await openVault(await vault, { session });
  const other = await openVault(
    await createVault({ ...place, person: id(2) }, profile, phrase, session),
    { session },
  );
  if (!opened || !other) throw new Error("O cofre não abriu.");
  const kept = await sealPlaces(opened, places);
  expect(await openPlaces(opened, kept)).toEqual(places);
  expect(await openPlaces(other, kept)).toBeNull();
  // Nem com a mesma chave a lista passa por outra pessoa ou por outro aparelho.
  expect(await openPlaces({ ...opened, person: id(2) }, kept)).toBeNull();
  expect(await openPlaces({ ...opened, device: id(8) }, kept)).toBeNull();
  const cut = { ...kept, sealed: kept.sealed.slice(0, -1) };
  expect(await openPlaces(opened, cut)).toBeNull();
});

test("F01 • trocar a frase ou a sessão mantém a chave do que já estava guardado", async () => {
  const stored = await vault;
  const session = await lockOf("b");
  const opened = await openVault(stored, { session });
  if (!opened) throw new Error("O cofre não abriu.");
  const item = await sealNote(opened, id(50), note);
  const other = "girassol trovão canoa pente";
  const steps: [StoredVault | null, string][] = [
    [await rewrap(stored, { session }, { phrase: other }), other],
    [await rewrap(stored, { phrase }, { session: await lockOf("d") }), phrase],
  ];
  for (const [next, opens] of steps) {
    const again = next && (await openVault(next, { phrase: opens }));
    expect(again && (await openItem(again, item))).toEqual(note);
  }
  const [changed] = steps[0] ?? [];
  expect(changed && (await openVault(changed, { phrase }))).toBeNull();
  expect(await rewrap(stored, { phrase: other }, { session })).toBeNull();
});

test("F01 • frase igual à senha é reconhecida sem acento, espaço nem maiúscula", async () => {
  const rival = await createRival("Pão de Queijo 7");
  expect(await isRival(rival, "PAO DEQUEIJO7")).toBe(true);
  expect(await isRival(rival, "pão de queijo 8")).toBe(false);
});

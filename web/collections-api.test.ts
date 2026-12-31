import { afterEach, expect, test, vi } from "vitest";
import { connect } from "./api.js";
import {
  accept,
  type Collection,
  findByEntry,
  findCollection,
  isCollection,
  readAccepted,
  readChanges,
  searchCollections,
  tellChange,
} from "./collections-api.js";
import { parseRoute } from "./route.js";
import { id, reply, said, serve, session } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const pending: Collection = {
  id: id(901),
  version: 1,
  lotId: id(301),
  day: "2026-06-08",
  collectedLitres: "500",
  acceptedLitres: null,
  disputedLitres: null,
  status: "pending",
  saleId: null,
  originId: id(701),
};
const disputed = {
  ...pending,
  version: 2,
  acceptedLitres: "495",
  disputedLitres: "5",
  status: "disputed",
} as const;
const page = (items: object[], nextCursor: string | null = null) =>
  reply(200, { items, nextCursor });
const managed = () =>
  connect(
    { ...session, role: "manager" },
    new AbortController().signal,
    () => {},
    () => {},
  );
const bodyOf = (call: { init: RequestInit } | undefined) => JSON.parse(String(call?.init.body));

test("F07-CA1 • sem aceite, aceito e em discussão vêm vazios, e zero no lugar deles é recusado", () => {
  expect(isCollection(pending)).toBe(true);
  expect(isCollection({ ...pending, acceptedLitres: "0" })).toBe(false);
  expect(isCollection({ ...pending, disputedLitres: "0" })).toBe(false);
  expect(isCollection({ ...pending, acceptedLitres: undefined })).toBe(false);
});

test("F07-CA2 • em discussão e resolvida trazem os dois números", () => {
  expect(isCollection(disputed)).toBe(true);
  expect(isCollection({ ...disputed, status: "resolved", disputedLitres: "0" })).toBe(true);
  expect(isCollection({ ...disputed, acceptedLitres: null })).toBe(false);
  expect(isCollection({ ...disputed, status: "toString" })).toBe(false);
});

test("F07-CA2 • a coleta se acha na lista, parte por parte, sem inventar uma que não veio", async () => {
  const others = [{ ...pending, id: id(902), originId: id(702) }];
  const calls = serve(page(others, "parte 2"), page([disputed]), page(others));
  await expect(findCollection(managed(), disputed.id)).resolves.toEqual({ collection: disputed });
  expect(calls.map(({ path }) => path)).toEqual([
    "/api/collections/search",
    "/api/collections/search",
  ]);
  const period = { from: "1900-01-01", to: "9999-12-31", limit: 50 };
  expect(calls.map(bodyOf)).toEqual([period, { ...period, cursor: "parte 2" }]);
  await expect(findCollection(managed(), id(999))).resolves.toEqual({ collection: null });
});

test("F07-CA3 • a coleta de uma retirada se procura só no dia dela", async () => {
  const calls = serve(page([{ ...pending, id: id(902), originId: id(702) }, pending]));
  const entry = { id: pending.originId, day: pending.day };
  await expect(findByEntry(managed(), entry)).resolves.toEqual({ collection: pending });
  expect(bodyOf(calls[0])).toEqual({ from: pending.day, to: pending.day, limit: 50 });
});

test("F07-CA1 • uma coleta fora do formato não abre a lista pela metade", async () => {
  serve(page([pending, { ...pending, id: id(902), acceptedLitres: "0" }]));
  await expect(searchCollections(managed(), 20)).rejects.toThrow();
});

test("F07-CA4 • o aceite leva a versão vista e a chave, e só vale o recibo desta coleta", async () => {
  const receipt = { id: pending.id, version: 2, receivedAt: "2026-06-08T19:36:00.000Z" };
  const calls = serve(
    reply(200, receipt),
    reply(200, { ...receipt, id: id(902) }),
    reply(200, { ...receipt, version: 1 }),
  );
  const acceptance = { acceptedLitres: "495", decision: "resolve", reason: "mismatch" } as const;
  await expect(accept(managed(), pending, acceptance, "chave")).resolves.toEqual(receipt);
  expect(calls[0]?.path).toBe(`/api/collections/${pending.id}/acceptance`);
  expect(bodyOf(calls[0])).toEqual({ expectedVersion: 1, ...acceptance });
  expect(new Headers(calls[0]?.init.headers).get("idempotency-key")).toBe("chave");
  for (let wrong = 0; wrong < 2; wrong += 1)
    await expect(accept(managed(), pending, acceptance, "chave")).rejects.toThrow();
});

test("F07-CA2 • zero é resposta do laticínio, e vazio não é zero", () => {
  expect(readAccepted("0", pending)).toEqual({ litres: "0" });
  expect(readAccepted("495", pending)).toEqual({ litres: "495" });
  expect(readAccepted("500,000", pending)).toHaveProperty("litres");
  expect(said(readAccepted("  ", pending))).toEqual({
    wrong: "Informe quantos litros foram aceitos. Se nada foi aceito, escreva 0.",
  });
  for (const typed of ["-1", "12.5", "1,2345", "tudo"])
    expect(said(readAccepted(typed, pending)), typed).toEqual({
      wrong: "Escreva só o número, com até três casas depois da vírgula.",
    });
});

test("F07-CA3 • 501 aceitos de 500 retirados não passam, nem por um milésimo", () => {
  for (const typed of ["501", "500,001"])
    expect(said(readAccepted(typed, pending)), typed).toEqual({
      wrong: expect.stringMatching(/^O aceite não passa do que saiu, 500\sL\. .*revise o registro/),
    });
  // A conta é exata também perto do maior volume do contrato.
  const most = { collectedLitres: "999999999999.998" };
  expect(readAccepted("999999999999,998", most)).toHaveProperty("litres");
  expect(readAccepted("999999999999,999", most)).toHaveProperty("wrong");
});

const moment = { changedAt: "2026-06-08T19:36:00.000Z", actor: { id: id(3), alias: "Gestão" } };

test("F07-CA2 • o histórico guarda a diferença e o motivo depois de resolvida", async () => {
  const resolved = {
    ...moment,
    version: 3,
    reason: "mismatch",
    acceptedLitres: "495",
    disputedLitres: "5",
    status: "resolved",
  } as const;
  serve(page([resolved]));
  const { items } = await readChanges(managed(), pending.id, 20);
  expect(items).toEqual([{ ...resolved, id: "3" }]);
  const { what, rest } = tellChange(resolved);
  expect(what).toBe("Resolvida por Gestão");
  expect(rest.join(" ")).toMatch(
    /^Aceito: 495\sL\. Diferença: 5\sL\. Motivo: a contagem não bateu\.$/,
  );
  expect(tellChange({ ...resolved, version: 2, status: "disputed" }).what).toBe(
    "Posta em discussão por Gestão",
  );
});

test("F07-CA2 • sem diferença, o motivo automático não aparece", () => {
  const { rest } = tellChange({
    ...moment,
    version: 2,
    reason: "other",
    acceptedLitres: "500",
    disputedLitres: "0",
    status: "resolved",
  });
  expect(rest).toEqual([expect.stringMatching(/^Aceito: 500\sL\.$/), "Sem diferença."]);
});

test("F07-CA1 • antes do aceite, o histórico não fala de litros aceitos", () => {
  const first = {
    ...moment,
    version: 1,
    reason: null,
    acceptedLitres: null,
    disputedLitres: null,
    status: "pending",
  } as const;
  expect(tellChange(first)).toEqual({ what: "Retirada conferida por Gestão", rest: [] });
  expect(tellChange({ ...first, version: 2, reason: "wrong_quantity" })).toEqual({
    what: "Retirada corrigida por Gestão",
    rest: ["Motivo: a quantidade estava errada."],
  });
});

test("F07-CA1 • Coletas e cada coleta têm endereço, e um endereço torto não abre nada", () => {
  expect(parseRoute("#/coletas")).toEqual({ screen: "collections", collection: null });
  expect(parseRoute(`#/coletas/${id(901)}`)).toEqual({
    screen: "collections",
    collection: id(901),
  });
  for (const hash of ["#/coletas/", "#/coletas/1", `#/coletas/${id(901)}/x`])
    expect(parseRoute(hash), hash).toEqual({ screen: "home" });
});

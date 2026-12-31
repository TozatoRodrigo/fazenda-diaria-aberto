import { afterEach, expect, test, vi } from "vitest";
import {
  editLot,
  fieldsOf,
  isAbsentIn,
  noEdit,
  readEdit,
  replaced,
  type Typed,
  tellBefore,
  tellData,
  tellEdit,
  tellGap,
  tellHeld,
} from "./lot-edit.js";
import type { Lot } from "./lots-api.js";
import { parseRoute } from "./route.js";
import { id, open, reply, said, serve } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

/** 80 sacas livres, com o que se sabe da qualidade e da praça. */
const bags = (quality?: string, market?: string): Lot => ({
  id: id(310),
  version: 3,
  label: "Conilon da serra",
  definition: { product: "coffee", unit: "bag60kg", ...(quality && { quality }) },
  opening: { day: "2026-06-01", quantity: "80", unit: "bag60kg" },
  physical: "80",
  reserved: "0",
  free: "80",
  availableToSell: "80",
  asOf: "2026-06-08T19:35:00.000Z",
  ...(market && { market }),
});
const milk = (market?: string): Lot => ({
  ...bags(undefined, market),
  definition: { product: "milk", unit: "litre" },
});
const typed = (more: Partial<Typed>): Typed => {
  const { sent: _sent, ...blank } = noEdit;
  return { ...blank, ...more };
};

test("F17-CA11 • os dados do lote têm endereço próprio, só com um lote de verdade", () => {
  const place = { screen: "lots", at: { task: "data", lot: id(310) } };
  expect(parseRoute(`#/lotes/${id(310)}/dados`)).toEqual(place);
  expect(parseRoute("#/lotes/abc/dados")).not.toMatchObject({ at: { task: "data" } });
  expect(parseRoute(`#/lotes/${id(310)}/dados/x`)).not.toMatchObject({ at: { task: "data" } });
});

test("F17-CA11 • completar vai sem motivo, com a versão que a pessoa via e sem espaços nas pontas", () => {
  expect(readEdit(typed({ quality: " Tipo A ", market: "Interior do ES" }), bags())).toEqual({
    edit: { expectedVersion: 3, quality: "Tipo A", market: "Interior do ES" },
  });
  // O campo em que ninguém mexeu não vai, e o que ficou igual também não.
  expect(readEdit(typed({ market: "Interior do ES" }), bags("Tipo A"))).toEqual({
    edit: { expectedVersion: 3, market: "Interior do ES" },
  });
  expect(readEdit(typed({ quality: "Tipo A ", market: "Colatina" }), bags("Tipo A"))).toEqual({
    edit: { expectedVersion: 3, market: "Colatina" },
  });
});

test("F17-CA11 • só o café tem qualidade: no leite ela não aparece nem vai", () => {
  expect(fieldsOf(bags())).toEqual(["quality", "market"]);
  expect(fieldsOf(milk())).toEqual(["market"]);
  expect(readEdit(typed({ quality: "Tipo A", market: "Interior do ES" }), milk())).toEqual({
    edit: { expectedVersion: 3, market: "Interior do ES" },
  });
});

test("F17-CA12 • trocar o que já foi informado pede motivo, e completar ao lado não o dispensa", () => {
  const lot = bags(undefined, "Interor do ES");
  const change = typed({ quality: "Tipo A", market: "Interior do ES" });
  expect(replaced(change, lot)).toEqual(["market"]);
  expect(said(readEdit(change, lot))).toEqual({
    wrong: { reason: "Escolha o motivo da correção." },
  });
  expect(readEdit({ ...change, reason: "wrong_text" }, lot)).toEqual({
    edit: {
      expectedVersion: 3,
      quality: "Tipo A",
      market: "Interior do ES",
      reason: "wrong_text",
    },
  });
});

test("F17-CA11 • um motivo escolhido antes não segue com um pedido que só completa", () => {
  expect(readEdit(typed({ market: "Colatina", reason: "other" }), bags("Tipo A"))).toEqual({
    edit: { expectedVersion: 3, market: "Colatina" },
  });
});

test("F17-CA12 • o campo preenchido não volta a ficar em branco", () => {
  const lot = bags("Tipo A", "Interior do ES");
  expect(said(readEdit(typed({ market: "  ", reason: "other" }), lot))).toEqual({
    wrong: { market: "A praça já foi informada e não volta a ficar em branco. Escreva a certa." },
  });
  expect(said(readEdit(typed({ quality: "", reason: "other" }), lot))).toEqual({
    wrong: {
      quality: "A qualidade já foi informada e não volta a ficar em branco. Escreva a certa.",
    },
  });
});

test("F17-CA12 • sem nada novo nada vai, e o aviso cai no campo que falta", () => {
  const nothing = "Nada mudou ainda. Escreva o que falta ou corrija o que está errado.";
  expect(said(readEdit(typed({}), bags("Tipo A")))).toEqual({ wrong: { market: nothing } });
  expect(said(readEdit(typed({}), bags("Tipo A", "Colatina")))).toEqual({
    wrong: { quality: nothing },
  });
  expect(said(readEdit(typed({ market: "   " }), milk()))).toEqual({ wrong: { market: nothing } });
});

test("F17-CA12 • o texto cabe em 80 letras, contadas como a pessoa conta, e sem símbolo recusado", () => {
  const lot = bags("Tipo A");
  const edge = "🌱".repeat(80);
  expect(readEdit(typed({ market: edge }), lot)).toEqual({
    edit: { expectedVersion: 3, market: edge },
  });
  expect(said(readEdit(typed({ market: `${edge}a` }), lot))).toEqual({
    wrong: { market: "Use até 80 letras. Agora são 81." },
  });
  expect(said(readEdit(typed({ market: "a\0b" }), lot))).toEqual({
    wrong: { market: "Há um símbolo que o sistema não aceita. Escreva sem ele." },
  });
});

test("F17-CA13 • o pedido leva a chave da intenção, e a recusa volta com o código do contrato", async () => {
  const receipt = { id: id(310), version: 4, receivedAt: "2026-06-08T19:35:00.000Z" };
  const calls = serve(reply(200, receipt), reply(409, { code: "VERSION_CONFLICT" }));
  const { farm } = open();
  const edit = { expectedVersion: 3, market: "Interior do ES" };
  await editLot(farm, id(310), edit, id(900));
  await expect(editLot(farm, id(310), edit, id(901))).rejects.toMatchObject({
    rule: "VERSION_CONFLICT",
  });
  expect(calls.map(({ path }) => path)).toEqual(Array(2).fill(`/api/lots/${id(310)}/corrections`));
  expect(JSON.parse(String(calls[0]?.init.body))).toEqual(edit);
  expect(calls[0]?.init.headers).toMatchObject({ "Idempotency-Key": id(900) });
});

test("F17-CA11 e CA12 • o caminho da ficha diz o que falta e o que dá para corrigir", () => {
  const links: [Lot, string][] = [
    [bags(), "Informar a qualidade e a praça"],
    [bags("Tipo A"), "Informar a praça ou corrigir a qualidade"],
    [bags(undefined, "Colatina"), "Informar a qualidade ou corrigir a praça"],
    [bags("Tipo A", "Colatina"), "Corrigir a qualidade ou a praça"],
    [milk(), "Informar a praça"],
    [milk("Colatina"), "Corrigir a praça"],
  ];
  for (const [lot, told] of links) expect(tellEdit(lot)).toBe(told);
});

test("F17-CA11 • a conta que não saiu leva ao lote só quando é a praça ou a qualidade dele", () => {
  expect(tellGap(bags(), ["quality", "market"])).toBe("Informar a qualidade e a praça no lote");
  expect(tellGap(bags("Tipo A"), ["quality", "market"])).toBe("Informar a praça no lote");
  expect(tellGap(bags("Tipo A", "Colatina"), ["market"])).toBe("Conferir a praça do lote");
  expect(tellGap(bags("Tipo A", "Colatina"), ["validity"])).toBeNull();
  // A qualidade do leite vem da análise, e não do lote.
  expect(tellGap(milk("Colatina"), ["quality"])).toBeNull();
  expect(isAbsentIn(bags("Tipo A"), "market")).toBe(true);
  expect(isAbsentIn(bags("Tipo A"), "quality")).toBe(false);
  expect(isAbsentIn(milk("Colatina"), "quality")).toBe(false);
});

test("F17-CA12 • as palavras mostram o valor de antes, o de agora e a espera pela venda", () => {
  const lot = bags("Tipo A", "Interor do ES");
  expect(tellBefore(["market"], lot)).toBe("A praça era “Interor do ES”.");
  expect(tellData(lot)).toBe("A qualidade é “Tipo A”. A praça é “Interor do ES”.");
  expect(tellData(milk("Colatina"))).toBe("A praça é “Colatina”.");
  expect(tellHeld(lot)).toBe(
    "A qualidade e a praça só mudam depois da entrega ou do encerramento da venda.",
  );
  expect(tellHeld(bags("Tipo A"))).toBe(
    "A qualidade só muda depois da entrega ou do encerramento da venda.",
  );
});

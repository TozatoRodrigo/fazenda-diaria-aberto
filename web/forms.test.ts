import { expect, test } from "vitest";
import { createForms } from "./forms.js";

const place = "#/lotes/novo";
const blank = { label: "", unit: null as string | null, amounts: {} as Record<string, string> };
/** O mesmo formulário, como outra visita à tela o encontra. */
const start = () => {
  const forms = createForms();
  return { forms, visit: () => forms.form(place, blank) };
};
const label = (label: string) => (before: typeof blank) => ({ ...before, label });

test("F04 CA4 • o que foi escrito e a chave esperam a pessoa voltar, até o servidor confirmar", () => {
  const { forms, visit } = start();
  const first = visit();
  first.write(label("Tanque 3"));
  const key = first.start();
  expect(key).toBeTruthy();
  expect(first.start()).toBeNull();
  first.settle(key ?? "", "NO_ANSWER");
  first.leave();

  const second = visit();
  expect(second.read()).toMatchObject({ fields: { label: "Tanque 3" }, refusal: "NO_ANSWER" });
  expect(forms.pending()).toBe(place);
  expect(second.start()).toBe(key);
  second.settle(key ?? "", null);
  // Confirmado, nada se perde ao sair, e a próxima visita começa em branco com outra chave.
  expect(forms.pending()).toBeNull();
  second.leave();
  const third = visit();
  expect(third.read()).toMatchObject({ fields: blank, key: "", refusal: null });
  expect(third.start()).not.toBe(key);
});

test("F04 CA4 • quem sai com o envio a caminho acha a tela em branco, e tudo volta se ele for recusado", () => {
  const { visit } = start();
  const first = visit();
  first.write(label("Tanque 3"));
  const key = first.start() ?? "";
  first.leave();
  expect(visit().read().fields).toEqual(blank);
  first.settle(key, "UNAVAILABLE");
  expect(visit().read()).toMatchObject({
    fields: { label: "Tanque 3" },
    key,
    busy: false,
    refusal: "UNAVAILABLE",
  });

  // O que a pessoa já começou no lugar não é trocado pelo de antes.
  const again = visit().start() ?? "";
  expect(again).toBe(key);
  visit().leave();
  visit().write(label("Tanque 4"));
  first.settle(again, "NO_ANSWER");
  expect(visit().read()).toMatchObject({ fields: { label: "Tanque 4" }, key: "", refusal: null });
});

test("F04 CA4 • a confirmação de um envio não solta a chave do outro", () => {
  const { visit } = start();
  visit().write(label("Tanque 3"));
  const first = visit().start() ?? "";
  visit().leave();
  visit().write(label("Tanque 4"));
  const second = visit().start() ?? "";
  visit().settle(first, null);
  expect(visit().read()).toMatchObject({ fields: { label: "Tanque 4" }, key: second, busy: true });
});

test("F04 CA4 • só a falta de resposta continua dita depois de sair, e a chave já usada não volta", () => {
  for (const [refusal, told, kept] of [
    ["NO_ANSWER", "NO_ANSWER", "Tanque 3"],
    ["UNAVAILABLE", null, "Tanque 3"],
    ["KEY_CONFLICT", null, ""],
  ] as const) {
    const { visit } = start();
    visit().write(label("Tanque 3"));
    visit().settle(visit().start() ?? "", refusal);
    expect(visit().read().refusal).toBe(refusal);
    visit().leave();
    expect(visit().read()).toMatchObject({ fields: { label: kept }, refusal: told });
  }
  // O acesso que venceu no meio do envio não vira recusa dos campos.
  const { visit } = start();
  visit().write(label("Tanque 3"));
  const key = visit().start() ?? "";
  visit().leave();
  visit().settle(key, "UNAUTHENTICATED");
  expect(visit().read()).toMatchObject({ fields: { label: "Tanque 3" }, refusal: null, key });
});

test("F04 CA4 • quando outra pessoa entra, nada fica, nem o que ainda estava a caminho", () => {
  const { forms, visit } = start();
  visit().write(label("Tanque 3"));
  const key = visit().start() ?? "";
  visit().leave();
  visit().write(label("Tanque 4"));
  forms.search.put({ typed: { word: "porteira", day: "" }, asked: { word: "porteira" } });
  forms.clear();
  visit().settle(key, "NO_ANSWER");
  expect(visit().read().fields).toEqual(blank);
  expect(forms.pending()).toBeNull();
  expect(forms.search.read()).toEqual({ typed: { word: "", day: "" }, asked: {} });
});

test("F04 CA4 • só conta como por salvar o que a pessoa pôs nos campos", () => {
  const { forms, visit } = start();
  expect(forms.pending()).toBeNull();
  visit().write(label("  "));
  visit().write((before) => ({ ...before, amounts: { litre: "" } }));
  expect(forms.pending()).toBeNull();
  visit().write((before) => ({ ...before, amounts: { litre: "0" } }));
  expect(forms.pending()).toBe(place);
  visit().write((before) => ({ ...before, amounts: {}, unit: "litre" }));
  expect(forms.pending()).toBe(place);
});

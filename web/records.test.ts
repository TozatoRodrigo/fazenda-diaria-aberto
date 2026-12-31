import { expect, test } from "vitest";
import type { Entry, Lost } from "./queue.js";
import { countGone, explain, explainWork, lostWork } from "./records.js";
import { countKept } from "./work-summary.js";

const kept = (...kinds: Entry["kind"][]) => kinds.map((kind) => ({ kind }));

test.each([
  [kept("note"), "1 anotação"],
  [kept("note", "note"), "2 anotações"],
  [kept("work"), "1 lançamento"],
  [kept("work", "work"), "2 lançamentos"],
  [kept("work", "note", "work"), "1 anotação e 2 lançamentos"],
  // O formato de um aplicativo mais novo não diz o que é.
  [kept("work", null), "2 registros"],
  [kept(null), "1 registro"],
])("F05-CA2 • Meus registros conta cada tipo com o próprio nome: %j", (entries, told) => {
  expect(countKept(entries)).toBe(told);
});

test("F05-CA2 • o que sumiu do aparelho é dito com o nome e o gênero de cada tipo", () => {
  const occurredAt = "2026-06-08T19:35:00.000Z";
  const note = { content: { text: "Porteira aberta.", occurredAt } };
  const work: Pick<Lost, "content"> = {
    content: {
      occurredAt,
      day: "2026-06-08",
      place: null,
      operation: {
        kind: "milk_production",
        lotId: null,
        quantity: "520",
        unit: "litre",
        measurement: { mode: "day" },
      },
    },
  };
  expect(countGone([note])).toBe("1 anotação não está mais guardada aqui");
  expect(countGone([note, note])).toBe("2 anotações não estão mais guardadas aqui");
  expect(countGone([work])).toBe("1 lançamento não está mais guardado aqui");
  expect(countGone([work, work])).toBe("2 lançamentos não estão mais guardados aqui");
  expect(countGone([work, note])).toBe("1 anotação e 1 lançamento não estão mais guardados aqui");
});

test("F05-CA2 • o lançamento recusado diz o motivo que se conhece, sem culpar a pessoa", () => {
  const refused = { status: "refused", own: true } as const;
  for (const reason of ["INVALID_DESTINATION", "NOT_FOUND"] as const)
    expect(explainWork({ ...refused, reason })).toMatchObject({
      title: "O lançamento não foi aceito",
      text: "Não foi possível confirmar o destino. Ele continua guardado aqui.",
    });
  // Serve ao dia escolhido e à hora do aparelho: o servidor recusa os dois com o mesmo código.
  expect(explainWork({ ...refused, reason: "FUTURE_DAY" })).toMatchObject({
    title: "O lançamento não foi aceito",
    text: "A data dele ainda não chegou na fazenda. Confira a data e a hora do aparelho. Ele continua guardado aqui.",
  });
  // Depois de reabrir, o motivo não existe mais: ele não vai ao disco.
  expect(explainWork({ ...refused, reason: null })).toMatchObject({
    title: "O lançamento não foi aceito",
    text: "Ele continua guardado aqui. Toque em Enviar agora para tentar de novo.",
  });
});

test("F05-CA2 • lançamento não é chamado de anotação nem manda conferir no Diário", () => {
  const situations = (["waiting", "unconfirmed", "refused", "unknown", "unreadable"] as const)
    .flatMap((status) => [true, false].map((own) => ({ status, own, reason: null })))
    .map((entry) => ({ work: explainWork(entry), note: explain(entry) }));
  for (const { work, note } of situations) {
    expect(`${work.title} ${work.text}`).not.toMatch(/Diário|anotação|\bEla\b/);
    // As duas filas têm os mesmos estados, com o mesmo desenho.
    expect(work.icon).toBe(note.icon);
  }
  expect(`${lostWork().title} ${lostWork().text}`).not.toMatch(/Diário|anotação|\bEla\b/);
});

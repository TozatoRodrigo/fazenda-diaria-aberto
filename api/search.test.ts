import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";
import { transaction } from "./database.js";
import * as f02 from "./migrations/003_f02.js";
import * as f02Prepared from "./migrations/024_f02_prepared.js";
import { migrate } from "./migrations.js";

type NotePage = components["schemas"]["NotePage"];

const nothing = { items: [], nextCursor: null, total: 0 };
const invalid = { code: "INVALID_INPUT" };

let farm: Awaited<ReturnType<typeof openFarm>>;
beforeAll(async () => {
  farm = await openFarm(isolatedConfig(12));
});
afterAll(() => farm?.close());
beforeEach(() => farm.reset());

const people = () => ({
  lia: farm.signedIn("lia").browser,
  beto: farm.signedIn("beto").browser,
  manager: farm.signedIn("gestao").browser,
});

async function find(reader: Browser, body: object) {
  const response = await reader.search(body);
  expect([body, response.statusCode]).toEqual([body, 200]);
  return response.json<NotePage>();
}

async function expectInvalid(reader: Browser, body: object) {
  const refused = await reader.search(body);
  expect([body, refused.statusCode, refused.json()]).toEqual([body, 400, invalid]);
}

// O relógio do servidor marca a chegada. Para fixá-la, o teste a troca depois de gravar pela API.
async function add(author: Browser, text: string, occurredAt?: string, receivedAt?: string) {
  const created = await author.addNote(text, undefined, occurredAt);
  expect(created.statusCode).toBe(201);
  const { id } = created.json<{ id: string }>();
  if (receivedAt) {
    await farm.db.pool.query("UPDATE notes SET received_at = $1 WHERE id = $2", [receivedAt, id]);
  }
  return id;
}

// 51 notas de Lia com a palavra, várias no mesmo instante para o desempate pesar.
async function addGates() {
  await farm.db.pool.query(
    `INSERT INTO notes (author_id, occurred_at, text)
     SELECT $1, timestamptz '2026-06-08T12:00:00Z' + g % 5 * interval '1 minute', 'Porteira ' || g
     FROM generate_series(1, 51) g`,
    [farm.signedIn("lia").session.person.id],
  );
}

test("F02 CA1 • palavra, dia e os dois juntos, cada pessoa dentro do que pode ler", async () => {
  const { lia, beto, manager } = people();
  const gate = "A porteira do pasto 3 não está fechando direito.";
  const id = await add(lia, gate, "2026-06-08T16:35:00-03:00", "2026-06-08T16:42:00-03:00");
  await add(lia, "Porteira do curral consertada", "2026-06-07T09:00:00-03:00");
  await add(beto, "Pintar a PORTEIRA", "2026-06-09T09:00:00-03:00");
  await add(beto, "Porteiras novas na cidade", "2026-06-10T09:00:00-03:00");
  const day = "2026-06-08";
  const totals = async (reader: Browser) => {
    const pages = [
      await find(reader, { word: "PORTEIRA" }),
      await find(reader, { day }),
      await find(reader, { word: "PORTEIRA", day }),
    ];
    for (const page of pages) expect(page.items).toHaveLength(page.total);
    return pages.map((page) => page.total);
  };
  expect(await totals(manager)).toEqual([3, 1, 1]);
  expect(await totals(lia)).toEqual([2, 1, 1]);
  expect(await totals(beto)).toEqual([1, 0, 0]);
  expect(await find(manager, { word: "porteira", day })).toEqual({
    items: [
      {
        id,
        version: 1,
        author: farm.signedIn("lia").session.person,
        occurredAt: "2026-06-08T19:35:00.000Z",
        receivedAt: "2026-06-08T19:42:00.000Z",
        text: gate,
      },
    ],
    nextCursor: null,
    total: 1,
  });
  const recent = await find(manager, {});
  expect(recent.items.map((note) => note.occurredAt.slice(8, 10))).toEqual([
    "10",
    "09",
    "08",
    "07",
  ]);
  expect(await find(manager, { word: "trator" })).toEqual(nothing);
});

test("F02 CA1 • grafias Unicode equivalentes são a mesma palavra", async () => {
  const { lia } = people();
  const composed = "Secar o café: AÇÃO já";
  const forms = [composed, composed.normalize("NFD")];
  expect(new Set(forms).size).toBe(2);
  for (const text of forms) await add(lia, text);
  for (const word of ["café", "CAFÉ", "ação", "Ação", "JÁ"]) {
    for (const form of ["NFC", "NFD"]) {
      const page = await find(lia, { word: word.normalize(form) });
      expect([word, form, page.total]).toEqual([word, form, 2]);
      expect(page.items.map((note) => note.text).sort()).toEqual([...forms].sort());
    }
  }
  for (const word of ["cafe", "acao", "ja", "ca", "fé"]) {
    expect([word, await find(lia, { word })]).toEqual([word, nothing]);
  }
  // Aqui a minúscula tem forma composta e a maiúscula não: a ordem entre as duas trocas importa.
  await add(lia, "J\u030cx");
  for (const word of ["J\u030cx", "\u01f0x", "j\u030cx"]) {
    expect([word, (await find(lia, { word })).total]).toEqual([word, 1]);
  }
});

test("F02 CA2 • a nota que chegou no dia seguinte aparece no dia do fato, intacta", async () => {
  const { lia, manager } = people();
  const text =
    "Consertar a porteira do pasto 3\n<b>Orçamento</b> de R$ 80 [ver](https://exemplo.invalid)";
  const id = await add(lia, text, "2026-06-08T17:20:00-03:00", "2026-06-09T07:10:00-03:00");
  const otherDevice = farm.browser();
  await otherDevice.signIn("lia");
  for (const reader of [lia, otherDevice, manager]) {
    const page = await find(reader, { word: "porteira", day: "2026-06-08" });
    expect(page).toMatchObject({ total: 1, nextCursor: null });
    expect(page.items).toEqual([
      {
        id,
        version: 1,
        author: farm.signedIn("lia").session.person,
        occurredAt: "2026-06-08T20:20:00.000Z",
        receivedAt: "2026-06-09T10:10:00.000Z",
        text,
      },
    ]);
    expect((await reader.send("GET", `/api/notes/${id}`)).json()).toEqual(page.items[0]);
    expect(await find(reader, { word: "porteira", day: "2026-06-09" })).toEqual(nothing);
    expect(await find(reader, { day: "2026-06-09" })).toEqual(nothing);
  }
});

test("F02 CA4 • 51 notas em duas páginas, sem repetir nem pular, também em pedidos juntos", async () => {
  const { lia, beto } = people();
  await addGates();
  await add(beto, "Porteira de Beto");
  await add(lia, "Sal no cocho");
  const filters = { word: "porteira", day: "2026-06-08", limit: 50 };
  const [first, ...repeated] = await Promise.all([1, 2, 3, 4].map(() => find(lia, filters)));
  if (!first) throw new Error("Página ausente.");
  for (const again of repeated) expect(again).toEqual(first);
  expect([first.items.length, first.total]).toEqual([50, 51]);
  const next = { ...filters, cursor: first.nextCursor };
  const [second, twice] = await Promise.all([find(lia, next), find(lia, next)]);
  expect(twice).toEqual(second);
  expect([second.items.length, second.total, second.nextCursor]).toEqual([1, 51, null]);
  const all = [...first.items, ...second.items];
  expect(new Set(all.map((note) => note.id)).size).toBe(51);
  const order = all.map((note) => `${note.occurredAt} ${note.id}`);
  expect(order).toEqual([...order].sort().reverse());
  expect(all.every((note) => note.text.startsWith("Porteira "))).toBe(true);
});

test("F02 CA4 • dia ou palavra inválida é recusada sem consultar notas", async () => {
  const { lia } = people();
  await add(lia, "Porteira");
  const query = vi.spyOn(farm.db.pool, "query");
  try {
    for (const day of [
      "2026-02-30",
      "2026-13-01",
      "2026-6-8",
      "08/06/2026",
      "0000-06-08",
      "2026-06-08T00:00:00Z",
      "",
      null,
      20260608,
    ]) {
      await expectInvalid(lia, { word: "porteira", day });
    }
    for (const word of ["", " \n", "a\0", "\ud800", null, 3, ["porteira"]]) {
      await expectInvalid(lia, { word });
    }
    await expectInvalid(lia, { word: "porteira", author: "beto" });
    expect(query.mock.calls.filter(([sql]) => String(sql).includes("notes"))).toEqual([]);
  } finally {
    query.mockRestore();
  }
  expect((await find(lia, { word: "porteira", day: "2026-06-08" })).total).toBe(1);
});

test("F02 CA5 • outro funcionário não encontra nem percebe a nota de Lia", async () => {
  const { lia, beto } = people();
  const id = await add(lia, "Porteira do pasto 3");
  const day = "2026-06-08";
  for (const body of [{ word: "porteira" }, { day }, { word: "porteira", day }, {}, { limit: 1 }]) {
    expect([body, await find(beto, body)]).toEqual([body, nothing]);
  }
  const present = await beto.search({ word: "porteira" });
  const absent = await beto.search({ word: "inexistente" });
  expect(present.body).toBe(absent.body);
  const hidden = await beto.send("GET", `/api/notes/${id}`);
  const missing = await beto.send("GET", `/api/notes/${randomUUID()}`);
  expect([hidden.statusCode, hidden.body]).toEqual([404, '{"code":"NOT_FOUND"}']);
  expect([missing.statusCode, missing.body]).toEqual([404, hidden.body]);
  // A mesma aba, depois da troca de conta.
  await lia.signIn("beto");
  expect(await find(lia, { word: "porteira" })).toEqual(nothing);
  expect((await lia.send("GET", `/api/notes/${id}`)).statusCode).toBe(404);
});

test("F02 CA5 • a busca exige sessão e CSRF, e o termo não sai em registro, erro nem endereço", async () => {
  const { lia } = people();
  const word = "porteira";
  await add(lia, "Porteira do pasto 3");
  const outputs = (["info", "error", "warn", "log"] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
  try {
    const visitor = await farm.browser().search({ word });
    const forged = await lia.send("POST", "/api/notes/search", {
      body: { word },
      headers: { "x-csrf-token": "x" },
    });
    const refused = await lia.search({ word, day: "2026-02-30" });
    const byAddress = await lia.send("GET", `/api/notes/search?word=${word}`);
    await farm.db.pool.query("ALTER FUNCTION note_words(text) RENAME TO note_words_away");
    const broken = await lia
      .search({ word })
      .finally(() =>
        farm.db.pool.query("ALTER FUNCTION note_words_away(text) RENAME TO note_words"),
      );
    const answers = [visitor, forged, refused, byAddress, broken];
    expect(answers.map((answer) => [answer.statusCode, answer.json()])).toEqual([
      [401, { code: "UNAUTHENTICATED" }],
      [403, { code: "FORBIDDEN" }],
      [400, invalid],
      [404, { code: "NOT_FOUND" }],
      [500, { code: "INTERNAL_ERROR" }],
    ]);
    const found = await lia.search({ word });
    expect(found.json<NotePage>().total).toBe(1);
    for (const answer of [...answers, found]) {
      expect(JSON.stringify(answer.headers).toLowerCase()).not.toContain(word);
    }
    await vi.waitFor(() => expect(outputs[0]).toHaveBeenCalledTimes(6));
    for (const [line] of outputs.flatMap((output) => output.mock.calls)) {
      expect(JSON.parse(line)).toEqual({
        requestId: expect.any(String),
        status: expect.any(Number),
      });
    }
  } finally {
    for (const output of outputs) output.mockRestore();
  }
});

test("F02 CA7 • o cursor só serve à mesma pessoa e aos mesmos filtros", async () => {
  const { lia, beto, manager } = people();
  await addGates();
  await add(lia, "Porteira fora do dia", "2026-06-01T09:00:00-03:00");
  const word = "porteira";
  const day = "2026-06-08";
  expect(await find(beto, { word, limit: 50 })).toEqual(nothing);
  for (const body of [{}, { word }, { day }, { word, day }]) {
    const { nextCursor: cursor } = await find(lia, { ...body, limit: 50 });
    // No cursor só vai a posição do último item, e o termo entra apenas na assinatura.
    const [position = ""] = String(cursor).split(".");
    expect(Buffer.from(position, "base64url").toString()).toMatch(/^[\d-]+T[\d:.]+Z [\da-f-]{36}$/);
    expect((await find(lia, { ...body, cursor, limit: 50 })).items.length).toBeGreaterThan(0);
    await expectInvalid(beto, { ...body, cursor });
    await expectInvalid(manager, { ...body, cursor });
    for (const other of [
      {},
      { word },
      { day },
      { word, day },
      { word: "cerca", day },
      { word, day: "2026-06-01" },
      { word: day },
    ]) {
      if (JSON.stringify(other) !== JSON.stringify(body)) {
        await expectInvalid(lia, { ...other, cursor });
      }
    }
  }
  for (const limit of [51, 0, -1, 1.5, "50"]) await expectInvalid(lia, { word, limit });
});

test("F02 CA8 • café às 23h58 vale no dia do fato, com acento e sem eco do termo longo", async () => {
  const { lia } = people();
  await add(lia, "Virar o café no terreiro", "2026-06-09T02:58:00Z", "2026-06-09T03:03:00Z");
  const day = "2026-06-08";
  expect(await find(lia, { word: "CAFÉ", day })).toMatchObject({
    total: 1,
    items: [{ occurredAt: "2026-06-09T02:58:00.000Z", receivedAt: "2026-06-09T03:03:00.000Z" }],
  });
  for (const body of [
    { word: "cafe", day },
    { word: "cafe" },
    { word: "CAFÉ", day: "2026-06-09" },
    { day: "2026-06-09" },
  ]) {
    expect([body, await find(lia, body)]).toEqual([body, nothing]);
  }
  const long = await lia.search({ word: "q".repeat(101) });
  expect([long.statusCode, long.body]).toEqual([400, '{"code":"INVALID_INPUT"}']);
  // O limite conta caracteres, não bytes.
  await add(lia, `Marca ${"𠀀".repeat(100)}`);
  expect((await find(lia, { word: "𠀀".repeat(100) })).total).toBe(1);
  await expectInvalid(lia, { word: "𠀀".repeat(101) });
});

test("F02 CA8 • o dia vai do início dele ao início do seguinte na fazenda", async () => {
  const { lia } = people();
  const facts = [
    ["2026-06-08T02:59:59.999Z", "2026-06-07"],
    ["2026-06-08T03:00:00.000Z", "2026-06-08"],
    ["2026-06-09T02:59:59.999Z", "2026-06-08"],
    ["2026-06-09T03:00:00.000Z", "2026-06-09"],
    // Fim e início do horário de verão de 2018: um dia de 25 horas e outro de 23.
    ["2018-02-17T01:59:59.999Z", "2018-02-16"],
    ["2018-02-17T02:00:00.000Z", "2018-02-17"],
    ["2018-02-18T02:59:59.999Z", "2018-02-17"],
    ["2018-02-18T03:00:00.000Z", "2018-02-18"],
    ["2018-11-04T02:59:59.999Z", "2018-11-03"],
    ["2018-11-04T03:00:00.000Z", "2018-11-04"],
    ["2018-11-05T01:59:59.999Z", "2018-11-04"],
    ["2018-11-05T02:00:00.000Z", "2018-11-05"],
    ["9999-12-31T23:59:59.999Z", "9999-12-31"],
  ] as const;
  for (const [occurredAt] of facts) await add(lia, "Fato", occurredAt);
  for (const day of new Set(facts.map(([, day]) => day))) {
    const { items } = await find(lia, { day });
    const expected = facts.filter((fact) => fact[1] === day).map(([occurredAt]) => occurredAt);
    expect([day, items.map((note) => note.occurredAt).sort()]).toEqual([day, expected]);
  }
  expect(await find(lia, { day: "0001-01-01" })).toEqual(nothing);
});

test("F02 CA9 • ao trocar a gestão por Beto, a sessão antiga e a continuação deixam de valer", async () => {
  await addGates();
  const { browser: shared, session } = farm.signedIn("gestao");
  const oldTab = farm.signedIn("gestao").browser;
  const filter = { word: "porteira", limit: 50 };
  const first = await find(shared, filter);
  expect([first.items.length, first.total]).toEqual([50, 51]);
  const next = { ...filter, cursor: first.nextCursor };
  expect((await find(shared, next)).items).toHaveLength(1);
  expect((await shared.send("POST", "/api/session/logout")).statusCode).toBe(200);
  expect((await shared.signIn("beto")).deviceId).toBe(session.deviceId);
  expect(await find(shared, filter)).toEqual(nothing);
  await expectInvalid(shared, next);
  for (const stale of [
    await oldTab.search(next),
    await oldTab.send("GET", `/api/notes/${first.items[0]?.id}`),
  ]) {
    expect([stale.statusCode, stale.json()]).toEqual([401, { code: "UNAUTHENTICATED" }]);
  }
  const mixed = await shared.send("POST", "/api/notes/search", {
    body: filter,
    headers: { "x-csrf-token": session.csrf },
  });
  expect([mixed.statusCode, mixed.json()]).toEqual([403, { code: "FORBIDDEN" }]);
});

test("F02 busca • pontuação separa palavras e nenhum sinal vira operador ou curinga", async () => {
  const { lia } = people();
  const notes = {
    a: "Porteira/pasto-3 e curral_2, 50% pronto",
    b: `D'água no "cocho" & barro | lama \\ fim`,
    c: "Escrever para campo@exemplo.invalid ou https://exemplo.invalid/lista?item=sal",
    d: "Marcou -12 graus e +7, lote 1e5 e 0x1f",
    e: "***",
  };
  for (const text of Object.values(notes)) await add(lia, text);
  const cases: Record<string, string> = {
    porteira: "a",
    pasto: "a",
    "3": "a",
    " pasto\n3 ": "a",
    "PASTO-3": "a",
    "porteira/pasto-3": "a",
    curral: "a",
    curral_2: "a",
    "50%": "a",
    "50": "a",
    "porteira:*": "a",
    "d'água": "b",
    água: "b",
    '"cocho"': "b",
    "cocho & barro": "b",
    "!barro": "b",
    "barro <-> lama": "b",
    "\\fim": "b",
    campo: "c",
    "campo@exemplo.invalid": "c",
    exemplo: "c",
    lista: "c",
    sal: "c",
    "12": "d",
    "-12": "d",
    "7": "d",
    "1e5": "d",
    "0x1f": "d",
    // Mais de uma palavra vale só na mesma sequência.
    "porteira 3": "",
    "pasto porteira": "",
    "lama & barro": "",
    "barro | sal": "",
    "barro <2> lama": "",
    "past 3": "",
    "asto 3": "",
    porteir: "",
    "porteir%": "",
    porteir_: "",
    "porteir:*": "",
    "porteir*": "",
    "p%a": "",
    "1e": "",
    "1": "",
    agua: "",
    "'; DROP TABLE notes; --": "",
    // Sem letra nem número não há o que achar, nem na nota igual.
    "***": "",
    "%": "",
    _: "",
    "&": "",
    "|": "",
    "!": "",
    ":*": "",
    "'": "",
    '"': "",
    "\\": "",
    ".*": "",
    "☕": "",
  };
  for (const [word, expected] of Object.entries(cases)) {
    const { items, total } = await find(lia, { word });
    const found = Object.entries(notes)
      .filter(([, text]) => items.some((note) => note.text === text))
      .map(([name]) => name)
      .join("");
    expect([word, found, total]).toEqual([word, expected, expected.length]);
  }
  expect((await find(lia, {})).total).toBe(5);
});

test("F02 busca • nenhuma nota válida deixa de ser gravada por causa do índice", async () => {
  const { lia } = people();
  // Letras distintas de 3 bytes evitam que a compressão esconda o limite do índice.
  const letters = (size: number) =>
    Array.from({ length: size }, (_, index) =>
      String.fromCodePoint(0x4e00 + ((index * 7919) % 20_000)),
    ).join("");
  const texts = [
    letters(8000),
    `${letters(682)} ração`,
    `${letters(683)} ração`,
    "a".repeat(8000),
    "𠀀".repeat(8000),
    // Cresce ao ser composto: três caracteres no lugar de um.
    "\u{1d160}".repeat(8000),
    ...[2046, 2047, 2048].map((size) => `${"b".repeat(size)} sal`),
    // Muitas palavras diferentes, e uma palavra repetida além das posições que o PostgreSQL guarda.
    Array.from({ length: 1600 }, (_, index) => (46656 + index).toString(36)).join(" "),
    `${"7 ".repeat(3000)}cerca 7`,
  ];
  for (const text of texts) {
    const id = await add(lia, text);
    expect((await lia.send("GET", `/api/notes/${id}`)).json()).toMatchObject({ text });
  }
  expect((await find(lia, {})).total).toBe(texts.length);
  expect((await find(lia, { word: "sal" })).total).toBe(3);
  expect((await find(lia, { word: "ração" })).total).toBe(2);
  expect((await find(lia, { word: "CERCA 7" })).total).toBe(1);
});

test("F02 003 • desfaz só o que criou, indexa as notas que já existiam e a busca usa os índices", async () => {
  const { lia, manager } = people();
  const { pool } = farm.db;
  const objects = async () => {
    const { rows } = await pool.query<{ name: string }>(
      `SELECT relname::text AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace
       UNION ALL SELECT proname::text FROM pg_proc WHERE pronamespace = 'public'::regnamespace`,
    );
    return rows.map((row) => row.name).sort();
  };
  const before = await objects();
  await add(lia, "Porteira velha");
  await pool.query(f02Prepared.down);
  await pool.query(f02.down);
  const created = ["note_words", "notes_words"];
  expect(await objects()).toEqual(before.filter((name) => !created.includes(name)));
  await pool.query(
    `INSERT INTO notes (author_id, occurred_at, text)
     SELECT id, timestamptz '2026-06-08T12:00:00Z' - g * interval '1 hour', 'Sal no cocho ' || g
     FROM users, generate_series(1, 1500) g WHERE identifier <> 'gestao'`,
  );
  await pool.query(f02.up);
  await pool.query(f02Prepared.up);
  expect(await objects()).toEqual(before);
  await pool.query("ANALYZE notes");

  // O plano é o da consulta que a API enviou, com os mesmos valores.
  const plan = async (reader: Browser, body: object, total: number) => {
    const query = vi.spyOn(pool, "query");
    const calls = query.mock.calls as unknown as [string, unknown[]][];
    expect((await find(reader, body)).total).toBe(total);
    const [sql, values] = calls.find(([text]) => text.includes("FROM notes n")) ?? ["", []];
    query.mockRestore();
    const { rows } = await pool.query(`EXPLAIN ${sql}`, values);
    return rows.map((row) => row["QUERY PLAN"]).join("\n");
  };
  for (const [reader, body, total, index] of [
    [manager, { word: "PORTEIRA" }, 1, "notes_words"],
    [lia, { word: "porteira velha" }, 1, "notes_words"],
    [manager, { day: "2026-06-01" }, 48, "notes_recent"],
    [lia, { day: "2026-06-01" }, 24, "notes_author_recent"],
  ] as const) {
    const text = await plan(reader, body, total);
    expect([body, text]).toEqual([body, expect.stringContaining(` ${index} `)]);
    expect([body, text]).toEqual([body, expect.not.stringContaining("Seq Scan on notes")]);
  }
});

// Texto perto do maior que cabe numa anotação longa. Em blocos: cada gravação tem 3 segundos no banco.
const long = "Porteira aberta no pasto de cima, gado conferido e cerca nova. "
  .repeat(80)
  .slice(0, 5000);
async function addMany(total: number, text: string, block: number) {
  const { id } = farm.signedIn("beto").session.person;
  for (let from = 1; from <= total; from += block) {
    await farm.db.pool.query(
      `INSERT INTO notes (author_id, occurred_at, text)
       SELECT $1, timestamptz '2020-01-01' + g * interval '2 hours', $2 FROM generate_series($3::int, $4::int) g`,
      [id, text, from, Math.min(total, from + block - 1)],
    );
  }
  await farm.db.pool.query("ANALYZE notes");
}

test("F02-SI2 • 300 notas de 5.000 letras com a palavra: total certo em menos de 1 s", async () => {
  await addMany(300, long, 25);
  for (const reader of [people().beto, people().manager]) {
    const start = performance.now();
    const page = await find(reader, { word: "porteira" });
    expect(performance.now() - start).toBeLessThan(1000);
    expect([page.total, page.items.length]).toEqual([300, 20]);
  }
}, 60_000);

test("F02-SI2 • 20.000 notas curtas com a palavra respondem com o total certo", async () => {
  await addMany(
    20_000,
    "Porteira aberta no pasto de cima, gado conferido e cerca com arame novo, 2 fios.",
    1000,
  );
  const page = await find(people().beto, { word: "porteira" });
  expect([page.total, page.items.length]).toEqual([20_000, 20]);
}, 60_000);

test("F02-SI2 • buscas presas de uma pessoa deixam banco para as outras, e o excesso é recusado na hora", async () => {
  const { beto, lia } = people();
  await add(beto, "Porteira");
  // A tabela travada segura toda busca de notas pelo tempo que o teste quiser.
  const holder = await farm.db.pool.connect();
  let open = 0;
  let searches: Promise<number>[] = [];
  try {
    await holder.query("BEGIN; LOCK TABLE notes");
    searches = Array.from({ length: 20 }, async () => {
      open++;
      const { statusCode } = await beto.search({ word: "porteira" });
      open--;
      return statusCode;
    });
    // Duas no banco, 16 à espera sem conexão e 2 recusadas.
    await vi.waitFor(() => expect(open).toBe(18), 2000);
    const other = await lia.send("POST", "/api/entries/search", { body: {} });
    expect(other.statusCode).toBe(200);
  } finally {
    await holder.query("ROLLBACK");
    holder.release();
    await Promise.allSettled(searches);
  }
  expect((await Promise.all(searches)).sort()).toEqual([
    ...Array<number>(18).fill(200),
    ...Array<number>(2).fill(503),
  ]);
  expect((await find(beto, { word: "porteira" })).total).toBe(1);
});

test.each([
  ["saiu", "beto", 401, "UNAUTHENTICATED"],
  ["sessão revogada", "gestao", 401, "UNAUTHENTICATED"],
  ["aparelho revogado", "gestao", 401, "UNAUTHENTICATED"],
  ["função trocada", "gestao", 403, "FORBIDDEN"],
] as const)(
  "F02-SI4 • %s com 16 buscas na fila: nenhuma entrega notas",
  async (cut, person, status, code) => {
    const { pool } = farm.db;
    const { session, browser } = farm.signedIn(person);
    await add(people().beto, "Porteira");
    const user = session.person.id;
    onTestFinished(async () => {
      await pool.query("UPDATE users SET role = $2 WHERE id = $1", [user, session.role]);
    });
    const holder = await pool.connect();
    let searches: ReturnType<Browser["search"]>[] = [];
    try {
      await holder.query("BEGIN; LOCK TABLE notes");
      let refused = 0;
      searches = Array.from({ length: 20 }, async () => {
        const answer = await browser.search({ word: "porteira" });
        if (answer.statusCode === 503) refused++;
        return answer;
      });
      // As 2 que não cabem voltam na hora: 2 estão no banco e 16 na fila.
      await vi.waitFor(() => expect(refused).toBe(2), 2000);
      if (cut === "saiu") {
        const left = await farm.signedIn(person).browser.send("POST", "/api/session/logout");
        expect(left.statusCode).toBe(200);
      } else if (cut === "sessão revogada") {
        await pool.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1", [user]);
      } else if (cut === "aparelho revogado") {
        await pool.query(
          "UPDATE devices SET revoked_at = now() WHERE id IN (SELECT device_id FROM sessions WHERE user_id = $1)",
          [user],
        );
      } else await pool.query("UPDATE users SET role = 'field' WHERE id = $1", [user]);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
      await Promise.allSettled(searches);
    }
    const answers = (await Promise.all(searches)).filter((answer) => answer.statusCode !== 503);
    expect(answers.map((answer) => [answer.statusCode, answer.json()])).toEqual(
      Array.from({ length: 18 }, () => [status, { code }]),
    );
  },
);

test("F02-SI2 • trocar ou apagar o texto da nota leva junto a forma preparada", async () => {
  const { beto } = people();
  const id = await add(beto, "Porteira do pasto 3");
  const row = async () => {
    const { rows } = await farm.db.pool.query("SELECT n::text AS all FROM notes n WHERE id = $1", [
      id,
    ]);
    return rows[0]?.all.toLowerCase();
  };
  expect(await row()).toContain("porteira");
  await farm.db.pool.query("UPDATE notes SET text = 'Eliminada' WHERE id = $1", [id]);
  expect(await row()).not.toContain("porteira");
  expect(await find(beto, { word: "porteira" })).toEqual(nothing);
  expect((await find(beto, { word: "eliminada" })).total).toBe(1);
});

test("F02-SI2 • a migração prepara as notas que já existem mesmo passando do limite das consultas", async () => {
  const { pool } = farm.db;
  await pool.query(f02Prepared.down);
  await pool.query("DELETE FROM schema_migrations WHERE name = $1", [f02Prepared.name]);
  await addMany(100, long, 25);
  const { options } = pool;
  const hurried = new Pool({
    ...options,
    password: options.password,
    statement_timeout: 200,
    query_timeout: 300,
  });
  onTestFinished(() => hurried.end());
  await transaction(hurried, (client) => migrate(client, "up"));
  expect((await find(people().beto, { word: "porteira" })).total).toBe(100);
  // Só a migração corre sem o limite.
  await expect(hurried.query("SELECT pg_sleep(1)")).rejects.toThrow(/timeout/);
}, 60_000);

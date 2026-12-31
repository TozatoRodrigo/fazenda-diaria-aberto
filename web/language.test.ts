import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { isLanguage, type Language, language, languages, texts } from "./language.js";
import { createLanguage, preferred, readKept } from "./language-choice.js";
import { open, reply, serve, session } from "./testing.js";

const place = "fazenda-diaria:idioma";
const lia = "11111111-1111-4111-8111-111111111111";
const caio = "22222222-2222-4222-8222-222222222222";

/** O aparelho: o que ele guarda, os idiomas do navegador e os avisos de outra aba. */
let kept: Map<string, string>;
let full: boolean;
let owners: string[];
type Told = { key: string; newValue: string | null };
let listeners: ((event: Told) => void)[];

beforeEach(() => {
  kept = new Map();
  full = false;
  owners = [];
  listeners = [];
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw new Error("Sem espaço.");
      kept.set(key, value);
    },
  });
  vi.stubGlobal("navigator", { languages: ["pt-BR"] });
  vi.stubGlobal("addEventListener", (_: string, listener: (event: Told) => void) =>
    listeners.push(listener),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  language.put("pt-BR");
});

const tab = () => createLanguage(async () => owners.map((person) => ({ person })));
const stored = (): unknown => JSON.parse(kept.get(place) ?? "null");
const settle = () => new Promise((done) => setTimeout(done));

test("F28-CA1 • a primeira abertura segue o navegador, sem olhar a região, e cai no português", () => {
  for (const [wanted, shown] of [
    [["en-GB"], "en"],
    [["es-MX"], "es"],
    [["pt-PT"], "pt-BR"],
    [["fr-FR"], "pt-BR"],
    [["fr-FR", "ES-419", "en"], "es"],
    [[], "pt-BR"],
  ] as const) {
    expect(preferred(wanted), wanted.join()).toBe(shown);
    vi.stubGlobal("navigator", { languages: wanted });
    tab().start();
    expect(language.read(), wanted.join()).toBe(shown);
  }
  expect(kept.size).toBe(0);
});

test("F28-CA1 • só os três códigos exatos valem", () => {
  expect(languages).toEqual(["pt-BR", "en", "es"]);
  for (const other of ["pt", "en-US", "EN", "fr", "", null, 1, ["en"]])
    expect(isLanguage(other), String(other)).toBe(false);
});

test("F28-CA1 • a frase sai no idioma de agora, e quem guarda a função não prende o idioma", () => {
  const words = texts({ save: "Salvar" }, { save: "Save" }, { save: "Guardar" });
  const say = () => words().save;
  const read = languages.map((one) => {
    language.put(one);
    return say();
  });
  expect(read).toEqual(["Salvar", "Save", "Guardar"]);
});

test("F28-SI3 • texto quebrado, de outro tipo ou de outro idioma vale como nada guardado", () => {
  const empty = { last: null, people: {} };
  for (const broken of [
    null,
    "",
    "{",
    "null",
    "[]",
    '"en"',
    "7",
    '{"last":"fr","people":[]}',
    '{"last":["en"],"people":"x"}',
    '{"last":{"a":1},"people":{"a":{"language":"fr","sent":true}}}',
    '{"people":{"a":{"language":"en"},"b":{"language":"en","sent":"sim"},"c":null}}',
  ])
    expect(readKept(broken), String(broken)).toEqual(empty);
  expect(
    readKept('{"last":"es","people":{"a":{"language":"en","sent":false,"name":"Lia"}},"x":1}'),
  ).toEqual({ last: "es", people: { a: { language: "en", sent: false } } });
});

test("F28-SI3 • o aviso de outra aba com valor estranho não muda a tela", () => {
  tab().start();
  for (const newValue of [null, "{", '{"last":"fr"}', '{"last":{"toString":1}}'])
    for (const tell of listeners) tell({ key: place, newValue });
  for (const tell of listeners) tell({ key: "outra", newValue: '{"last":"en","people":{}}' });
  expect(language.read()).toBe("pt-BR");
  for (const tell of listeners) tell({ key: place, newValue: '{"last":"en","people":{}}' });
  expect(language.read()).toBe("en");
});

test("F28-SI1 • o aparelho guarda só o último idioma e, por pessoa, o idioma e se já foi enviado", async () => {
  const mine = tab();
  mine.start();
  mine.enter(lia, null);
  mine.choose("es");
  expect(stored()).toEqual({ last: "es", people: { [lia]: { language: "es", sent: false } } });
  // Sem cofre aqui, o que a conta já guardou sai do aparelho.
  await mine.send(lia, async () => {});
  await settle();
  expect(stored()).toEqual({ last: "es", people: {} });
  // Com cofre, a frase abre a tela sem rede e precisa saber o idioma.
  owners = [lia];
  mine.choose("en");
  await mine.send(lia, async () => {});
  await settle();
  expect(stored()).toEqual({ last: "en", people: { [lia]: { language: "en", sent: true } } });
});

test("F28-CA3 • conta sem escolha segue a tela, e a troca feita ali vira a escolha dela", () => {
  const still = tab();
  still.start();
  still.enter(lia, null);
  expect(language.read()).toBe("pt-BR");
  expect(kept.size).toBe(0);
  still.leave();

  still.switchHere("en");
  still.enter(lia, null);
  expect(language.read()).toBe("en");
  expect(stored()).toEqual({ last: "en", people: { [lia]: { language: "en", sent: false } } });
});

test("F28-CA3 • a escolha da conta vale mais do que a troca feita na entrada", () => {
  const mine = tab();
  mine.start();
  mine.switchHere("en");
  mine.enter(lia, "es");
  expect(language.read()).toBe("es");
  expect(stored()).toEqual({ last: "es", people: {} });
});

test("F28-SI4 • Lia troca sem sinal e sai: nada vai para a conta de Caio, e a escolha espera por ela", async () => {
  const mine = tab();
  mine.start();
  mine.enter(lia, "pt-BR");
  mine.choose("es");
  const sent: [string, Language][] = [];
  await mine.send(lia, async () => Promise.reject(new Error("Sem sinal.")));
  expect(mine.late.read()).toBe(true);
  mine.leave();
  expect(mine.late.read()).toBe(false);

  mine.enter(caio, null);
  await mine.send(caio, async (one) => sent.push(["Caio", one]));
  await mine.send(lia, async (one) => sent.push(["Lia", one]));
  expect(sent).toEqual([]);
  mine.leave();

  mine.enter(lia, "pt-BR");
  expect(language.read()).toBe("es");
  await mine.send(lia, async (one) => sent.push(["Lia", one]));
  expect(sent).toEqual([["Lia", "es"]]);
  expect(mine.late.read()).toBe(false);
});

test("F28-SI4 • a troca feita na tela de entrada vale só para a primeira entrada aceita", () => {
  const mine = tab();
  mine.start();
  mine.switchHere("en");
  mine.enter(lia, null);
  mine.leave();
  mine.enter(caio, null);
  expect(stored()).toEqual({ last: "en", people: { [lia]: { language: "en", sent: false } } });
});

test("F28-SI4 • quem entra por outra aba não herda a troca feita na tela de entrada desta", () => {
  const mine = tab();
  mine.start();
  mine.switchHere("en");
  mine.passBy();
  mine.enter(caio, null);
  expect(stored()).toEqual({ last: "en", people: {} });
  expect(mine.late.read()).toBe(false);
});

/** Um envio que o teste segura no caminho, e o que chegou à conta de cada pessoa. */
function road() {
  const sent: [string, Language][] = [];
  let finish = () => {};
  const slowly = (who: string) => (one: Language) => {
    sent.push([who, one]);
    return new Promise<void>((done) => {
      finish = done;
    });
  };
  return { sent, slowly, arrive: () => finish() };
}

test("F28-S1 • Lia sai com o envio a caminho: a resposta marca a escolha dela, e a volta não a manda por cima da mais nova", async () => {
  owners = [lia];
  const mine = tab();
  mine.start();
  mine.enter(lia, "pt-BR");
  mine.choose("es");
  const { sent, slowly, arrive } = road();
  const first = mine.send(lia, slowly("Lia"));
  await settle();
  mine.leave();
  expect(stored()).toEqual({ last: "es", people: { [lia]: { language: "es", sent: false } } });
  arrive();
  await first;
  await settle();
  expect(stored()).toEqual({ last: "es", people: { [lia]: { language: "es", sent: true } } });
  expect(mine.late.read()).toBe(false);

  // Em outro aparelho ela escolheu inglês. A volta segue a conta e não manda nada.
  mine.enter(lia, "en");
  await mine.send(lia, slowly("Lia"));
  expect(language.read()).toBe("en");
  expect(sent).toEqual([["Lia", "es"]]);
  expect(stored()).toEqual({ last: "en", people: { [lia]: { language: "en", sent: true } } });
});

test("F28-S1 • a resposta chega com Caio na tela: marca só a escolha de Lia, e nada dele muda", async () => {
  owners = [lia];
  const mine = tab();
  mine.start();
  mine.enter(lia, "pt-BR");
  mine.choose("es");
  const { sent, slowly, arrive } = road();
  const first = mine.send(lia, slowly("Lia"));
  await settle();
  mine.leave();
  mine.enter(caio, "en");
  await settle();
  expect(stored()).toEqual({ last: "en", people: { [lia]: { language: "es", sent: false } } });
  arrive();
  await first;
  await settle();
  expect(stored()).toEqual({ last: "en", people: { [lia]: { language: "es", sent: true } } });
  expect(language.read()).toBe("en");
  // A conta em uso segue a de Caio: tocar no inglês não manda, e no espanhol manda a escolha dele.
  mine.choose("en");
  await mine.send(caio, slowly("Caio"));
  expect(sent).toEqual([["Lia", "es"]]);
  mine.choose("es");
  const second = mine.send(caio, slowly("Caio"));
  await settle();
  arrive();
  await second;
  expect(sent).toEqual([
    ["Lia", "es"],
    ["Caio", "es"],
  ]);
});

test("F28-S1 • sem cofre no aparelho, a resposta que chega depois da saída tira dele a escolha de Lia", async () => {
  const mine = tab();
  mine.start();
  mine.enter(lia, "pt-BR");
  mine.choose("es");
  const { slowly, arrive } = road();
  const first = mine.send(lia, slowly("Lia"));
  await settle();
  mine.leave();
  await settle();
  expect(stored()).toEqual({ last: "es", people: { [lia]: { language: "es", sent: false } } });
  arrive();
  await first;
  await settle();
  expect(stored()).toEqual({ last: "es", people: {} });
});

test("F28-S1 • o que a resposta não confirma continua não enviado: outra escolha, recusa e resposta perdida", async () => {
  owners = [lia];
  const mine = tab();
  mine.start();
  mine.enter(lia, "pt-BR");
  mine.choose("es");
  const { slowly, arrive } = road();
  const first = mine.send(lia, slowly("Lia"));
  await settle();
  mine.choose("en");
  mine.leave();
  arrive();
  await first;
  await settle();
  const waits = { last: "en", people: { [lia]: { language: "en", sent: false } } };
  expect(stored()).toEqual(waits);

  mine.enter(lia, "es");
  let lose = () => {};
  const second = mine.send(
    lia,
    () =>
      new Promise((_, fail) => {
        lose = () => fail(new Error("Sem resposta."));
      }),
  );
  await settle();
  mine.leave();
  lose();
  await second;
  await settle();
  expect(stored()).toEqual(waits);
});

/** Os testes acima trocam o envio. Aqui ele passa pela sessão de verdade, e só a rede é simulada. */
async function leavesWhileSending() {
  const me = session.person.id;
  owners = [me];
  let answer = (_: Response) => {};
  const calls = serve(
    new Promise<Response>((done) => {
      answer = done;
    }),
  );
  const { farm, scope, told } = open();
  const mine = tab();
  mine.start();
  mine.enter(me, "pt-BR");
  mine.choose("es");
  const sending = mine.send(me, farm.speak);
  await settle();
  // Na ordem do aplicativo: o acesso termina, e a tela deixa de ser dela.
  scope.abort();
  mine.leave();
  expect(stored()).toEqual({ last: "es", people: { [me]: { language: "es", sent: false } } });
  const arrive = async () => {
    answer(reply(200, { language: "es" }));
    await sending;
    await settle();
  };
  return { me, mine, calls, told, arrive };
}

test("F28-A1 • com a sessão de verdade, a resposta que chega depois da saída marca a escolha, e a volta não manda nada", async () => {
  const { me, mine, calls, told, arrive } = await leavesWhileSending();
  await arrive();
  expect(stored()).toEqual({ last: "es", people: { [me]: { language: "es", sent: true } } });

  // Em outro aparelho ela escolheu inglês. A volta segue a conta.
  mine.enter(me, "en");
  await mine.send(me, open().farm.speak);
  expect(language.read()).toBe("en");
  expect(calls.map(({ path, init }) => [path, init.body])).toEqual([
    ["/api/session/language", '{"language":"es"}'],
  ]);
  expect(told).toEqual([]);
});

test("F28-A1 • com a sessão de verdade e Caio na tela, a resposta marca só a escolha de quem saiu", async () => {
  const { me, mine, calls, told, arrive } = await leavesWhileSending();
  mine.enter(caio, "en");
  await arrive();
  expect(stored()).toEqual({ last: "en", people: { [me]: { language: "es", sent: true } } });
  expect(language.read()).toBe("en");
  expect(mine.late.read()).toBe(false);
  expect(calls).toHaveLength(1);
  expect(told).toEqual([]);
});

test("F28-CA9 • trocas seguidas chegam na ordem, e a última é a que fica", async () => {
  const mine = tab();
  mine.start();
  mine.enter(lia, "pt-BR");
  mine.choose("en");
  const sent: Language[] = [];
  let finish = () => {};
  const first = mine.send(lia, (one) => {
    sent.push(one);
    return new Promise<void>((done) => {
      finish = done;
    });
  });
  mine.choose("es");
  finish();
  await settle();
  finish();
  await first;
  expect(sent).toEqual(["en", "es"]);
  expect(mine.late.read()).toBe(false);
  expect(language.read()).toBe("es");
});

test("F28-CA9 • a renovação com o idioma velho da conta não desfaz a troca que ainda não chegou", () => {
  const mine = tab();
  mine.start();
  mine.enter(lia, "en");
  mine.choose("es");
  mine.enter(lia, "en");
  expect(language.read()).toBe("es");
  expect(stored()).toEqual({ last: "es", people: { [lia]: { language: "es", sent: false } } });
});

test("F28-CA9 • tocar de novo no idioma que já é o da conta não manda nada", () => {
  const mine = tab();
  mine.start();
  mine.enter(lia, "es");
  const before = kept.get(place);
  mine.choose("es");
  expect(kept.get(place)).toBe(before);
  expect(mine.late.read()).toBe(false);
});

test("F28-CA9 • sem espaço no aparelho, a escolha dura enquanto a aba estiver aberta", async () => {
  const mine = tab();
  mine.start();
  mine.enter(lia, "pt-BR");
  full = true;
  mine.choose("en");
  expect(language.read()).toBe("en");
  expect(kept.has(place)).toBe(true);
  const sent: Language[] = [];
  await mine.send(lia, async (one) => sent.push(one));
  expect(sent).toEqual(["en"]);
});

test("F28-CA10 • a frase abre no idioma de quem é a guarda, e a saída deixa o último idioma visto", () => {
  kept.set(
    place,
    JSON.stringify({
      last: "pt-BR",
      people: { [lia]: { language: "es", sent: true }, [caio]: { language: "en", sent: true } },
    }),
  );
  const mine = tab();
  mine.start();
  expect(language.read()).toBe("pt-BR");
  mine.enterAlone(lia);
  expect(language.read()).toBe("es");
  mine.leave();
  expect(language.read()).toBe("es");
  mine.enterAlone(caio);
  expect(language.read()).toBe("en");
});

test("F28-CA10 • com a tela aberta, a outra aba só muda o idioma da mesma pessoa", () => {
  const mine = tab();
  mine.start();
  mine.enter(lia, "pt-BR");
  const tell = (value: unknown) => {
    for (const one of listeners) one({ key: place, newValue: JSON.stringify(value) });
  };
  tell({ last: "en", people: { [caio]: { language: "en", sent: false } } });
  expect(language.read()).toBe("pt-BR");
  tell({ last: "es", people: { [lia]: { language: "es", sent: false } } });
  expect(language.read()).toBe("es");
});

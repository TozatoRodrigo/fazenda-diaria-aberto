import { afterEach, describe, expect, it, vi } from "vitest";
import {
  asOf,
  coffee,
  estimateA,
  estimateB,
  incomplete,
  quote,
  reference,
} from "./comparison-testing.js";
import { compare, type Question, readBase } from "./comparisons-api.js";
import { id, open, reply, serve } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const lot = coffee();
const asked = {
  subject: { product: "coffee", lotId: lot.id, lotVersion: 2, bags: "80" },
  referenceId: id(700),
  offers: [{ offerId: id(701) }, { offerId: id(702) }],
  asOf,
} satisfies Question;
const market = {
  referenceId: id(700),
  grossCents: 6_640_000,
  asOf,
  status: "current",
  missing: [] as string[],
};
const answer = {
  subject: asked.subject,
  reference: market,
  alternatives: [estimateA, estimateB],
  computedAt: "2026-06-08T19:35:00.000Z",
  coverage: { calculated: true, excluded: [] as string[] },
};
const send = (question: Question, body: unknown) => {
  const calls = serve(reply(200, body));
  return { calls, sent: compare(open().farm, question) };
};

describe("pergunta da comparação", () => {
  it("F17-CA2 • vai com o lote, a versão, as sacas, os preços e o dia, e sem chave de gravação", async () => {
    const { calls, sent } = send(asked, answer);
    await expect(sent).resolves.toEqual(answer);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ path: "/api/comparisons", init: { method: "POST" } });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual(asked);
    expect(calls[0]?.init.headers).not.toHaveProperty("Idempotency-Key");
  });

  it("F17-CA1 e CA9 • só com a referência não há oferta, e a cobertura vem junto", async () => {
    const { sent } = send({ ...asked, offers: [] }, { ...answer, alternatives: [] });
    await expect(sent).resolves.toMatchObject({
      reference: { grossCents: 6_640_000 },
      alternatives: [],
      coverage: { calculated: true, excluded: [] },
    });
  });

  it("F17-CA9 • sem referência, a resposta não traz valor de referência nem cobertura", async () => {
    const { referenceId: _none, ...alone } = asked;
    const { coverage: _gone, ...plain } = { ...answer, reference: null };
    await expect(send(alone, plain).sent).resolves.toEqual(plain);
    await expect(send(alone, answer).sent).rejects.toMatchObject({ problem: "NO_ANSWER" });
  });

  it("F17-CA6 • resposta de outra conta nunca passa por atual", async () => {
    const wrong = {
      "outra quantidade": { subject: { ...asked.subject, bags: "40" } },
      "outra versão": { subject: { ...asked.subject, lotVersion: 1 } },
      "outro dia": { reference: { ...market, asOf: "2026-06-07" } },
      "outra referência": { reference: { ...market, referenceId: id(799) } },
      "ofertas trocadas": { alternatives: [estimateB, estimateA] },
      "oferta a menos": { alternatives: [estimateA] },
      "sem hora": { computedAt: "hoje" },
    };
    for (const [name, part] of Object.entries(wrong))
      await expect(send(asked, { ...answer, ...part }).sent, name).rejects.toMatchObject({
        problem: "NO_ANSWER",
      });
  });

  it("F17-CA4 e CA10 • líquido com lacuna, ou lacuna sem motivo, não é aceito", async () => {
    const [open, excluded] = [incomplete(["freight"], { freightCents: null }), ["quality"]];
    const unfit = { ...market, grossCents: null, status: "incompatible", missing: excluded };
    const good = {
      "frete em aberto": { alternatives: [open, estimateB] },
      "referência que não serve": {
        reference: unfit,
        coverage: { calculated: false, excluded },
      },
    };
    for (const [name, part] of Object.entries(good))
      await expect(send(asked, { ...answer, ...part }).sent, name).resolves.toBeTruthy();
    const wrong = {
      "líquido sem o frete": { alternatives: [{ ...open, netCents: 1 }, estimateB] },
      "em aberto sem motivo": { alternatives: [{ ...open, missing: [] }, estimateB] },
      "parcela sem líquido": {
        alternatives: [{ ...open, expected: estimateA.expected }, estimateB],
      },
      "centavo partido": { alternatives: [{ ...estimateA, netCents: 1.5 }, estimateB] },
      "bruto fora da cobertura": { reference: { ...unfit, grossCents: 1 } },
      "cobertura que discorda": { coverage: { calculated: false, excluded } },
      "sem cobertura": { coverage: undefined },
    };
    for (const [name, part] of Object.entries(wrong))
      await expect(send(asked, { ...answer, ...part }).sent, name).rejects.toMatchObject({
        problem: "NO_ANSWER",
      });
  });
});

describe("o que a tela lê antes", () => {
  const page = (items: unknown[], nextCursor: string | null = null) =>
    reply(200, { items, nextCursor, asOf: "2026-06-08T19:30:00.000Z" });
  const tank = {
    ...lot,
    id: id(301),
    label: "Tanque 1",
    definition: { product: "milk", unit: "litre" },
    opening: null,
    physical: null,
    reserved: "0",
    free: null,
    availableToSell: null,
  };

  it("F17-CA5 • traz os outros lotes de café e os preços de café, sem o próprio lote", async () => {
    const [other, price] = [coffee(6), quote(0, reference)];
    const calls = serve(reply(200, lot), page([lot, tank, other]), page([price]));
    await expect(readBase(open().farm, lot.id)).resolves.toEqual({
      lot,
      others: [other],
      quotes: [price],
      cut: false,
    });
    expect(calls.map(({ path }) => path)).toEqual([
      `/api/lots/${lot.id}`,
      "/api/lots/search",
      "/api/quotes/search",
    ]);
    expect(JSON.parse(String(calls[2]?.init.body))).toMatchObject({ product: "coffee", limit: 50 });
  });

  it("F17-CA5 • lista maior do que a tela traz é avisada, sem pedir sem parar", async () => {
    const calls: string[] = [];
    const farm = {
      get: async () => lot,
      post: async (path: string) => {
        calls.push(path);
        return { items: [], nextCursor: path.includes("quotes") ? "mais" : null };
      },
    } as unknown as Parameters<typeof readBase>[0];
    await expect(readBase(farm, lot.id)).resolves.toMatchObject({ cut: true });
    expect(calls.filter((path) => path === "/api/quotes/search")).toHaveLength(6);
  });
});

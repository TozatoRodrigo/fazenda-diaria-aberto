import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  asOf,
  coffee,
  estimateA,
  estimateB,
  incomplete,
  noValues,
  offerA,
  offerB,
  reference,
} from "./comparison-testing.js";
import {
  type Compared,
  paymentsOf,
  rowsOf,
  tellDays,
  tellMissing,
  tellPriceDay,
} from "./comparison-words.js";
import type { Offer } from "./quotes-api.js";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-08T19:35:00Z") }));
afterEach(() => vi.useRealTimers());

/** Os valores levam espaço que não quebra. Aqui ele não importa. */
const plain = (text: string) => text.replaceAll("\u00a0", " ");
const a: Compared = { letter: "A", offer: offerA, estimate: estimateA };
const b: Compared = { letter: "B", offer: offerB, estimate: estimateB };
/** “Frete: − R$ 1.600 | R$ 0 (não tem)”. */
const told = (...compared: Compared[]) =>
  rowsOf(compared).map(({ label, cells }) => {
    const values = cells.map(({ text, notes }) => {
      const note = notes?.map((one) => one.text).join(", ");
      return plain(note ? `${text} (${note})` : text);
    });
    return `${label}: ${values.join(" | ")}`;
  });
/** A oferta A com um encargo trocado e o que o servidor responde. */
const changed = (
  offer: Partial<Offer>,
  estimate: Partial<Compared["estimate"]> = {},
): Compared => ({
  ...a,
  offer: { ...offerA, ...offer },
  estimate: { ...estimateA, ...estimate },
});

describe("do bruto ao líquido", () => {
  it("F17-CA2 • cada linha traz os números do servidor, e o zero diz o que é", () => {
    expect(told(a, b)).toEqual([
      "Bruto: R$ 67.200 | R$ 66.000",
      "Frete: − R$ 1.600 | R$ 0 (não tem)",
      "Comissão: − R$ 672 (1% do bruto) | R$ 0 (não tem)",
      "Líquido: R$ 64.928 | R$ 66.000",
    ]);
  });

  it("F17-CA4 • o frete que falta não vira zero e deixa o líquido em aberto", () => {
    const open = changed({ freight: { status: "unknown" } });
    const lines = told({ ...open, estimate: incomplete(["freight"], { freightCents: null }) }, b);
    expect(lines).toContain("Frete: Falta informar | R$ 0 (não tem)");
    expect(lines).toContain("Líquido: Em aberto | R$ 66.000");
  });

  it("F17-CA4 • o que já está no preço aparece como incluído e com zero", () => {
    const lines = told(
      changed(
        { freight: { status: "included" }, commission: { status: "included" } },
        { freightCents: 0, commissionCents: 0, netCents: 6_720_000 },
      ),
    );
    expect(lines).toEqual([
      "Bruto: R$ 67.200",
      "Frete: R$ 0 (já incluído)",
      "Comissão: R$ 0 (já incluído)",
      "Líquido: R$ 67.200",
    ]);
  });

  it("F17-CA4 • bônus e outros descontos só ocupam linha quando alguma oferta tem", () => {
    const label = "Classificação";
    const extra = { status: "extra", amountCents: 20_000 } as const;
    expect(
      told(
        changed(
          { bonusCents: 10_000, bonusStatus: "extra", discounts: [{ label, charge: extra }] },
          { bonusCents: 10_000, discountCents: 20_000 },
        ),
        b,
      ),
    ).toEqual(
      expect.arrayContaining([
        "Bônus: + R$ 100 | R$ 0 (não tem)",
        "Outros descontos: − R$ 200 (Classificação) | R$ 0 (não tem)",
      ]),
    );
    const unknown = told({
      ...changed({
        bonusCents: null,
        bonusStatus: "unknown",
        discounts: [{ label, charge: { status: "unknown" } }],
      }),
      estimate: incomplete(["discount", "bonus"], { bonusCents: null, discountCents: null }),
    });
    expect(unknown).toContain("Bônus: Falta informar");
    expect(unknown).toContain("Outros descontos: Falta informar");
  });

  it("F17-CA5 • preço que não serve para o lote fica sem conta em todas as linhas", () => {
    const other = { ...a, estimate: incomplete(["quality"], noValues) };
    expect(told(other, b)).toEqual([
      "Bruto: Sem conta | R$ 66.000",
      "Frete: Sem conta | R$ 0 (não tem)",
      "Comissão: Sem conta | R$ 0 (não tem)",
      "Líquido: Sem conta | R$ 66.000",
    ]);
  });
});

describe("quando o dinheiro entra", () => {
  const payments = (one: Compared) => paymentsOf(one).map(plain);

  it("F17-CA2 • um pagamento só mostra o dia, e várias parcelas mostram o valor de cada uma", () => {
    expect(payments(a)).toEqual(["8 de julho"]);
    const later = { dueOn: "2026-08-07", amountCents: 2_597_120 };
    const sooner = { dueOn: "2026-07-08", amountCents: 3_895_680 };
    // O servidor não garante a ordem das parcelas. A tela mostra da primeira para a última.
    expect(payments(changed({}, { expected: [later, sooner] }))).toEqual([
      "8 de julho: R$ 38.956,80",
      "7 de agosto: R$ 25.971,20",
    ]);
  });

  it("F17-CA4 • com o líquido em aberto, valem os dias e as partes combinadas", () => {
    const paymentSchedule = [
      { dueOn: "2026-07-08", shareBps: 6000 },
      { dueOn: "2026-08-07", shareBps: 4000 },
    ];
    const open = { ...changed({ paymentSchedule }), estimate: incomplete(["freight"]) };
    expect(payments(open)).toEqual(["8 de julho: 60%", "7 de agosto: 40%"]);
    expect(payments({ ...a, estimate: incomplete(["freight"]) })).toEqual(["8 de julho"]);
  });

  it("F17-CA3 • líquido zero ou negativo não promete dia nenhum", () => {
    expect(payments(changed({}, { netCents: -100, expected: [] }))).toEqual([
      "Sem valor a receber",
    ]);
  });

  it("F17-CA3 • os dias dizem quem recebe antes, sem juros e com um dia no singular", () => {
    const gap = { lead: estimateB, cents: 107_200, perUnitCents: 1_340, parts: false };
    expect(tellDays({ ...gap, days: -28 }, "B")).toBe("O pagamento de B viria 28 dias antes.");
    expect(tellDays({ ...gap, days: 1 }, "B")).toBe("O pagamento de B viria 1 dia depois.");
    expect(tellDays({ ...gap, days: 0 }, "B")).toBe("O pagamento de B viria no mesmo dia.");
    expect(tellDays({ ...gap, days: -28, parts: true }, "B")).toBe(
      "Com a oferta B, a fazenda termina de receber 28 dias antes.",
    );
    expect(tellDays({ ...gap, days: null }, "B")).toBeNull();
  });
});

describe("por que a conta não fecha", () => {
  const lot = coffee();

  it("F17-CA4 • cada informação que falta tem o nome dela", () => {
    const missing = ["freight", "commission", "discount", "bonus", "opening"] as const;
    expect(missing.map((one) => tellMissing(one, lot, offerA, asOf))).toEqual([
      "Falta informar o frete.",
      "Falta informar a comissão.",
      "Falta informar um desconto.",
      "Falta informar o bônus.",
      "Falta informar o saldo do lote.",
    ]);
  });

  it("F17-CA5 • qualidade e praça mostram os dois lados, e o que ninguém informou não é igual", () => {
    const { market: _none, ...unplaced } = coffee(4, {
      definition: { product: "coffee", unit: "bag60kg", quality: "Tipo B" },
    });
    expect(tellMissing("quality", unplaced, reference, asOf)).toBe(
      "A qualidade não é a mesma. No lote: Tipo B. No preço: Tipo A.",
    );
    expect(tellMissing("market", unplaced, reference, asOf)).toBe(
      "A praça não é a mesma. No lote: não informada. No preço: Interior do ES.",
    );
  });

  it("F17-CA5 • unidade e produto diferentes também são ditos", () => {
    const drying = coffee(4, { definition: { product: "coffee", unit: "kgHarvest" } });
    const text = plain(tellMissing("unit", drying, reference, asOf));
    expect(text).toMatch(/^O preço é por saca de 60 kg\. O lote é contado em .+\.$/);
    expect(tellMissing("product", lot, reference, asOf)).toBe("O preço é de outro produto.");
  });

  it("F17-CA4 e CA10 • o preço que não vale no dia diz até quando valia, ou que não sabe", () => {
    const old = { ...reference, quotedOn: "2026-06-03", validThrough: "2026-06-05" };
    expect(tellMissing("validity", lot, old, asOf)).toBe("O preço valia até 5 de junho.");
    expect(tellMissing("validity", lot, { ...old, validThrough: null }, asOf)).toBe(
      "O preço não diz até quando vale.",
    );
    expect(tellMissing("validity", lot, old, "2026-06-01")).toBe(
      "O preço é de 3 de junho, depois do dia consultado.",
    );
    expect(tellPriceDay(old)).toBe("3 de junho, vale até 5 de junho");
    expect(tellPriceDay({ ...old, validThrough: null })).toBe("3 de junho, sem validade");
  });
});

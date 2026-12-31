import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import { Cited, isNamed } from "./cited.js";
import { herd } from "./comparison-cattle-testing.js";
import { coffee, offerA, quote, reference } from "./comparison-testing.js";
import { language } from "./language.js";
import { LotNames, Now } from "./lot-move.js";
import { Details, Name, Sort } from "./lot-sheet.js";
import { Item } from "./quotes.js";
import { storedDiscounts } from "./quotes-api.js";
import { id } from "./testing-id.js";
import type { Operation } from "./trade.js";
import { WorkSummary } from "./work-summary.js";

afterEach(() => language.put("pt-BR"));

const languages = ["pt-BR", "en", "es"] as const;
/** Repete nos três idiomas, porque a marca vale para qualquer um da tela. */
const inEach = (name: string, prove: (one: (typeof languages)[number]) => void) =>
  test.each(languages)(`${name} • %s`, (one) => {
    language.put(one);
    prove(one);
  });

/** O que o leitor de tela não lê no idioma da tela, e o texto que a pessoa vê. */
function read(page: ReactElement) {
  const html = renderToStaticMarkup(page);
  return {
    marked: [...html.matchAll(/<(\w+)[^>]* lang=""[^>]*>([^<]*)<\/\1>/g)].map(([, , text]) => text),
    /** O que sobra para o idioma da tela. */
    rest: plain(html.replace(/<(\w+)[^>]* lang=""[^>]*>[^<]*<\/\1>/g, "")),
    seen: plain(html),
  };
}
const plain = (html: string) => html.replace(/<[^>]*>/g, "");

describe("F30-A3 • linha com o que a pessoa escreveu", () => {
  test("marca cada nome, na ordem, e o texto visto continua igual", () => {
    const { marked, seen, rest } = read(<Cited text="diesel · Sede" names={["diesel", "Sede"]} />);
    expect(marked).toEqual(["diesel", "Sede"]);
    expect(seen).toBe("diesel · Sede");
    expect(rest).toBe(" · ");
  });

  test("não confunde Lote 1 com Lote 12, e pula o que a frase não cita", () => {
    const text = "Lote 12 e Lote 1";
    expect(renderToStaticMarkup(<Cited text={text} names={["Lote 1"]} />)).toBe(
      'Lote 12 e <span dir="auto" lang="">Lote 1</span>',
    );
    expect(renderToStaticMarkup(<Cited text={text} names={["Ipê", null, ""]} />)).toBe(text);
  });

  test("o nome que falta não é nome", () => {
    const nameOf = (lot: string) => (lot === id(1) ? "Ipê" : "lote sem nome disponível");
    expect(isNamed(nameOf, id(1))).toBe(true);
    expect(isNamed(nameOf, id(2))).toBe(false);
  });
});

describe("F30-A3 • Preços", () => {
  const discounts = [
    { label: "Quebra do Ipê", charge: { status: "extra", amountCents: 10_000 } },
    { label: storedDiscounts, charge: { status: "extra", amountCents: 5_000 } },
  ] as const;
  const offer = {
    ...offerA,
    buyerAlias: "Torrefação Ipê",
    category: "Conilon do Ipê",
    quality: "Bebida do Ipê",
    market: "Praça do Ipê",
    source: "Recado do Ipê",
    conditions: "Retira no Ipê",
    discounts: [...discounts],
  };

  inEach("comprador, produto, condições e desconto da oferta", (one) => {
    const { marked, rest } = read(<Item quote={quote(1, offer)} previous={false} fresh={false} />);
    expect(marked).toEqual([
      "Torrefação Ipê",
      "Conilon do Ipê, Bebida do Ipê",
      "Quebra do Ipê",
      "Retira no Ipê",
      "Bebida do Ipê",
      "Praça do Ipê",
      "Recado do Ipê",
    ]);
    const system = { "pt-BR": "Descontos", en: "Deductions", es: "Descuentos" }[one];
    expect(rest).toContain(system);
  });

  inEach("produto, praça e fonte da referência", () => {
    const { marked } = read(
      <Item
        quote={quote(2, { ...reference, category: "Conilon do Ipê", source: "Boletim do Ipê" })}
        previous={false}
        fresh={false}
      />,
    );
    expect(marked.slice(0, 2)).toEqual([
      "Conilon do Ipê, Tipo A",
      "Interior do ES · Boletim do Ipê",
    ]);
  });

  inEach("a qualidade que ninguém informou é frase da tela", (one) => {
    const { quality: _quality, ...plainOffer } = offer;
    const { marked, rest } = read(
      <Item quote={quote(3, plainOffer)} previous={false} fresh={false} />,
    );
    expect(rest).toContain(
      { "pt-BR": "Não informada", en: "Not provided", es: "No informada" }[one],
    );
    expect(marked).toHaveLength(6);
  });
});

describe("F30-A3 • lote", () => {
  inEach("nome e o que a pessoa escreveu do café", () => {
    const lot = coffee(3, {
      label: "Ipê do alto",
      market: "Praça do Ipê",
      definition: {
        product: "coffee",
        unit: "bag60kg",
        plot: "Talhão do Ipê",
        crop: "Safra do Ipê",
        quality: "Bebida do Ipê",
      },
    });
    expect(read(<Name lot={lot} />).marked).toEqual(["Ipê do alto"]);
    const { marked, rest } = read(<Details lot={lot} />);
    expect(marked).toEqual(["Talhão do Ipê", "Safra do Ipê", "Bebida do Ipê", "Praça do Ipê"]);
    expect(rest).not.toContain("Ipê");
  });

  inEach("a categoria do gado, ao lado do nome da atividade", (one) => {
    const lot = herd(null, {
      definition: {
        product: "beef",
        unit: "head",
        category: "Garrotes do Ipê",
        eligibleHeads: 12,
        weight: null,
      },
    });
    const cattle = { "pt-BR": "Gado", en: "Cattle", es: "Ganado" }[one];
    const { marked, seen, rest } = read(<Sort lot={lot} />);
    expect(marked).toEqual(["Garrotes do Ipê"]);
    expect(rest).toBe(`${cattle} · `);
    expect(seen).toBe(`${cattle} · Garrotes do Ipê`);
    expect(read(<Name lot={lot} />).marked).toEqual(["Garrotes da venda", "Garrotes do Ipê"]);
    // No café não há texto da pessoa nesta linha.
    expect(read(<Sort lot={coffee(3)} />).marked).toEqual([]);
  });

  inEach("no gado, só a praça é da pessoa, e as contas são da tela", () => {
    const { marked, rest } = read(<Details lot={herd()} />);
    expect(marked).toEqual(["Interior do ES"]);
    expect(rest).toContain("12");
  });

  inEach("qualidade e safra na conferência de mover", (one) => {
    const definition = { product: "coffee", unit: "bag60kg" } as const;
    const typed = { ...definition, quality: "Bebida do Ipê", crop: "Safra do Ipê" };
    expect(read(<Now lot={coffee(3, { definition: typed })} part="De" />).marked).toEqual([
      "Conilon 3",
      "Bebida do Ipê",
      "Safra do Ipê",
    ]);
    // O que ninguém informou é frase da tela.
    const { marked, rest } = read(<Now lot={coffee(3, { definition })} part="De" />);
    expect(marked).toEqual(["Conilon 3"]);
    expect(rest).toContain(
      { "pt-BR": "Não informada", en: "Not provided", es: "No informada" }[one],
    );
  });

  inEach("cada nome na lista de escolha do lote", () => {
    const { marked, rest } = read(<LotNames lots={[coffee(3), coffee(4)]} />);
    expect(marked).toEqual(["Conilon 3", "Conilon 4"]);
    expect(rest).toBe("");
  });
});

describe("F30-A3 • local do registro", () => {
  const nameOf = (lot: string) =>
    ({ [id(301)]: "Ipê do alto", [id(302)]: "Ipê de baixo" })[lot] ?? "lote sem nome disponível";
  const spent = (lotId: string): Extract<Operation, { kind: "expense" }> => ({
    kind: "expense",
    category: "Adubo do Ipê",
    amountCents: 30_000,
    activity: "coffee",
    lotId,
  });
  const work = (operation: Operation, place: string | null) => ({
    day: "2026-06-08",
    operation,
    place,
  });

  inEach("o que se gastou e o lote, lado a lado", () => {
    const { marked, rest } = read(
      <WorkSummary work={work(spent(id(301)), nameOf(id(301)))} nameOf={nameOf} />,
    );
    expect(marked).toEqual(["Adubo do Ipê", "Ipê do alto"]);
    expect(rest).not.toContain("Ipê");
  });

  inEach("o lote sem nome conhecido é frase da tela", () => {
    const { marked, seen } = read(
      <WorkSummary work={work(spent(id(309)), nameOf(id(309)))} nameOf={nameOf} />,
    );
    expect(marked).toEqual(["Adubo do Ipê"]);
    expect(seen).toContain("lote sem nome disponível");
  });

  inEach("o que se gastou, sem lote", () => {
    const { lotId: _lot, ...alone } = spent(id(301));
    const { marked, rest } = read(<WorkSummary work={work(alone, null)} nameOf={nameOf} />);
    expect(marked).toEqual(["Adubo do Ipê"]);
    expect(rest).not.toContain("Ipê");
  });

  inEach("na cópia do aparelho, que já guarda o nome do lote", () => {
    const { marked } = read(<WorkSummary work={work(spent(id(301)), "Ipê do alto")} />);
    expect(marked).toEqual(["Adubo do Ipê", "Ipê do alto"]);
  });
});

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test } from "vitest";
import { estimateA, offerA } from "./comparison-testing.js";
import { language } from "./language.js";
import { type Offer, storedDiscounts } from "./quotes-api.js";
import { Terms } from "./sale-terms.js";

afterEach(() => language.put("pt-BR"));

const extra = { status: "extra", amountCents: 10_000 } as const;
/** A nota embaixo do valor dos outros descontos, como a tela a escreve. */
function noteOf(...labels: string[]) {
  const discounts: Offer["discounts"] = labels.map((label) => ({ label, charge: extra }));
  const page = renderToStaticMarkup(
    <Terms
      title="Combinado"
      offer={{ ...offerA, discounts }}
      estimate={{ ...estimateA, discountCents: labels.length * 10_000 }}
      quantity="80"
      unit="bag60kg"
    />,
  );
  return page.match(/<span class="sale-note">(?!\d)(.*?)<\/dd>/)?.[1]?.replace(/<\/span>$/, "");
}
const typed = (text: string) => `<span dir="auto" lang="">${text}</span>`;

test("F30-A3 • o nome de desconto que a pessoa escreveu leva a marca de idioma, e “Descontos” do sistema é traduzido sem ela", () => {
  const system = { "pt-BR": "Descontos", en: "Deductions", es: "Descuentos" } as const;
  for (const one of ["pt-BR", "en", "es"] as const) {
    language.put(one);
    expect(noteOf("Classificação")).toBe(typed("Classificação"));
    expect(noteOf(storedDiscounts)).toBe(system[one]);
    // Vários nomes, repetidos ou não, continuam na mesma linha, separados por vírgula.
    expect(noteOf("Umidade", storedDiscounts, "Umidade")).toBe(
      `${typed("Umidade")}, ${system[one]}, ${typed("Umidade")}`,
    );
  }
});

import type { Missing } from "./comparisons-api.js";
import { texts } from "./language.js";

type Lack = Exclude<Missing, "market" | "quality" | "category" | "unit" | "validity">;
type Sides = Record<
  "market" | "quality" | "category",
  (lot: string | undefined, price: string | undefined) => string
>;

export const words = texts(
  {
    open: "Falta informar",
    none: "Sem conta",
    pending: "Em aberto",
    /** O que o zero quer dizer, ao lado do valor. */
    included: "já incluído",
    absent: "não tem",
    rows: {
      gross: "Bruto",
      bonus: "Bônus",
      freight: "Frete",
      commission: "Comissão",
      discount: "Outros descontos",
      net: "Líquido",
    },
    ofGross: (share: string) => `${share} do bruto`,
    nothingDue: "Sem valor a receber",
    priceDay: (day: string, until: string) => `${day}, vale até ${until}`,
    priceDayOnly: (day: string) => `${day}, sem validade`,
    lacks: {
      acceptance: "Falta informar quantos litros o laticínio aceitou.",
      opening: "Falta informar o saldo do lote.",
      freight: "Falta informar o frete.",
      commission: "Falta informar a comissão.",
      discount: "Falta informar um desconto.",
      bonus: "Falta informar o bônus.",
      product: "O preço é de outro produto.",
    } satisfies Partial<Record<Lack, string>>,
    unexplained: "Falta uma informação para esta conta.",
    /** Os dois lados à vista. O que ninguém informou não vale como igual. */
    sides: {
      market: (lot, price) =>
        `A praça não é a mesma. No lote: ${lot ?? "não informada"}. No preço: ${price ?? "não informada"}.`,
      quality: (lot, price) =>
        `A qualidade não é a mesma. No lote: ${lot ?? "não informada"}. No preço: ${price ?? "não informada"}.`,
      category: (lot, price) =>
        `A categoria não é a mesma. No lote: ${lot ?? "não informada"}. No preço: ${price ?? "não informada"}.`,
    } satisfies Sides,
    unit: (price: string, lot: string) => `O preço é por ${price}. O lote é contado em ${lot}.`,
    noValidity: "O preço não diz até quando vale.",
    tooNew: (day: string) => `O preço é de ${day}, depois do dia consultado.`,
    tooOld: (day: string) => `O preço valia até ${day}.`,
    sameDay: "no mesmo dia",
    before: (days: string, one: boolean) => `${days} ${one ? "dia" : "dias"} antes`,
    after: (days: string, one: boolean) => `${days} ${one ? "dia" : "dias"} depois`,
    lastPayment: (letter: string, when: string) =>
      `Com a oferta ${letter}, a fazenda termina de receber ${when}.`,
    payment: (letter: string, when: string) => `O pagamento de ${letter} viria ${when}.`,
  },
  {
    open: "Not entered",
    none: "No calculation",
    pending: "Incomplete",
    included: "already included",
    absent: "none",
    rows: {
      gross: "Gross",
      bonus: "Bonus",
      freight: "Freight",
      commission: "Commission",
      discount: "Other deductions",
      net: "Net",
    },
    ofGross: (share) => `${share} of the gross`,
    nothingDue: "Nothing to receive",
    priceDay: (day, until) => `${day}, valid until ${until}`,
    priceDayOnly: (day) => `${day}, no expiration date`,
    lacks: {
      acceptance: "The liters accepted by the milk plant have not been entered.",
      opening: "The lot balance has not been entered.",
      freight: "The freight has not been entered.",
      commission: "The commission has not been entered.",
      discount: "A deduction has not been entered.",
      bonus: "The bonus has not been entered.",
      product: "The price is for another product.",
    },
    unexplained: "Some information is missing for this calculation.",
    sides: {
      market: (lot, price) =>
        `The market location is not the same. On the lot: ${lot ?? "not provided"}. On the price: ${price ?? "not provided"}.`,
      quality: (lot, price) =>
        `The quality is not the same. On the lot: ${lot ?? "not provided"}. On the price: ${price ?? "not provided"}.`,
      category: (lot, price) =>
        `The category is not the same. On the lot: ${lot ?? "not provided"}. On the price: ${price ?? "not provided"}.`,
    },
    unit: (price, lot) => `The price is per ${price}. The lot is counted in ${lot}.`,
    noValidity: "The price does not say how long it is valid.",
    tooNew: (day) => `The price is from ${day}, after the date you are checking.`,
    tooOld: (day) => `The price was valid until ${day}.`,
    sameDay: "on the same day",
    before: (days, one) => `${days} ${one ? "day" : "days"} earlier`,
    after: (days, one) => `${days} ${one ? "day" : "days"} later`,
    lastPayment: (letter, when) => `With offer ${letter}, the farm gets the last payment ${when}.`,
    payment: (letter, when) => `The payment from ${letter} would arrive ${when}.`,
  },
  {
    open: "Falta ingresar",
    none: "Sin cálculo",
    pending: "Incompleto",
    included: "ya incluido",
    absent: "no tiene",
    rows: {
      gross: "Bruto",
      bonus: "Bonificación",
      freight: "Flete",
      commission: "Comisión",
      discount: "Otros descuentos",
      net: "Neto",
    },
    ofGross: (share) => `${share} del bruto`,
    nothingDue: "Sin valor por cobrar",
    priceDay: (day, until) => `${day}, válido hasta el ${until}`,
    priceDayOnly: (day) => `${day}, sin fecha de validez`,
    lacks: {
      acceptance: "Falta ingresar cuántos litros aceptó la planta procesadora.",
      opening: "Falta ingresar el saldo del lote.",
      freight: "Falta ingresar el flete.",
      commission: "Falta ingresar la comisión.",
      discount: "Falta ingresar un descuento.",
      bonus: "Falta ingresar la bonificación.",
      product: "El precio es de otro producto.",
    },
    unexplained: "Falta información para este cálculo.",
    sides: {
      market: (lot, price) =>
        `La plaza no es la misma. En el lote: ${lot ?? "no informada"}. En el precio: ${price ?? "no informada"}.`,
      quality: (lot, price) =>
        `La calidad no es la misma. En el lote: ${lot ?? "no informada"}. En el precio: ${price ?? "no informada"}.`,
      category: (lot, price) =>
        `La categoría no es la misma. En el lote: ${lot ?? "no informada"}. En el precio: ${price ?? "no informada"}.`,
    },
    unit: (price, lot) => `El precio es por ${price}. El lote se cuenta en ${lot}.`,
    noValidity: "El precio no dice hasta cuándo es válido.",
    tooNew: (day) => `El precio es del ${day}, después de la fecha consultada.`,
    tooOld: (day) => `El precio era válido hasta el ${day}.`,
    sameDay: "el mismo día",
    before: (days, one) => `${days} ${one ? "día" : "días"} antes`,
    after: (days, one) => `${days} ${one ? "día" : "días"} después`,
    lastPayment: (letter, when) => `Con la oferta ${letter}, la finca termina de cobrar ${when}.`,
    payment: (letter, when) => `El pago de ${letter} llegaría ${when}.`,
  },
);

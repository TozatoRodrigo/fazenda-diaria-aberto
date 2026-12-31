import type { ReactNode } from "react";
import { texts } from "./language.js";

export const words = texts(
  {
    title: (told: string) => `Conta para ${told}`,
    /** `at` já vem com o “às”. */
    when: (day: string, at: string) =>
      `Dia consultado: ${day}. Conta feita ${at}. Nada foi gravado.`,
    offersFor: (told: string) => `Ofertas para ${told}`,
    offerFor: (told: string) => `Oferta para ${told}`,
    noneOfTwo: "Nenhuma oferta escolhida. Ajuste a simulação para comparar até duas.",
    noneOfThree: "Nenhuma oferta escolhida. Ajuste a simulação para comparar até três.",
    noOffer: "Nenhuma oferta guardada.",
    addOffer: "Cadastrar oferta",
    adjust: "Ajustar simulação",
    offer: (letter: string) => `Oferta ${letter}`,
    per: (price: string, unit: string) => `${price} por ${unit}`,
    reference: {
      title: "Preço de referência",
      gross: "Bruto de referência",
      open: "Em aberto",
      out: "Fora da soma",
      calculated: (done: string, total: string, one: boolean) =>
        one ? `${done} de ${total} lote calculado` : `${done} de ${total} lotes calculados`,
      mixed: "As respostas não são da mesma seleção. Faça a conta de novo.",
    },
    states: { hypothesis: "Hipótese", incomplete: "Em aberto" },
    table: {
      caption: "Do bruto ao líquido, por oferta",
      price: "Preço",
      priceBy: (unit: string) => `Por ${unit}`,
      quantity: "Quantidade",
      none: "Sem conta",
      due: "Data prevista",
      month: "Mês de referência",
      priceDay: "Dia do preço",
    },
    lacks: {
      hypothesis: (letter: string, day: string) =>
        `Oferta ${letter} é só uma hipótese, com o preço de ${day}`,
      open: (letter: string) => `O líquido da oferta ${letter} está em aberto`,
      addNew: "Cadastrar oferta atualizada",
    },
    gap: {
      open: "Diferença em aberto",
      openWhy: "Só dá para comparar duas contas completas, com preços que valem no dia consultado.",
      same: "Mesmo líquido",
      sameIn: (one: string, other: string) => `Mesmo líquido em ${one} e ${other}`,
      more: (lead: string, value: ReactNode) => (
        <>
          {lead} deixa {value} a mais
        </>
      ),
      moreThan: (lead: string, value: ReactNode, other: string) => (
        <>
          {lead} deixa {value} a mais que {other}
        </>
      ),
      perUnit: (value: string, unit: string) => `São ${value} por ${unit}.`,
      lessThan: (value: string) => `menos de ${value}`,
      nothing: (letter: string) => `Oferta ${letter}: sem valor a receber.`,
      about: "Dias corridos, sem juros. O líquido ainda precisa cobrir o custo de produção.",
    },
    chart: "Do bruto ao líquido",
  },
  {
    title: (told) => `Calculation for ${told}`,
    when: (day, at) => `Date checked: ${day}. Calculation made ${at}. Nothing was saved.`,
    offersFor: (told) => `Offers for ${told}`,
    offerFor: (told) => `Offer for ${told}`,
    noneOfTwo: "No offer chosen. Adjust the simulation to compare up to two.",
    noneOfThree: "No offer chosen. Adjust the simulation to compare up to three.",
    noOffer: "No offers saved.",
    addOffer: "Add offer",
    adjust: "Adjust simulation",
    offer: (letter) => `Offer ${letter}`,
    per: (price, unit) => `${price} per ${unit}`,
    reference: {
      title: "Reference price",
      gross: "Reference gross",
      open: "Incomplete",
      out: "Not in the total",
      calculated: (done, total, one) =>
        one ? `${done} of ${total} lot calculated` : `${done} of ${total} lots calculated`,
      mixed: "The answers are not from the same selection. Run the calculation again.",
    },
    states: { hypothesis: "Hypothesis", incomplete: "Incomplete" },
    table: {
      caption: "From gross to net, by offer",
      price: "Price",
      priceBy: (unit) => `Per ${unit}`,
      quantity: "Quantity",
      none: "No calculation",
      due: "Expected date",
      month: "Reference month",
      priceDay: "Price date",
    },
    lacks: {
      hypothesis: (letter, day) =>
        `Offer ${letter} is only a hypothesis, with the price from ${day}`,
      open: (letter) => `The net of offer ${letter} is incomplete`,
      addNew: "Add an updated offer",
    },
    gap: {
      open: "Difference is incomplete",
      openWhy:
        "You can only compare two complete calculations, with prices that are valid on the date checked.",
      same: "Same net",
      sameIn: (one, other) => `Same net in ${one} and ${other}`,
      more: (lead, value) => (
        <>
          {lead} leaves {value} more
        </>
      ),
      moreThan: (lead, value, other) => (
        <>
          {lead} leaves {value} more than {other}
        </>
      ),
      perUnit: (value, unit) => `That is ${value} per ${unit}.`,
      lessThan: (value) => `less than ${value}`,
      nothing: (letter) => `Offer ${letter}: nothing to receive.`,
      about: "Calendar days, no interest. The net still has to cover the production cost.",
    },
    chart: "From gross to net",
  },
  {
    title: (told) => `Cálculo para ${told}`,
    when: (day, at) => `Día consultado: ${day}. Cálculo hecho ${at}. No se guardó nada.`,
    offersFor: (told) => `Ofertas para ${told}`,
    offerFor: (told) => `Oferta para ${told}`,
    noneOfTwo: "Ninguna oferta elegida. Ajuste la simulación para comparar hasta dos.",
    noneOfThree: "Ninguna oferta elegida. Ajuste la simulación para comparar hasta tres.",
    noOffer: "Ninguna oferta guardada.",
    addOffer: "Registrar oferta",
    adjust: "Ajustar simulación",
    offer: (letter) => `Oferta ${letter}`,
    per: (price, unit) => `${price} por ${unit}`,
    reference: {
      title: "Precio de referencia",
      gross: "Bruto de referencia",
      open: "Incompleto",
      out: "Fuera de la suma",
      calculated: (done, total, one) =>
        one ? `${done} de ${total} lote calculado` : `${done} de ${total} lotes calculados`,
      mixed: "Las respuestas no son de la misma selección. Haga el cálculo de nuevo.",
    },
    states: { hypothesis: "Hipótesis", incomplete: "Incompleto" },
    table: {
      caption: "Del bruto al neto, por oferta",
      price: "Precio",
      priceBy: (unit) => `Por ${unit}`,
      quantity: "Cantidad",
      none: "Sin cálculo",
      due: "Fecha prevista",
      month: "Mes de referencia",
      priceDay: "Fecha del precio",
    },
    lacks: {
      hypothesis: (letter, day) =>
        `La oferta ${letter} es solo una hipótesis, con el precio del ${day}`,
      open: (letter) => `El neto de la oferta ${letter} está incompleto`,
      addNew: "Registrar oferta actualizada",
    },
    gap: {
      open: "Diferencia incompleta",
      openWhy:
        "Solo se pueden comparar dos cálculos completos, con precios que valen en el día consultado.",
      same: "Mismo neto",
      sameIn: (one, other) => `Mismo neto en ${one} y ${other}`,
      more: (lead, value) => (
        <>
          {lead} deja {value} más
        </>
      ),
      moreThan: (lead, value, other) => (
        <>
          {lead} deja {value} más que {other}
        </>
      ),
      perUnit: (value, unit) => `Son ${value} por ${unit}.`,
      lessThan: (value) => `menos de ${value}`,
      nothing: (letter) => `Oferta ${letter}: sin valor por cobrar.`,
      about: "Días corridos, sin intereses. El neto aún tiene que cubrir el costo de producción.",
    },
    chart: "Del bruto al neto",
  },
);

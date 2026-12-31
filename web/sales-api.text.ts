import { texts } from "./language.js";
import type { Sale } from "./sales-api.js";

export const words = texts(
  {
    states: {
      reserved: "Reservada",
      part_delivered: "Entregue em parte",
      delivered: "Entregue",
      settled: "Acerto feito",
      part_paid: "Recebida em parte",
      paid: "Recebida",
      cancelled: "Cancelada",
    } satisfies Record<Sale["state"], string>,
    /** O leite já retirado é entregue na coleta. */
    collected: "Leite já retirado. Falta o acerto",
    /** Por que uma oferta não vira venda agora. */
    whyNot: {
      disputed: (litres: string) =>
        `Há ${litres} em discussão nesta coleta. Resolva o aceite antes de vender.`,
      noValidity: "Esta oferta não diz até quando vale. Peça a validade ao comprador.",
      expired: (day: string) => `Esta oferta valia até ${day}. Peça outra ao comprador.`,
      future: (day: string) => `Esta oferta só vale a partir de ${day}.`,
      incomplete: "Falta informação para fechar a conta desta oferta.",
      hypothesis:
        "Esta conta é só uma hipótese: a oferta não valia no dia consultado. Refaça com o dia de hoje.",
      nothingLeft: "Nesta oferta não sobra valor a receber.",
    },
    withdrew: "O comprador desistiu",
    becauseWithdrew: "Motivo: o comprador desistiu.",
  },
  {
    states: {
      reserved: "Reserved",
      part_delivered: "Partly delivered",
      delivered: "Delivered",
      settled: "Settlement done",
      part_paid: "Partly paid",
      paid: "Paid in full",
      cancelled: "Canceled",
    },
    collected: "Milk already taken out. The settlement is still to do",
    whyNot: {
      disputed: (litres) =>
        `This milk pickup has ${litres} in dispute. Resolve the accepted liters before selling.`,
      noValidity: "This offer does not say how long it is valid. Ask the buyer for the date.",
      expired: (day) => `This offer was valid until ${day}. Ask the buyer for another one.`,
      future: (day) => `This offer is only valid from ${day}.`,
      incomplete: "Information is missing to finish the calculation for this offer.",
      hypothesis:
        "This calculation is only a hypothesis: the offer was not valid on the date you checked. Do it again with today's date.",
      nothingLeft: "This offer leaves no amount to receive.",
    },
    withdrew: "The buyer withdrew",
    becauseWithdrew: "Reason: the buyer withdrew.",
  },
  {
    states: {
      reserved: "Reservada",
      part_delivered: "Entregada en parte",
      delivered: "Entregada",
      settled: "Liquidación hecha",
      part_paid: "Cobrada en parte",
      paid: "Cobrada",
      cancelled: "Cancelada",
    },
    collected: "Leche ya retirada. Falta la liquidación",
    whyNot: {
      disputed: (litres) =>
        `Hay ${litres} en disputa en esta recolección. Resuelva los litros aceptados antes de vender.`,
      noValidity:
        "Esta oferta no dice hasta cuándo es válida. Pida la fecha de validez al comprador.",
      expired: (day) => `Esta oferta era válida hasta el ${day}. Pida otra al comprador.`,
      future: (day) => `Esta oferta solo es válida a partir del ${day}.`,
      incomplete: "Falta información para completar el cálculo de esta oferta.",
      hypothesis:
        "Este cálculo es solo una hipótesis: la oferta no era válida en la fecha consultada. Hágalo de nuevo con la fecha de hoy.",
      nothingLeft: "Con esta oferta no queda valor por cobrar.",
    },
    withdrew: "El comprador desistió",
    becauseWithdrew: "Motivo: el comprador desistió.",
  },
);

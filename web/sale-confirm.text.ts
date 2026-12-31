import type { Problem, Rule } from "./api.js";
import { texts } from "./language.js";
import type { Told } from "./trade.js";

type Refusal = Problem | Rule;

export const words = texts(
  {
    title: "Confirmar venda",
    back: "Voltar à simulação",
    check: "Confira o combinado",
    pickup: (day: string) => `Coleta de ${day}`,
    day: "Dia da venda",
    doing: "Confirmando",
    unsure: "Ainda sem confirmação",
    beforeOpening: "Neste dia o lote ainda não tinha saldo informado. Escolha um dia depois.",
    beforeTaken: (day: string) =>
      `O leite saiu do tanque em ${day}. Escolha esse dia ou um depois.`,
    /** O que muda ao confirmar. */
    links:
      "O leite já saiu do tanque. Confirmar liga esta coleta à venda, sem reservar nem retirar mais nada.",
    keeps: (quantity: string, buyer: string) =>
      `Ao confirmar, o lote guarda ${quantity} para ${buyer}. Nada sai dele agora e nenhum recebimento é lançado.`,
    waiting: {
      NO_ANSWER:
        "O sistema não respondeu, e a venda pode ter sido guardada ou não. Tente de novo: a venda não entra duas vezes.",
      UNAVAILABLE:
        "O sistema está fora do ar. Espere um pouco. Tente de novo: a venda não entra duas vezes.",
      RATE_LIMITED:
        "Foram muitas tentativas. Espere um pouco. Tente de novo: a venda não entra duas vezes.",
    } satisfies Partial<Record<Refusal, string>>,
    /** Por que o servidor não aceitou o que a pessoa viu na simulação. */
    refused: {
      VERSION_CONFLICT: [
        "O lote mudou depois da simulação",
        "Outra pessoa ou outra aba mexeu antes. Nada foi reservado. Reveja a conta com o lote como está agora.",
      ],
      INSUFFICIENT_STOCK: [
        "Não há mais tudo isso livre",
        "Nada foi reservado. Reveja a quantidade com o saldo de agora.",
      ],
      EXPIRED_OFFER: [
        "Esta oferta não vale mais",
        "Nada foi reservado. Reveja a simulação com uma oferta que ainda vale.",
      ],
      INCOMPLETE_DATA: [
        "Falta informação nesta conta",
        "Nada foi reservado. Reveja a simulação para saber o que falta.",
      ],
      INVALID_STATE: [
        "A conta não é mais a mesma",
        "O valor, as parcelas ou o que está à venda mudou. Nada foi reservado. Reveja a simulação antes de confirmar.",
      ],
    } satisfies Partial<Record<Refusal, Told>>,
    /** A coleta não tem saldo: o que muda nela é o aceite. */
    pickupChanged: [
      "A coleta mudou depois da simulação",
      "Outra pessoa ou outra aba mexeu antes. Nada foi gravado. Reveja a conta com o aceite de agora.",
    ] satisfies Told,
    notConfirmed: [
      "A venda não foi confirmada",
      "O sistema não aceitou estes dados. Nada foi reservado. Reveja a simulação.",
    ] satisfies Told,
    forbidden: "Sem permissão",
    mayNot: "Este acesso não pode confirmar vendas. Nada foi gravado agora.",
    arrived: "O primeiro envio já tinha chegado",
    arrivedHow: "Veja nas vendas como ela ficou antes de confirmar outra.",
    seeSales: "Ver as vendas",
    review: "Rever simulação",
    starts: "A venda começa na simulação",
    startsLot:
      "Faça a conta do lote e escolha a oferta que quer confirmar. Se você já confirmou, a venda está na lista.",
    startsPickup:
      "Faça a conta da coleta e escolha a oferta que quer confirmar. Se você já confirmou, a venda está na lista.",
    simulateSale: "Simular venda",
    simulateSettlement: "Simular acerto",
  },
  {
    title: "Confirm sale",
    back: "Back to the simulation",
    check: "Check what was agreed",
    pickup: (day) => `Milk pickup on ${day}`,
    day: "Sale date",
    doing: "Confirming",
    unsure: "Not confirmed yet",
    beforeOpening: "On this date the lot had no balance entered yet. Choose a later date.",
    beforeTaken: (day) => `The milk left the bulk tank on ${day}. Choose that date or a later one.`,
    links:
      "The milk already left the bulk tank. Confirming links this milk pickup to the sale and does not reserve or take out anything else.",
    keeps: (quantity, buyer) =>
      `When you confirm, the lot holds ${quantity} for ${buyer}. Nothing leaves it now and no payment received is recorded.`,
    waiting: {
      NO_ANSWER:
        "The system did not respond, and the sale may or may not have been saved. Try again: the sale will not be saved twice.",
      UNAVAILABLE:
        "The system is down. Wait a moment. Try again: the sale will not be saved twice.",
      RATE_LIMITED:
        "There were too many attempts. Wait a moment. Try again: the sale will not be saved twice.",
    },
    refused: {
      VERSION_CONFLICT: [
        "The lot changed after the simulation",
        "Another person or another tab changed it first. Nothing was reserved. Review the calculation with the lot as it is now.",
      ],
      INSUFFICIENT_STOCK: [
        "That much is no longer available",
        "Nothing was reserved. Review the quantity with the current balance.",
      ],
      EXPIRED_OFFER: [
        "This offer is no longer valid",
        "Nothing was reserved. Review the simulation with an offer that is still valid.",
      ],
      INCOMPLETE_DATA: [
        "Information is missing in this calculation",
        "Nothing was reserved. Review the simulation to see what is missing.",
      ],
      INVALID_STATE: [
        "The calculation is no longer the same",
        "The amount, the installments or what is for sale changed. Nothing was reserved. Review the simulation before confirming.",
      ],
    },
    pickupChanged: [
      "The milk pickup changed after the simulation",
      "Another person or another tab changed it first. Nothing was saved. Review the calculation with the liters accepted now.",
    ],
    notConfirmed: [
      "The sale was not confirmed",
      "The system did not accept this data. Nothing was reserved. Review the simulation.",
    ],
    forbidden: "Not allowed",
    mayNot: "This account is not allowed to confirm sales. Nothing was saved now.",
    arrived: "The first submission had already arrived",
    arrivedHow: "See in the sales how it looks now before confirming another one.",
    seeSales: "See the sales",
    review: "Review simulation",
    starts: "A sale starts in the simulation",
    startsLot:
      "Do the calculation for the lot and choose the offer you want to confirm. If you already confirmed, the sale is in the list.",
    startsPickup:
      "Do the calculation for the milk pickup and choose the offer you want to confirm. If you already confirmed, the sale is in the list.",
    simulateSale: "Simulate sale",
    simulateSettlement: "Simulate settlement",
  },
  {
    title: "Confirmar venta",
    back: "Volver a la simulación",
    check: "Revise lo acordado",
    pickup: (day) => `Recolección del ${day}`,
    day: "Fecha de la venta",
    doing: "Confirmando",
    unsure: "Aún sin confirmación",
    beforeOpening: "En esta fecha el lote aún no tenía saldo ingresado. Elija una fecha posterior.",
    beforeTaken: (day) => `La leche salió del tanque el ${day}. Elija esa fecha o una posterior.`,
    links:
      "La leche ya salió del tanque. Confirmar vincula esta recolección a la venta, sin reservar ni retirar nada más.",
    keeps: (quantity, buyer) =>
      `Al confirmar, el lote reserva ${quantity} para ${buyer}. Nada sale de él ahora y no se registra ningún cobro.`,
    waiting: {
      NO_ANSWER:
        "El sistema no respondió, y la venta puede haberse guardado o no. Intente de nuevo: la venta no se guarda dos veces.",
      UNAVAILABLE:
        "El sistema no está disponible. Espere un poco. Intente de nuevo: la venta no se guarda dos veces.",
      RATE_LIMITED:
        "Hubo demasiados intentos. Espere un poco. Intente de nuevo: la venta no se guarda dos veces.",
    },
    refused: {
      VERSION_CONFLICT: [
        "El lote cambió después de la simulación",
        "Otra persona u otra pestaña lo cambió antes. No se reservó nada. Revise el cálculo con el lote como está ahora.",
      ],
      INSUFFICIENT_STOCK: [
        "Ya no hay todo eso libre",
        "No se reservó nada. Revise la cantidad con el saldo de ahora.",
      ],
      EXPIRED_OFFER: [
        "Esta oferta ya no es válida",
        "No se reservó nada. Revise la simulación con una oferta que siga siendo válida.",
      ],
      INCOMPLETE_DATA: [
        "Falta información en este cálculo",
        "No se reservó nada. Revise la simulación para saber qué falta.",
      ],
      INVALID_STATE: [
        "El cálculo ya no es el mismo",
        "Cambió el valor, las cuotas o lo que está en venta. No se reservó nada. Revise la simulación antes de confirmar.",
      ],
    },
    pickupChanged: [
      "La recolección cambió después de la simulación",
      "Otra persona u otra pestaña la cambió antes. No se guardó nada. Revise el cálculo con los litros aceptados ahora.",
    ],
    notConfirmed: [
      "La venta no se confirmó",
      "El sistema no aceptó estos datos. No se reservó nada. Revise la simulación.",
    ],
    forbidden: "Sin permiso",
    mayNot: "Este acceso no tiene permiso para confirmar ventas. No se guardó nada ahora.",
    arrived: "El primer envío ya había llegado",
    arrivedHow: "Vea en las ventas cómo quedó antes de confirmar otra.",
    seeSales: "Ver las ventas",
    review: "Revisar simulación",
    starts: "La venta empieza en la simulación",
    startsLot:
      "Haga el cálculo del lote y elija la oferta que quiere confirmar. Si ya confirmó, la venta está en la lista.",
    startsPickup:
      "Haga el cálculo de la recolección y elija la oferta que quiere confirmar. Si ya confirmó, la venta está en la lista.",
    simulateSale: "Simular venta",
    simulateSettlement: "Simular liquidación",
  },
);

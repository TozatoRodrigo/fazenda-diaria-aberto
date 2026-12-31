import type { Problem, Rule } from "./api.js";
import { texts } from "./language.js";
import type { Saved } from "./sale-sheet.js";
import type { Told } from "./trade.js";

export const words = texts(
  {
    title: "Venda",
    toSales: "Voltar às vendas",
    collected: "Leite já coletado",
    loading: "Abrindo a venda…",
    confirmed: "Venda confirmada",
    saved: {
      cancelled: "Venda cancelada",
      delivered: "Entrega guardada",
      closed: "Restante encerrado",
    } satisfies Record<Saved, string>,
    failed: "Não foi possível abrir a venda",
    seePickup: "Ver a coleta deste leite",
    agreed: "O combinado",
    /** O que a confirmação fez, sem prometer o que ainda não aconteceu. */
    alreadyOut: "O leite já tinha saído do tanque. Nada mais foi reservado nem retirado.",
    kept: (quantity: string, buyer: string) =>
      `O lote guarda ${quantity} para ${buyer}. Nada saiu dele ainda.`,
    gone: "Esta venda não está disponível",
    goneHow: "Confira o endereço ou procure na lista.",
    seeSales: "Ver as vendas",
    amounts: {
      accepted: "Aceito na coleta",
      toDeliver: "A entregar",
      reserved: "Reservado",
      delivered: "Entregue",
      received: "Recebido",
    },
    ended: {
      cancellation: (alias: string, day: string, hour: string) =>
        `Cancelada por ${alias}, ${day}, ${hour}.`,
      closure: (alias: string, day: string, hour: string) =>
        `Encerrada por ${alias}, ${day}, ${hour}.`,
      pickup: "O tanque não mudou, e a coleta pode entrar em outra venda.",
      free: (quantity: string) => `Voltou a ficar livre: ${quantity}.`,
      notDelivered: (quantity: string) => `Não entregue, de volta ao que está livre: ${quantity}.`,
    },
    lot: {
      loading: "Buscando o saldo do lote…",
      failed: "Não foi possível ler o saldo do lote agora.",
      again: "Ler o saldo de novo",
      unknown: "O lote está sem saldo informado.",
      now: (quantity: string, reserved: string, free: string) => (
        <>
          Agora no lote: {quantity}, {reserved} com reserva e <strong>{free} para vender</strong>.
        </>
      ),
      see: "Ver o lote",
    },
    cancel: {
      title: "Cancelamento",
      settled: "O acerto já foi feito. Esta venda não pode mais ser cancelada.",
      delivered: "Já houve entrega. Esta venda não pode mais ser cancelada.",
      pickReason: "Escolha o motivo do cancelamento.",
      ask: "Cancelar esta venda?",
      pickup: "O tanque e a coleta não mudam. A coleta pode entrar em outra venda.",
      frees: (quantity: string) => `O lote volta a ter ${quantity} a mais para vender.`,
      stays: "A venda continua no histórico, como cancelada.",
      why: "Por que cancelar?",
      busy: "Cancelando…",
      again: "Tentar de novo",
      confirm: "Cancelar venda",
      keep: "Manter a venda",
      intro: "Se a venda não vai acontecer, desfaça e diga o motivo.",
      open: "Cancelar esta venda",
    },
    /** Recusas em que reler mostra o que a pessoa precisa para decidir de novo. */
    changed: {
      VERSION_CONFLICT: [
        "Esta venda já mudou",
        "Outra pessoa ou outra aba mexeu antes. O cancelamento não foi gravado. Releia antes de decidir.",
      ],
      KEY_CONFLICT: [
        "O primeiro envio já tinha chegado",
        "Releia a venda para ver como ela ficou.",
      ],
      INVALID_STATE: [
        "Esta venda não pode mais ser cancelada",
        "Ela já foi cancelada, ou alguma entrega ou acerto já foi guardado. Nada mudou agora. Releia a venda.",
      ],
      NOT_FOUND: [
        "Esta venda não está mais disponível",
        "Nada foi gravado. Releia para ver o que mudou.",
      ],
    } satisfies Partial<Record<Problem | Rule, Told>>,
    reread: "Reler a venda",
    unsure: "Ainda sem confirmação",
    forbidden: "Sem permissão",
    mayNot: "Este acesso não pode cancelar vendas. Nada foi gravado.",
    notCancelled: "A venda não foi cancelada",
  },
  {
    title: "Sale",
    toSales: "Back to the sales",
    collected: "Milk already picked up",
    loading: "Opening the sale…",
    confirmed: "Sale confirmed",
    saved: {
      cancelled: "Sale canceled",
      delivered: "Delivery saved",
      closed: "The rest was closed out",
    },
    failed: "Could not open the sale",
    seePickup: "See the pickup of this milk",
    agreed: "What was agreed",
    alreadyOut: "The milk had already left the bulk tank. Nothing else was reserved or taken out.",
    kept: (quantity, buyer) =>
      `The lot is holding ${quantity} for ${buyer}. Nothing has left it yet.`,
    gone: "This sale is not available",
    goneHow: "Check the address or look for it in the list.",
    seeSales: "See the sales",
    amounts: {
      accepted: "Accepted at the milk pickup",
      toDeliver: "To deliver",
      reserved: "Reserved",
      delivered: "Delivered",
      received: "Payment received",
    },
    ended: {
      cancellation: (alias, day, hour) => `Canceled by ${alias}, ${day}, ${hour}.`,
      closure: (alias, day, hour) => `Closed out by ${alias}, ${day}, ${hour}.`,
      pickup: "The bulk tank did not change, and the milk pickup can go into another sale.",
      free: (quantity) => `Available again: ${quantity}.`,
      notDelivered: (quantity) => `Not delivered, available again: ${quantity}.`,
    },
    lot: {
      loading: "Loading the balance of the lot…",
      failed: "Could not read the balance of the lot right now.",
      again: "Read the balance again",
      unknown: "The lot has no balance entered.",
      now: (quantity, reserved, free) => (
        <>
          Now in the lot: {quantity}, {reserved} reserved and <strong>{free} to sell</strong>.
        </>
      ),
      see: "See the lot",
    },
    cancel: {
      title: "Cancellation",
      settled: "The settlement is already done. This sale can no longer be canceled.",
      delivered: "There was already a delivery. This sale can no longer be canceled.",
      pickReason: "Choose the reason for canceling.",
      ask: "Cancel this sale?",
      pickup:
        "The bulk tank and the milk pickup do not change. The milk pickup can go into another sale.",
      frees: (quantity) => `The lot goes back to having ${quantity} more to sell.`,
      stays: "The sale stays in the history, as canceled.",
      why: "Why cancel?",
      busy: "Canceling…",
      again: "Try again",
      confirm: "Cancel sale",
      keep: "Keep the sale",
      intro: "If the sale is not going to happen, undo it and give the reason.",
      open: "Cancel this sale",
    },
    changed: {
      VERSION_CONFLICT: [
        "This sale has already changed",
        "Another person or another tab changed it first. The cancellation was not saved. Reload before deciding.",
      ],
      KEY_CONFLICT: [
        "The first submission had already arrived",
        "Reload the sale to see how it looks now.",
      ],
      INVALID_STATE: [
        "This sale can no longer be canceled",
        "It was already canceled, or a delivery or settlement was already saved. Nothing changed now. Reload the sale.",
      ],
      NOT_FOUND: [
        "This sale is no longer available",
        "Nothing was saved. Reload to see what changed.",
      ],
    },
    reread: "Reload the sale",
    unsure: "Not confirmed yet",
    forbidden: "Not allowed",
    mayNot: "This account is not allowed to cancel sales. Nothing was saved.",
    notCancelled: "The sale was not canceled",
  },
  {
    title: "Venta",
    toSales: "Volver a las ventas",
    collected: "Leche ya recolectada",
    loading: "Abriendo la venta…",
    confirmed: "Venta confirmada",
    saved: {
      cancelled: "Venta cancelada",
      delivered: "Entrega guardada",
      closed: "El resto se cerró",
    },
    failed: "No se pudo abrir la venta",
    seePickup: "Ver la recolección de esta leche",
    agreed: "Lo acordado",
    alreadyOut: "La leche ya había salido del tanque. No se reservó ni se retiró nada más.",
    kept: (quantity, buyer) =>
      `El lote reserva ${quantity} para ${buyer}. Aún no salió nada de él.`,
    gone: "Esta venta no está disponible",
    goneHow: "Revise la dirección o búsquela en la lista.",
    seeSales: "Ver las ventas",
    amounts: {
      accepted: "Aceptado en la recolección",
      toDeliver: "Por entregar",
      reserved: "Reservado",
      delivered: "Entregado",
      received: "Cobrado",
    },
    ended: {
      cancellation: (alias, day, hour) => `Cancelada por ${alias}, ${day}, ${hour}.`,
      closure: (alias, day, hour) => `Cerrada por ${alias}, ${day}, ${hour}.`,
      pickup: "El tanque no cambió, y la recolección puede entrar en otra venta.",
      free: (quantity) => `Volvió a quedar libre: ${quantity}.`,
      notDelivered: (quantity) => `Sin entregar, vuelve a quedar libre: ${quantity}.`,
    },
    lot: {
      loading: "Buscando el saldo del lote…",
      failed: "No se pudo leer el saldo del lote ahora.",
      again: "Leer el saldo de nuevo",
      unknown: "El lote no tiene saldo ingresado.",
      now: (quantity, reserved, free) => (
        <>
          Ahora en el lote: {quantity}, {reserved} con reserva y <strong>{free} para vender</strong>
          .
        </>
      ),
      see: "Ver el lote",
    },
    cancel: {
      title: "Cancelación",
      settled: "La liquidación ya está hecha. Esta venta ya no se puede cancelar.",
      delivered: "Ya hubo una entrega. Esta venta ya no se puede cancelar.",
      pickReason: "Elija el motivo de la cancelación.",
      ask: "¿Cancelar esta venta?",
      pickup: "El tanque y la recolección no cambian. La recolección puede entrar en otra venta.",
      frees: (quantity) => `El lote vuelve a tener ${quantity} más para vender.`,
      stays: "La venta sigue en el historial, como cancelada.",
      why: "¿Por qué cancelar?",
      busy: "Cancelando…",
      again: "Intentar de nuevo",
      confirm: "Cancelar venta",
      keep: "Mantener la venta",
      intro: "Si la venta no va a ocurrir, deshágala e indique el motivo.",
      open: "Cancelar esta venta",
    },
    changed: {
      VERSION_CONFLICT: [
        "Esta venta ya cambió",
        "Otra persona u otra pestaña la cambió antes. La cancelación no se guardó. Vuelva a leer antes de decidir.",
      ],
      KEY_CONFLICT: [
        "El primer envío ya había llegado",
        "Vuelva a leer la venta para ver cómo quedó.",
      ],
      INVALID_STATE: [
        "Esta venta ya no se puede cancelar",
        "Ya fue cancelada, o ya se guardó alguna entrega o liquidación. Nada cambió ahora. Vuelva a leer la venta.",
      ],
      NOT_FOUND: [
        "Esta venta ya no está disponible",
        "No se guardó nada. Vuelva a leer para ver qué cambió.",
      ],
    },
    reread: "Volver a leer la venta",
    unsure: "Aún sin confirmación",
    forbidden: "Sin permiso",
    mayNot: "Este acceso no tiene permiso para cancelar ventas. No se guardó nada.",
    notCancelled: "La venta no se canceló",
  },
);

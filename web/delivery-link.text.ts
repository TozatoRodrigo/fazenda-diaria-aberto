import type { Problem, Rule } from "./api.js";
import { texts } from "./language.js";
import type { Told } from "./trade.js";

type Refusal = Problem | Rule;

export const words = texts(
  {
    /** O leite sai do tanque. O gado sai do lote. */
    tank: {
      loading: "Buscando se há venda deste tanque…",
      about:
        "Este tanque tem venda esperando entrega. Se for dela, ligue aqui: a quantidade sai uma vez só. Se não for, aprove como sempre.",
    },
    lot: {
      loading: "Buscando se há venda deste lote…",
      about:
        "Este lote tem venda esperando entrega. Se for dela, ligue aqui: a quantidade sai uma vez só. Se não for, aprove como sempre.",
    },
    notOpened: "Não foi possível abrir a venda escolhida. Nada foi gravado.",
    search: "Buscar vendas de novo",
    noLonger: "A venda escolhida já não espera esta entrega. Confira antes de aprovar.",
    back: "Voltar à decisão",
    failed: "Não foi possível ver se esta saída é de uma venda",
    failedWhy: "Se for, aprovar assim não diminui o que falta entregar. Busque antes de aprovar.",
    title: "Esta saída é de uma venda?",
    saleOf: (day: string) => `Venda de ${day}`,
    left: (quantity: string) => `Falta entregar: ${quantity}`,
    link: "Ligar a esta venda",
    distinct: "Você confirmou que as saídas são distintas.",
    saving: "Guardando…",
    again: "Tentar de novo",
    approve: "Aprovar e entregar",
    correct: "Voltar e corrigir",
    deliver: (quantity: string) => `Entregar ${quantity}`,
    old: "A venda mudou. Confira de novo o que falta antes de confirmar.",
    alike: "A entrega não foi gravada. Confira antes de decidir.",
    check: "Conferir entrega",
    other: "Não é desta venda",
    soldTo: (day: string, buyer: string) => `Venda de ${day} para ${buyer}.`,
    changed: {
      VERSION_CONFLICT: [
        "O registro ou a venda já mudou",
        "Outra pessoa ou outra aba mexeu antes. Nada foi gravado. Releia antes de decidir.",
      ],
      KEY_CONFLICT: ["O primeiro envio já tinha chegado", "Releia para ver como o registro ficou."],
      INVALID_STATE: [
        "A venda não aceitou esta saída",
        "O registro ou o que falta entregar pode ter mudado. Nada foi gravado. Releia e confira a quantidade.",
      ],
      NOT_FOUND: [
        "Este registro não está mais disponível",
        "Nada foi gravado. Releia para ver o que mudou.",
      ],
    } satisfies Partial<Record<Refusal, Told>>,
    /** `ask` é a frase inteira do tipo de registro: “Confira se é o mesmo gado antes de aprovar.”. */
    suspected: (ask: string) => `Nada foi gravado. ${ask}`,
    reread: "Reler o registro",
    forbidden: "Sem permissão",
    refused: "A entrega não foi gravada",
    refusals: {
      FORBIDDEN: "Este acesso não pode registrar entregas. Nada foi gravado.",
      INCOMPLETE_DATA:
        "Falta informação no registro ou no saldo do lote. Nada foi gravado. Feche esta parte e corrija antes de entregar.",
      BEFORE_OPENING:
        "O saldo do lote foi contado depois deste dia e já considera esta saída. Nada foi gravado.",
      INSUFFICIENT_STOCK: "O lote não tem tudo isso agora. Nada foi gravado. Confira o saldo dele.",
      FUTURE_DAY: "O dia desta saída ainda não chegou na fazenda. Nada foi gravado.",
    } satisfies Partial<Record<Refusal, string>>,
  },
  {
    tank: {
      loading: "Checking whether this bulk tank has a sale…",
      about:
        "This bulk tank has a sale waiting for delivery. If this exit is for that sale, link it here: the quantity comes out only once. If not, approve as usual.",
    },
    lot: {
      loading: "Checking whether this lot has a sale…",
      about:
        "This lot has a sale waiting for delivery. If this exit is for that sale, link it here: the quantity comes out only once. If not, approve as usual.",
    },
    notOpened: "Could not open the sale you chose. Nothing was saved.",
    search: "Load the sales again",
    noLonger: "The sale you chose is no longer waiting for this delivery. Check before approving.",
    back: "Back to the decision",
    failed: "Could not see whether this exit is for a sale",
    failedWhy:
      "If it is, approving it this way does not reduce what is left to deliver. Load the sales before approving.",
    title: "Is this exit for a sale?",
    saleOf: (day) => `Sale dated ${day}`,
    left: (quantity) => `Left to deliver: ${quantity}`,
    link: "Link to this sale",
    distinct: "You confirmed that the exits are different.",
    saving: "Saving…",
    again: "Try again",
    approve: "Approve and deliver",
    correct: "Go back and correct",
    deliver: (quantity) => `Deliver ${quantity}`,
    old: "The sale has changed. Check again what is left before confirming.",
    alike: "The delivery was not saved. Check before deciding.",
    check: "Review delivery",
    other: "Not for this sale",
    soldTo: (day, buyer) => `Sale dated ${day} to ${buyer}.`,
    changed: {
      VERSION_CONFLICT: [
        "The record or the sale has already changed",
        "Another person or another tab changed it first. Nothing was saved. Reload before deciding.",
      ],
      KEY_CONFLICT: [
        "The first submission had already arrived",
        "Reload the record to see how it looks now.",
      ],
      INVALID_STATE: [
        "The sale did not accept this exit",
        "The record or what is left to deliver may have changed. Nothing was saved. Reload and check the quantity.",
      ],
      NOT_FOUND: [
        "This record is no longer available",
        "Nothing was saved. Reload to see what changed.",
      ],
    },
    suspected: (ask) => `Nothing was saved. ${ask}`,
    reread: "Reload the record",
    forbidden: "Not allowed",
    refused: "The delivery was not saved",
    refusals: {
      FORBIDDEN: "This account is not allowed to record deliveries. Nothing was saved.",
      INCOMPLETE_DATA:
        "Information is missing in the record or in the lot balance. Nothing was saved. Close this part and correct it before delivering.",
      BEFORE_OPENING:
        "The lot balance was counted after this day and already includes this exit. Nothing was saved.",
      INSUFFICIENT_STOCK:
        "The lot does not have that much now. Nothing was saved. Check its balance.",
      FUTURE_DAY: "The day of this exit has not started yet at the farm. Nothing was saved.",
    },
  },
  {
    tank: {
      loading: "Buscando si hay una venta de este tanque…",
      about:
        "Este tanque tiene una venta en espera de entrega. Si es de ella, vincúlela aquí: la cantidad sale una sola vez. Si no, apruebe como siempre.",
    },
    lot: {
      loading: "Buscando si hay una venta de este lote…",
      about:
        "Este lote tiene una venta en espera de entrega. Si es de ella, vincúlela aquí: la cantidad sale una sola vez. Si no, apruebe como siempre.",
    },
    notOpened: "No se pudo abrir la venta elegida. No se guardó nada.",
    search: "Buscar las ventas de nuevo",
    noLonger: "La venta elegida ya no espera esta entrega. Revise antes de aprobar.",
    back: "Volver a la decisión",
    failed: "No se pudo ver si esta salida es de una venta",
    failedWhy: "Si lo es, aprobarla así no reduce lo que falta entregar. Busque antes de aprobar.",
    title: "¿Esta salida es de una venta?",
    saleOf: (day) => `Venta del ${day}`,
    left: (quantity) => `Falta entregar: ${quantity}`,
    link: "Vincular a esta venta",
    distinct: "Usted confirmó que las salidas son distintas.",
    saving: "Guardando…",
    again: "Intentar de nuevo",
    approve: "Aprobar y entregar",
    correct: "Volver y corregir",
    deliver: (quantity) => `Entregar ${quantity}`,
    old: "La venta cambió. Revise de nuevo lo que falta antes de confirmar.",
    alike: "La entrega no se guardó. Revise antes de decidir.",
    check: "Revisar entrega",
    other: "No es de esta venta",
    soldTo: (day, buyer) => `Venta del ${day} a ${buyer}.`,
    changed: {
      VERSION_CONFLICT: [
        "El registro o la venta ya cambió",
        "Otra persona u otra pestaña lo cambió antes. No se guardó nada. Vuelva a leer antes de decidir.",
      ],
      KEY_CONFLICT: [
        "El primer envío ya había llegado",
        "Vuelva a leer para ver cómo quedó el registro.",
      ],
      INVALID_STATE: [
        "La venta no aceptó esta salida",
        "El registro o lo que falta entregar puede haber cambiado. No se guardó nada. Vuelva a leer y revise la cantidad.",
      ],
      NOT_FOUND: [
        "Este registro ya no está disponible",
        "No se guardó nada. Vuelva a leer para ver qué cambió.",
      ],
    },
    suspected: (ask) => `No se guardó nada. ${ask}`,
    reread: "Volver a leer el registro",
    forbidden: "Sin permiso",
    refused: "La entrega no se guardó",
    refusals: {
      FORBIDDEN: "Este acceso no tiene permiso para registrar entregas. No se guardó nada.",
      INCOMPLETE_DATA:
        "Falta información en el registro o en el saldo del lote. No se guardó nada. Cierre esta parte y corrija antes de entregar.",
      BEFORE_OPENING:
        "El saldo del lote se contó después de este día y ya incluye esta salida. No se guardó nada.",
      INSUFFICIENT_STOCK: "El lote no tiene todo eso ahora. No se guardó nada. Revise su saldo.",
      FUTURE_DAY: "El día de esta salida aún no llegó a la finca. No se guardó nada.",
    },
  },
);

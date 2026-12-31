import type { Problem, Rule } from "./api.js";
import { texts } from "./language.js";
import type { Told } from "./trade.js";

type Refusal = Problem | Rule;

export const words = texts(
  {
    title: "Registrar entrega",
    distinct: "Você confirmou que a saída anotada e esta entrega são distintas.",
    saving: "Guardando…",
    again: "Tentar de novo",
    confirm: "Confirmar entrega",
    correct: "Voltar e corrigir",
    old: "A venda mudou. Confira de novo o que falta antes de confirmar.",
    heads: "Quantas cabeças saíram",
    bags: "Quantas sacas de 60\u00a0kg saíram",
    left: (quantity: string) => `Falta entregar: ${quantity}.`,
    check: "Conferir entrega",
    close: "Fechar",
    day: "Dia da entrega",
    milk: {
      loading: "Buscando as coletas do tanque…",
      failed: "Não foi possível buscar as coletas",
      which: "Qual coleta foi entregue?",
      hint: "A quantidade e o dia são os da coleta.",
    },
    cattle: {
      loading: "Buscando as saídas do dia…",
      failed: "Não foi possível ver se este gado já saiu do lote",
      which: "Este gado já saiu do lote?",
      hint: "Se a saída já foi conferida, escolha qual é. Assim o gado não sai duas vezes.",
    },
    none: "Nenhuma coleta para esta venda",
    tooBig: "As coletas conferidas têm mais litros do que falta entregar.",
    noneYet:
      "O leite se entrega a partir de uma coleta já conferida, do dia da venda em diante. Anote a coleta ou confira a que está esperando.",
    pending: "Ver o que falta conferir",
    stillThere: "Não, ainda está no lote",
    changed: {
      VERSION_CONFLICT: [
        "Esta venda já mudou",
        "Outra pessoa ou outra aba mexeu antes. Esta entrega não foi gravada. Releia antes de decidir.",
      ],
      KEY_CONFLICT: [
        "O primeiro envio já tinha chegado",
        "Releia a venda para ver como ela ficou.",
      ],
      INVALID_STATE: [
        "A venda não aceitou esta entrega",
        "O que falta entregar pode ter mudado. Nada foi gravado. Releia a venda e confira a quantidade e o dia.",
      ],
      NOT_FOUND: [
        "Esta venda não está mais disponível",
        "Nada foi gravado. Releia para ver o que mudou.",
      ],
    } satisfies Partial<Record<Refusal, Told>>,
    alreadyLinked: [
      "Esta saída não serve para a entrega",
      "Ela pode já estar em outra entrega, e a mesma saída não conta duas vezes. Nada foi gravado. Releia a venda.",
    ] satisfies Told,
    reread: "Reler a venda",
    forbidden: "Sem permissão",
    refused: "A entrega não foi gravada",
    refusals: {
      FORBIDDEN: "Este acesso não pode registrar entregas. Nada foi gravado.",
      INCOMPLETE_DATA: "Falta informação para esta entrega. Confira o peso de carcaça.",
      BEFORE_OPENING: "Neste dia o lote ainda não tinha saldo informado. Confira o dia.",
      INSUFFICIENT_STOCK: "O lote não tem tudo isso agora. Confira a quantidade e o saldo dele.",
    } satisfies Partial<Record<Refusal, string>>,
  },
  {
    title: "Record delivery",
    distinct: "You confirmed that the recorded exit and this delivery are different.",
    saving: "Saving…",
    again: "Try again",
    confirm: "Confirm delivery",
    correct: "Go back and correct",
    old: "The sale has changed. Check again what is left before confirming.",
    heads: "How many head went out",
    bags: "How many 60\u00a0kg bags went out",
    left: (quantity) => `Left to deliver: ${quantity}.`,
    check: "Review delivery",
    close: "Close",
    day: "Delivery date",
    milk: {
      loading: "Loading the milk pickups from the bulk tank…",
      failed: "Could not load the milk pickups",
      which: "Which milk pickup was delivered?",
      hint: "The quantity and the date are those of the milk pickup.",
    },
    cattle: {
      loading: "Loading the exits of the day…",
      failed: "Could not see whether these cattle have already left the lot",
      which: "Have these cattle already left the lot?",
      hint: "If the exit was already reviewed, choose which one it is. That way the cattle do not go out twice.",
    },
    none: "No milk pickup for this sale",
    tooBig: "The reviewed milk pickups have more liters than what is left to deliver.",
    noneYet:
      "Milk is delivered from a milk pickup that has already been reviewed, dated on or after the sale. Record the milk pickup or review the one that is waiting.",
    pending: "See what is left to review",
    stillThere: "No, they are still in the lot",
    changed: {
      VERSION_CONFLICT: [
        "This sale has already changed",
        "Another person or another tab changed it first. This delivery was not saved. Reload before deciding.",
      ],
      KEY_CONFLICT: [
        "The first submission had already arrived",
        "Reload the sale to see how it looks now.",
      ],
      INVALID_STATE: [
        "The sale did not accept this delivery",
        "What is left to deliver may have changed. Nothing was saved. Reload the sale and check the quantity and the date.",
      ],
      NOT_FOUND: [
        "This sale is no longer available",
        "Nothing was saved. Reload to see what changed.",
      ],
    },
    alreadyLinked: [
      "This exit cannot be used for the delivery",
      "It may already be in another delivery, and the same exit does not count twice. Nothing was saved. Reload the sale.",
    ],
    reread: "Reload the sale",
    forbidden: "Not allowed",
    refused: "The delivery was not saved",
    refusals: {
      FORBIDDEN: "This account is not allowed to record deliveries. Nothing was saved.",
      INCOMPLETE_DATA: "Information is missing for this delivery. Check the carcass weight.",
      BEFORE_OPENING: "On this day the lot had no balance entered yet. Check the date.",
      INSUFFICIENT_STOCK:
        "The lot does not have that much now. Check the quantity and its balance.",
    },
  },
  {
    title: "Registrar entrega",
    distinct: "Usted confirmó que la salida anotada y esta entrega son distintas.",
    saving: "Guardando…",
    again: "Intentar de nuevo",
    confirm: "Confirmar entrega",
    correct: "Volver y corregir",
    old: "La venta cambió. Revise de nuevo lo que falta antes de confirmar.",
    heads: "Cuántas cabezas salieron",
    bags: "Cuántos sacos de 60\u00a0kg salieron",
    left: (quantity) => `Falta entregar: ${quantity}.`,
    check: "Revisar entrega",
    close: "Cerrar",
    day: "Fecha de la entrega",
    milk: {
      loading: "Buscando las recolecciones del tanque…",
      failed: "No se pudieron buscar las recolecciones",
      which: "¿Qué recolección se entregó?",
      hint: "La cantidad y la fecha son las de la recolección.",
    },
    cattle: {
      loading: "Buscando las salidas del día…",
      failed: "No se pudo ver si este ganado ya salió del lote",
      which: "¿Este ganado ya salió del lote?",
      hint: "Si la salida ya fue revisada, elija cuál es. Así el ganado no sale dos veces.",
    },
    none: "Ninguna recolección para esta venta",
    tooBig: "Las recolecciones revisadas tienen más litros de lo que falta entregar.",
    noneYet:
      "La leche se entrega a partir de una recolección ya revisada, desde el día de la venta en adelante. Anote la recolección o revise la que está en espera.",
    pending: "Ver lo que falta revisar",
    stillThere: "No, todavía está en el lote",
    changed: {
      VERSION_CONFLICT: [
        "Esta venta ya cambió",
        "Otra persona u otra pestaña la cambió antes. Esta entrega no se guardó. Vuelva a leer antes de decidir.",
      ],
      KEY_CONFLICT: [
        "El primer envío ya había llegado",
        "Vuelva a leer la venta para ver cómo quedó.",
      ],
      INVALID_STATE: [
        "La venta no aceptó esta entrega",
        "Lo que falta entregar puede haber cambiado. No se guardó nada. Vuelva a leer la venta y revise la cantidad y la fecha.",
      ],
      NOT_FOUND: [
        "Esta venta ya no está disponible",
        "No se guardó nada. Vuelva a leer para ver qué cambió.",
      ],
    },
    alreadyLinked: [
      "Esta salida no sirve para la entrega",
      "Puede estar ya en otra entrega, y la misma salida no cuenta dos veces. No se guardó nada. Vuelva a leer la venta.",
    ],
    reread: "Volver a leer la venta",
    forbidden: "Sin permiso",
    refused: "La entrega no se guardó",
    refusals: {
      FORBIDDEN: "Este acceso no tiene permiso para registrar entregas. No se guardó nada.",
      INCOMPLETE_DATA: "Falta información para esta entrega. Revise el peso en canal.",
      BEFORE_OPENING: "Ese día el lote aún no tenía saldo ingresado. Revise la fecha.",
      INSUFFICIENT_STOCK: "El lote no tiene todo eso ahora. Revise la cantidad y su saldo.",
    },
  },
);

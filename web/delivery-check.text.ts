import type { Problem, Rule } from "./api.js";
import { texts } from "./language.js";

type Texts = Partial<Record<Problem | Rule, string>>;

export const words = texts(
  {
    carcass: "Peso de carcaça em kg",
    allHeads: "O peso de todas as cabeças desta entrega, no frigorífico.",
    allHeadsOrBlank:
      "O peso de todas as cabeças desta entrega. Se não foi pesado, deixe em branco.",
    accepted: "Litros aceitos pelo laticínio",
    acceptedLater:
      "Se ainda não sabe, deixe em branco. O aceite pode ser informado depois, na coleta.",
    title: "Confira antes de confirmar",
    /** O que a entrega muda. Cada caso é uma frase inteira. */
    goneFromTank: "Isto já saiu do tanque. Agora só a reserva diminui.",
    goneFromLot: "Isto já saiu do lote. Agora só a reserva diminui.",
    leavesTank: "A quantidade sai do tanque e da reserva, uma vez só.",
    leavesLot: "A quantidade sai do lote e da reserva, uma vez só.",
    disputed: "A diferença do aceite fica em discussão na coleta.",
    noReceipt: "Nenhum recebimento é lançado.",
    final: "Depois de confirmar, não dá para desfazer",
    unsure: "Ainda sem confirmação",
    waiting: {
      NO_ANSWER:
        "O sistema não respondeu, e a entrega pode ter sido guardada ou não. Tente de novo: a entrega não entra duas vezes.",
      UNAVAILABLE:
        "O sistema está fora do ar. Espere um pouco. Tente de novo: a entrega não entra duas vezes.",
      RATE_LIMITED:
        "Foram muitas tentativas. Espere um pouco. Tente de novo: a entrega não entra duas vezes.",
    } satisfies Texts,
  },
  {
    carcass: "Carcass weight in kg",
    allHeads: "The weight of all the head in this delivery, at the packing plant.",
    allHeadsOrBlank:
      "The weight of all the head in this delivery. If they were not weighed, leave it blank.",
    accepted: "Liters accepted by the milk plant",
    acceptedLater:
      "If you do not know yet, leave it blank. The accepted liters can be entered later, in the milk pickup.",
    title: "Check before confirming",
    goneFromTank: "This has already left the bulk tank. Now only the reservation goes down.",
    goneFromLot: "This has already left the lot. Now only the reservation goes down.",
    leavesTank: "The quantity comes out of the bulk tank and the reservation, only once.",
    leavesLot: "The quantity comes out of the lot and the reservation, only once.",
    disputed: "The liters that were not accepted stay in dispute in the milk pickup.",
    noReceipt: "No payment received is recorded.",
    final: "After you confirm, this cannot be undone",
    unsure: "Not confirmed yet",
    waiting: {
      NO_ANSWER:
        "The system did not respond, and the delivery may or may not have been saved. Try again: the delivery will not be saved twice.",
      UNAVAILABLE:
        "The system is down. Wait a moment. Try again: the delivery will not be saved twice.",
      RATE_LIMITED:
        "Too many attempts. Wait a moment. Try again: the delivery will not be saved twice.",
    },
  },
  {
    carcass: "Peso en canal, en kg",
    allHeads: "El peso de todas las cabezas de esta entrega, en el frigorífico.",
    allHeadsOrBlank:
      "El peso de todas las cabezas de esta entrega. Si no se pesaron, déjelo en blanco.",
    accepted: "Litros aceptados por la planta",
    acceptedLater:
      "Si aún no lo sabe, déjelo en blanco. Los litros aceptados se pueden ingresar después, en la recolección.",
    title: "Revise antes de confirmar",
    goneFromTank: "Esto ya salió del tanque. Ahora solo baja la reserva.",
    goneFromLot: "Esto ya salió del lote. Ahora solo baja la reserva.",
    leavesTank: "La cantidad sale del tanque y de la reserva, una sola vez.",
    leavesLot: "La cantidad sale del lote y de la reserva, una sola vez.",
    disputed: "Los litros no aceptados quedan en disputa en la recolección.",
    noReceipt: "No se registra ningún cobro.",
    final: "Después de confirmar, no se puede deshacer",
    unsure: "Aún sin confirmación",
    waiting: {
      NO_ANSWER:
        "El sistema no respondió, y la entrega pudo haberse guardado o no. Intente de nuevo: la entrega no se guarda dos veces.",
      UNAVAILABLE:
        "El sistema no está disponible. Espere un poco. Intente de nuevo: la entrega no se guarda dos veces.",
      RATE_LIMITED:
        "Fueron muchos intentos. Espere un poco. Intente de nuevo: la entrega no se guarda dos veces.",
    },
  },
);

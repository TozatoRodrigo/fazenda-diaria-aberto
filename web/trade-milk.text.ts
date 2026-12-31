import { texts } from "./language.js";

export const words = texts(
  {
    form: {
      caps: "Ordenha",
      title: "Quantos litros?",
      offers: ["ordenha"],
      pending: "Continue a ordenha que ainda não foi salva",
      saving: "Salvando a ordenha…",
      another: "Anotar outra",
      here: "Anotar leite",
    },
    words: {
      lot: "tanque",
      lots: "tanques",
      nothing: "nada soma no tanque",
      never: "não soma no tanque",
      approved: "A ordenha já conta no saldo do tanque.",
      corrected: "O tanque passa a contar só o valor corrigido.",
      suspected: {
        title: "Já há uma ordenha neste dia",
        ask: "Confira se é o mesmo leite antes de aprovar.",
        refused:
          "Nada foi somado. Se é o mesmo leite, ligue ao original. Se foram duas ordenhas, confirme.",
        distinct: "São ordenhas diferentes",
      },
      neverBoth: [
        "Turno e Total do dia não se somam",
        "O Total do dia já conta o leite de cada turno. Nada foi gravado. Corrija um dos dois com motivo, devolva ou ligue ao original.",
      ],
      original: {
        about: "Escolha o registro que já conta este leite. Só ele vai somar no tanque.",
        waits:
          "O original ainda está pendente. O leite só entra no tanque quando ele for conferido.",
        none: "Não há outra ordenha neste dia para ser a original.",
      },
    },
    wrongTank: "Este destino não recebe ordenha. Escolha outro tanque.",
    title: (quantity: string | null) => `Ordenha · ${quantity ?? "Sem quantidade"}`,
    targetToCheck: "Destino a conferir",
    aTargetToCheck: "destino a conferir",
    period: "Medida",
    target: "Destino",
    why: {
      counted: "O saldo do tanque já conta este leite",
      countedText: (day: string | null) =>
        `${day ? `O tanque foi contado em ${day}, depois desta ordenha.` : "O tanque foi contado depois desta ordenha."} Nada foi gravado. Devolva com o motivo ou corrija o dia.`,
      short: [
        "O tanque ficaria com menos de zero",
        "Parte deste leite já saiu do tanque. Nada foi gravado. Confira a quantidade e as saídas.",
      ],
      wrongTank: "Este destino não recebe ordenha",
    },
  },
  {
    form: {
      caps: "Milking",
      title: "How many liters?",
      offers: ["milking"],
      pending: "Continue the milking that has not been saved yet",
      saving: "Saving the milking…",
      another: "Add another",
      here: "Add milk record",
    },
    words: {
      lot: "bulk tank",
      lots: "bulk tanks",
      nothing: "nothing is added to the bulk tank",
      never: "is not added to the bulk tank",
      approved: "The milking now counts in the bulk tank balance.",
      corrected: "The bulk tank now counts only the corrected value.",
      suspected: {
        title: "There is already a milking on this day",
        ask: "Check whether it is the same milk before approving.",
        refused:
          "Nothing was added. If it is the same milk, link it to the original. If there were two milkings, confirm.",
        distinct: "They are different milkings",
      },
      neverBoth: [
        "A shift and the Total for the day are never added together",
        "The Total for the day already counts the milk of each shift. Nothing was saved. Correct one of the two with a reason, return it, or link it to the original.",
      ],
      original: {
        about:
          "Choose the record that already counts this milk. Only that one will be added to the bulk tank.",
        waits:
          "The original is still pending. The milk only enters the bulk tank when it is reviewed.",
        none: "There is no other milking on this day to be the original.",
      },
    },
    wrongTank: "This destination does not take milkings. Choose another bulk tank.",
    title: (quantity) => `Milking · ${quantity ?? "No quantity"}`,
    targetToCheck: "Destination to be checked",
    aTargetToCheck: "destination to be checked",
    period: "Measured",
    target: "Destination",
    why: {
      counted: "The bulk tank balance already includes this milk",
      countedText: (day) =>
        `${day ? `The bulk tank was counted on ${day}, after this milking.` : "The bulk tank was counted after this milking."} Nothing was saved. Return it with a reason or correct the date.`,
      short: [
        "The bulk tank would go below zero",
        "Part of this milk already left the bulk tank. Nothing was saved. Check the quantity and what was taken out.",
      ],
      wrongTank: "This destination does not take milkings",
    },
  },
  {
    form: {
      caps: "Ordeño",
      title: "¿Cuántos litros?",
      offers: ["ordeño"],
      pending: "Continúe el ordeño que aún no se guardó",
      saving: "Guardando el ordeño…",
      another: "Anotar otro",
      here: "Anotar leche",
    },
    words: {
      lot: "tanque",
      lots: "tanques",
      nothing: "nada se suma al tanque",
      never: "no se suma al tanque",
      approved: "El ordeño ya cuenta en el saldo del tanque.",
      corrected: "El tanque pasa a contar solo el valor corregido.",
      suspected: {
        title: "Ya hay un ordeño en este día",
        ask: "Revise si es la misma leche antes de aprobar.",
        refused:
          "No se sumó nada. Si es la misma leche, vincúlela al original. Si fueron dos ordeños, confirme.",
        distinct: "Son ordeños diferentes",
      },
      neverBoth: [
        "Turno y Total del día no se suman",
        "El Total del día ya cuenta la leche de cada turno. No se guardó nada. Corrija uno de los dos con motivo, devuélvalo o vincúlelo al original.",
      ],
      original: {
        about: "Elija el registro que ya cuenta esta leche. Solo ese se va a sumar al tanque.",
        waits: "El original aún está pendiente. La leche solo entra al tanque cuando se revise.",
        none: "No hay otro ordeño en este día que pueda ser el original.",
      },
    },
    wrongTank: "Este destino no recibe ordeño. Elija otro tanque.",
    title: (quantity) => `Ordeño · ${quantity ?? "Sin cantidad"}`,
    targetToCheck: "Destino por revisar",
    aTargetToCheck: "destino por revisar",
    period: "Medida",
    target: "Destino",
    why: {
      counted: "El saldo del tanque ya cuenta esta leche",
      countedText: (day) =>
        `${day ? `El tanque se contó el ${day}, después de este ordeño.` : "El tanque se contó después de este ordeño."} No se guardó nada. Devuélvalo con el motivo o corrija la fecha.`,
      short: [
        "El tanque quedaría con menos de cero",
        "Parte de esta leche ya salió del tanque. No se guardó nada. Revise la cantidad y las salidas.",
      ],
      wrongTank: "Este destino no recibe ordeño",
    },
  },
);

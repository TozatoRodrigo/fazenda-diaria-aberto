import { texts } from "./language.js";

export const words = texts(
  {
    names: { milk_collection: "Coleta", milk_use: "Consumo", milk_discard: "Descarte" },
    noKind: "Escolha coleta, consumo ou descarte.",
    noQuantity: "Informe quantos litros saíram.",
    noDay: "Informe o dia da saída.",
    what: "O que aconteceu com o leite?",
    day: "Dia da saída",
    form: {
      caps: "Saída",
      title: "Quantos litros saíram?",
      offers: ["coleta", "consumo", "descarte"],
      pending: "Continue a saída de leite que ainda não foi salva",
      saving: "Salvando a saída…",
      another: "Anotar outra",
      here: "Saída do leite",
    },
    words: {
      lot: "tanque",
      lots: "tanques",
      nothing: "a conta do tanque não muda",
      never: "não conta no tanque",
      approved: "Os litros já saíram do saldo do tanque.",
      corrected: "O tanque passa a contar só o valor corrigido.",
      suspected: {
        title: "Já há uma retirada igual neste dia",
        ask: "Mesmo tanque, mesmo tipo e mesma quantidade. Confira se é o mesmo leite antes de aprovar.",
        refused:
          "Nada saiu do saldo. Se é o mesmo leite, ligue ao original. Se foram duas retiradas, confirme.",
        distinct: "São retiradas diferentes",
      },
      original: {
        about: "Escolha o registro que já conta esta retirada. Só ele vai sair do saldo do tanque.",
        waits:
          "O original ainda está pendente. Os litros só saem do saldo quando ele for conferido.",
        none: "Não há outra retirada deste tipo neste dia para ser a original.",
      },
    },
    wrongTank: "O leite não sai deste lote. Escolha outro tanque.",
    titles: {
      milk_collection: (quantity: string | null) => `Coleta · ${quantity ?? "Sem quantidade"}`,
      milk_use: (quantity: string | null) => `Consumo · ${quantity ?? "Sem quantidade"}`,
      milk_discard: (quantity: string | null) => `Descarte · ${quantity ?? "Sem quantidade"}`,
    },
    tankToCheck: "Tanque a conferir",
    aTankToCheck: "tanque a conferir",
    why: {
      counted: "A contagem do tanque já considera esta saída",
      countedText: (day: string | null) =>
        `${day ? `O tanque foi contado em ${day}, depois desta saída.` : "O tanque foi contado depois desta saída."} Nada foi gravado. Devolva com o motivo ou corrija o dia.`,
      short: [
        "Não há tanto leite no tanque",
        "Nada foi gravado. Revise a quantidade e o tanque, e veja se falta conferir alguma ordenha.",
      ],
      wrongTank: "O leite não sai deste lote",
      accepted:
        "A coleta pode já ter aceite, e então a retirada não muda. Ou o tanque não comporta o resultado. Nada foi gravado. Releia o registro.",
    },
  },
  {
    names: {
      milk_collection: "Milk pickup",
      milk_use: "Used on the farm",
      milk_discard: "Discarded milk",
    },
    noKind: "Choose milk pickup, used on the farm or discarded milk.",
    noQuantity: "Enter how many liters were taken out.",
    noDay: "Enter the date the milk was taken out.",
    what: "What happened to the milk?",
    day: "Date taken out",
    form: {
      caps: "Milk taken out",
      title: "How many liters were taken out?",
      offers: ["milk pickup", "milk used on the farm", "discarded milk"],
      pending: "Continue the milk taken out record that has not been saved yet",
      saving: "Saving the milk taken out…",
      another: "Add another",
      here: "Milk taken out",
    },
    words: {
      lot: "bulk tank",
      lots: "bulk tanks",
      nothing: "the bulk tank count does not change",
      never: "does not count in the bulk tank",
      approved: "The liters already left the bulk tank balance.",
      corrected: "The bulk tank now counts only the corrected value.",
      suspected: {
        title: "There is already an identical record of milk taken out on this day",
        ask: "Same bulk tank, same type and same quantity. Check whether it is the same milk before approving.",
        refused:
          "Nothing left the balance. If it is the same milk, link it to the original. If milk was taken out twice, confirm.",
        distinct: "The milk was taken out twice",
      },
      original: {
        about:
          "Choose the record that already counts this milk taken out. Only that one will leave the bulk tank balance.",
        waits:
          "The original is still pending. The liters only leave the balance when it is reviewed.",
        none: "There is no other record of this type on this day to be the original.",
      },
    },
    wrongTank: "Milk is not taken out of this lot. Choose another bulk tank.",
    titles: {
      milk_collection: (quantity) => `Milk pickup · ${quantity ?? "No quantity"}`,
      milk_use: (quantity) => `Used on the farm · ${quantity ?? "No quantity"}`,
      milk_discard: (quantity) => `Discarded milk · ${quantity ?? "No quantity"}`,
    },
    tankToCheck: "Bulk tank to be checked",
    aTankToCheck: "bulk tank to be checked",
    why: {
      counted: "The bulk tank count already includes this milk taken out",
      countedText: (day) =>
        `${day ? `The bulk tank was counted on ${day}, after this milk was taken out.` : "The bulk tank was counted after this milk was taken out."} Nothing was saved. Return it with a reason or correct the date.`,
      short: [
        "There is not that much milk in the bulk tank",
        "Nothing was saved. Check the quantity and the bulk tank, and see whether a milking still needs review.",
      ],
      wrongTank: "Milk is not taken out of this lot",
      accepted:
        "The milk pickup may already be accepted by the milk plant, and then the record does not change. Or the bulk tank cannot hold the result. Nothing was saved. Reload the record.",
    },
  },
  {
    names: {
      milk_collection: "Recolección de leche",
      milk_use: "Consumo en la finca",
      milk_discard: "Leche descartada",
    },
    noKind: "Elija recolección de leche, consumo en la finca o leche descartada.",
    noQuantity: "Ingrese cuántos litros salieron.",
    noDay: "Ingrese la fecha de la salida.",
    what: "¿Qué pasó con la leche?",
    day: "Fecha de la salida",
    form: {
      caps: "Salida",
      title: "¿Cuántos litros salieron?",
      offers: ["recolección de leche", "consumo en la finca", "leche descartada"],
      pending: "Continúe la salida de leche que aún no se guardó",
      saving: "Guardando la salida…",
      another: "Anotar otra",
      here: "Salida de leche",
    },
    words: {
      lot: "tanque",
      lots: "tanques",
      nothing: "la cuenta del tanque no cambia",
      never: "no cuenta en el tanque",
      approved: "Los litros ya salieron del saldo del tanque.",
      corrected: "El tanque pasa a contar solo el valor corregido.",
      suspected: {
        title: "Ya hay una salida igual en este día",
        ask: "Mismo tanque, mismo tipo y misma cantidad. Revise si es la misma leche antes de aprobar.",
        refused:
          "Nada salió del saldo. Si es la misma leche, vincúlela al original. Si fueron dos salidas, confirme.",
        distinct: "Son salidas diferentes",
      },
      original: {
        about:
          "Elija el registro que ya cuenta esta salida. Solo ese va a salir del saldo del tanque.",
        waits: "El original aún está pendiente. Los litros solo salen del saldo cuando se revise.",
        none: "No hay otra salida de este tipo en este día que pueda ser la original.",
      },
    },
    wrongTank: "La leche no sale de este lote. Elija otro tanque.",
    titles: {
      milk_collection: (quantity) => `Recolección de leche · ${quantity ?? "Sin cantidad"}`,
      milk_use: (quantity) => `Consumo en la finca · ${quantity ?? "Sin cantidad"}`,
      milk_discard: (quantity) => `Leche descartada · ${quantity ?? "Sin cantidad"}`,
    },
    tankToCheck: "Tanque por revisar",
    aTankToCheck: "tanque por revisar",
    why: {
      counted: "El conteo del tanque ya considera esta salida",
      countedText: (day) =>
        `${day ? `El tanque se contó el ${day}, después de esta salida.` : "El tanque se contó después de esta salida."} No se guardó nada. Devuélvalo con el motivo o corrija la fecha.`,
      short: [
        "No hay tanta leche en el tanque",
        "No se guardó nada. Revise la cantidad y el tanque, y vea si falta revisar algún ordeño.",
      ],
      wrongTank: "La leche no sale de este lote",
      accepted:
        "La recolección puede estar ya aceptada por la planta, y entonces la salida no cambia. O el resultado no cabe en el tanque. No se guardó nada. Vuelva a leer el registro.",
    },
  },
);

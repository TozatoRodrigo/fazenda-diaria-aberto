import { texts } from "./language.js";

export const words = texts(
  {
    form: {
      caps: "Colheita",
      title: "Quantos kg colhidos?",
      offers: ["colheita"],
      pending: "Continue a colheita que ainda não foi salva",
      saving: "Salvando a colheita…",
      another: "Anotar outra",
      here: "Anotar café",
    },
    words: {
      lot: "lote",
      lots: "lotes",
      nothing: "nada soma no lote",
      never: "não soma no lote",
      approved: "Os kg já contam no lote colhido. Ainda não é café para vender.",
      corrected: "O lote passa a contar só o valor corrigido.",
      suspected: {
        title: "Já há uma colheita igual neste dia",
        ask: "Confira se é o mesmo café antes de aprovar.",
        refused:
          "Nada foi somado. Se é o mesmo café, ligue ao original. Se foram duas colheitas, confirme.",
        distinct: "São colheitas diferentes",
      },
      original: {
        about: "Escolha o registro que já conta este café. Só ele vai somar no lote.",
        waits: "O original ainda está pendente. O café só entra no lote quando ele for conferido.",
        none: "Não há outra colheita neste dia para ser a original.",
      },
    },
    quantity: "Quantidade em kg",
    lot: "Para qual lote foi",
    day: "Dia da colheita",
    noDay: "Informe o dia da colheita.",
    wrongLot: "Este lote não recebe colheita. Escolha outro lote.",
    needsQuantity: "Informe os kg. Sem eles o registro não pode ser conferido.",
    title: (quantity: string | null) => `Colheita · ${quantity ?? "Sem quantidade"}`,
    why: {
      counted: "O saldo do lote já conta este café",
      countedText: (day: string | null) =>
        `${day ? `O lote foi contado em ${day}, depois desta colheita.` : "O lote foi contado depois desta colheita."} Nada foi gravado. Devolva com o motivo ou corrija o dia.`,
      short: [
        "O lote ficaria com menos de zero",
        "Parte deste café já foi usada. Nada foi gravado. Confira a quantidade e o que já saiu do lote.",
      ],
      wrongLot: "Este lote não recebe colheita",
    },
  },
  {
    form: {
      caps: "Harvest",
      title: "How many kg harvested?",
      offers: ["harvest"],
      pending: "Continue the harvest that has not been saved yet",
      saving: "Saving the harvest…",
      another: "Add another",
      here: "Add coffee record",
    },
    words: {
      lot: "lot",
      lots: "lots",
      nothing: "nothing is added to the lot",
      never: "is not added to the lot",
      approved: "The kg now count in the harvested lot. It is not coffee for sale yet.",
      corrected: "The lot now counts only the corrected value.",
      suspected: {
        title: "There is already an identical harvest on this day",
        ask: "Check whether it is the same coffee before approving.",
        refused:
          "Nothing was added. If it is the same coffee, link it to the original. If there were two harvests, confirm.",
        distinct: "They are different harvests",
      },
      original: {
        about:
          "Choose the record that already counts this coffee. Only that one will be added to the lot.",
        waits: "The original is still pending. The coffee only enters the lot when it is reviewed.",
        none: "There is no other harvest on this day to be the original.",
      },
    },
    quantity: "Quantity in kg",
    lot: "Which lot did it go to",
    day: "Harvest date",
    noDay: "Enter the harvest date.",
    wrongLot: "This lot does not take harvests. Choose another lot.",
    needsQuantity: "Enter the kg. Without them, the record cannot be reviewed.",
    title: (quantity) => `Harvest · ${quantity ?? "No quantity"}`,
    why: {
      counted: "The lot balance already includes this coffee",
      countedText: (day) =>
        `${day ? `The lot was counted on ${day}, after this harvest.` : "The lot was counted after this harvest."} Nothing was saved. Return it with a reason or correct the date.`,
      short: [
        "The lot would go below zero",
        "Part of this coffee was already used. Nothing was saved. Check the quantity and what already left the lot.",
      ],
      wrongLot: "This lot does not take harvests",
    },
  },
  {
    form: {
      caps: "Cosecha",
      title: "¿Cuántos kg cosechados?",
      offers: ["cosecha"],
      pending: "Continúe la cosecha que aún no se guardó",
      saving: "Guardando la cosecha…",
      another: "Anotar otra",
      here: "Anotar café",
    },
    words: {
      lot: "lote",
      lots: "lotes",
      nothing: "nada se suma al lote",
      never: "no se suma al lote",
      approved: "Los kg ya cuentan en el lote cosechado. Aún no es café para vender.",
      corrected: "El lote pasa a contar solo el valor corregido.",
      suspected: {
        title: "Ya hay una cosecha igual en este día",
        ask: "Revise si es el mismo café antes de aprobar.",
        refused:
          "No se sumó nada. Si es el mismo café, vincúlelo al original. Si fueron dos cosechas, confirme.",
        distinct: "Son cosechas diferentes",
      },
      original: {
        about: "Elija el registro que ya cuenta este café. Solo ese se va a sumar al lote.",
        waits: "El original aún está pendiente. El café solo entra al lote cuando se revise.",
        none: "No hay otra cosecha en este día que pueda ser la original.",
      },
    },
    quantity: "Cantidad en kg",
    lot: "A qué lote fue",
    day: "Fecha de la cosecha",
    noDay: "Ingrese la fecha de la cosecha.",
    wrongLot: "Este lote no recibe cosecha. Elija otro lote.",
    needsQuantity: "Ingrese los kg. Sin ellos, el registro no se puede revisar.",
    title: (quantity) => `Cosecha · ${quantity ?? "Sin cantidad"}`,
    why: {
      counted: "El saldo del lote ya cuenta este café",
      countedText: (day) =>
        `${day ? `El lote se contó el ${day}, después de esta cosecha.` : "El lote se contó después de esta cosecha."} No se guardó nada. Devuélvalo con el motivo o corrija la fecha.`,
      short: [
        "El lote quedaría con menos de cero",
        "Parte de este café ya se usó. No se guardó nada. Revise la cantidad y lo que ya salió del lote.",
      ],
      wrongLot: "Este lote no recibe cosecha",
    },
  },
);

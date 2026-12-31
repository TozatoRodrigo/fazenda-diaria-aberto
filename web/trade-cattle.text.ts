import { texts } from "./language.js";

export const words = texts(
  {
    moves: { cattle_in: "Entrou no lote", cattle_out: "Saiu do lote" },
    noMove: "Escolha se o gado entrou ou saiu.",
    what: "O que aconteceu?",
    howMany: "Quantidade de cabeças",
    unit: "cabeças",
    day: "Dia da entrada ou da saída",
    toSell: "Cabeças para vender",
    unknownToSell: "Ainda não se sabe quantas podem ser vendidas.",
    readyToSell: (heads: string) => `Aptas para venda agora: ${heads}.`,
    entersLater: "O gado que entrou só conta depois que você indicar.",
    neverGrows: "Se você corrigir esta saída, esse número não aumenta sozinho. Indique de novo.",
    setToSell: "Indicar cabeças para vender",
    form: {
      caps: "Entrada e saída",
      title: "Quantas cabeças?",
      offers: ["entrada", "saída"],
      pending: "Continue a entrada ou saída de gado que ainda não foi salva",
      saving: "Salvando a entrada ou saída…",
      another: "Anotar outra",
      here: "Anotar gado",
    },
    words: {
      lot: "lote",
      lots: "lotes",
      nothing: "nada muda no lote",
      never: "não muda o lote",
      approved: "As cabeças do lote já contam com este registro.",
      corrected:
        "O lote passa a contar só o valor corrigido. As cabeças para vender não aumentam sozinhas.",
      suspected: {
        title: "Já há um registro igual neste dia",
        ask: "Confira se é o mesmo gado antes de aprovar.",
        refused:
          "O lote não mudou. Se é o mesmo gado, ligue ao original. Se foram dois movimentos, confirme.",
        distinct: "São movimentos diferentes",
      },
      original: {
        about: "Escolha o registro que já conta este gado. Só ele vai mudar o lote.",
        waits: "O original ainda está pendente. O lote só muda quando ele for conferido.",
        none: "Não há outro movimento igual neste dia para ser o original.",
      },
    },
    titles: {
      cattle_in: (heads: string | null) => `Entrada de gado · ${heads ?? "Sem contagem"}`,
      cattle_out: (heads: string | null) => `Saída de gado · ${heads ?? "Sem contagem"}`,
    },
    names: { cattle_in: "Entrada", cattle_out: "Saída" },
    heads: "Cabeças",
    counted: {
      cattle_in: "O saldo do lote já conta esta entrada",
      cattle_out: "O saldo do lote já conta esta saída",
    },
    countedText: (day: string | null) =>
      `${day ? `O lote foi contado em ${day}, depois deste dia.` : "O lote foi contado depois deste dia."} Nada foi gravado. Devolva com o motivo ou corrija o dia.`,
    short: {
      cattle_in: [
        "O lote ficaria com menos cabeças do que já saiu",
        "Parte deste gado já saiu ou está reservada para venda. Nada foi gravado. Confira a quantidade e as saídas.",
      ],
      cattle_out: [
        "O lote não tem tantas cabeças livres",
        "Cabeça reservada para venda não conta como livre. Nada foi gravado. Confira a quantidade e o saldo do lote.",
      ],
    },
  },
  {
    moves: { cattle_in: "Came into the lot", cattle_out: "Went out of the lot" },
    noMove: "Choose whether the cattle came in or went out.",
    what: "What happened?",
    howMany: "Number of head",
    unit: "head",
    day: "Date in or out",
    toSell: "Head for sale",
    unknownToSell: "It is not known yet how many can be sold.",
    readyToSell: (heads) => `Ready for sale now: ${heads}.`,
    entersLater: "The cattle that came in only count after you set the number.",
    neverGrows: "If you correct this record, that number does not go up on its own. Set it again.",
    setToSell: "Set head for sale",
    form: {
      caps: "In and out",
      title: "How many head?",
      offers: ["cattle in", "cattle out"],
      pending: "Continue the cattle in or out record that has not been saved yet",
      saving: "Saving the cattle record…",
      another: "Add another",
      here: "Add cattle record",
    },
    words: {
      lot: "lot",
      lots: "lots",
      nothing: "nothing changes in the lot",
      never: "does not change the lot",
      approved: "The head count of the lot now includes this record.",
      corrected:
        "The lot now counts only the corrected value. The head for sale do not go up on their own.",
      suspected: {
        title: "There is already an identical record on this day",
        ask: "Check whether it is the same cattle before approving.",
        refused:
          "The lot did not change. If it is the same cattle, link it to the original. If there were two movements, confirm.",
        distinct: "They are different movements",
      },
      original: {
        about:
          "Choose the record that already counts these cattle. Only that one will change the lot.",
        waits: "The original is still pending. The lot only changes when it is reviewed.",
        none: "There is no other identical movement on this day to be the original.",
      },
    },
    titles: {
      cattle_in: (heads) => `Cattle in · ${heads ?? "No count"}`,
      cattle_out: (heads) => `Cattle out · ${heads ?? "No count"}`,
    },
    names: { cattle_in: "Cattle in", cattle_out: "Cattle out" },
    heads: "Head",
    counted: {
      cattle_in: "The lot balance already includes these cattle coming in",
      cattle_out: "The lot balance already includes these cattle going out",
    },
    countedText: (day) =>
      `${day ? `The lot was counted on ${day}, after this day.` : "The lot was counted after this day."} Nothing was saved. Return it with a reason or correct the date.`,
    short: {
      cattle_in: [
        "The lot would have fewer head than have already gone out",
        "Part of these cattle already went out or is reserved for sale. Nothing was saved. Check the quantity and what went out.",
      ],
      cattle_out: [
        "The lot does not have that many head available",
        "Head reserved for sale do not count as available. Nothing was saved. Check the quantity and the lot balance.",
      ],
    },
  },
  {
    moves: { cattle_in: "Entró al lote", cattle_out: "Salió del lote" },
    noMove: "Elija si el ganado entró o salió.",
    what: "¿Qué pasó?",
    howMany: "Cantidad de cabezas",
    unit: "cabezas",
    day: "Fecha de la entrada o de la salida",
    toSell: "Cabezas para vender",
    unknownToSell: "Aún no se sabe cuántas se pueden vender.",
    readyToSell: (heads) => `Aptas para la venta ahora: ${heads}.`,
    entersLater: "El ganado que entró solo cuenta después de que usted lo indique.",
    neverGrows: "Si corrige esta salida, ese número no aumenta solo. Indíquelo de nuevo.",
    setToSell: "Indicar cabezas para vender",
    form: {
      caps: "Entrada y salida",
      title: "¿Cuántas cabezas?",
      offers: ["entrada", "salida"],
      pending: "Continúe la entrada o salida de ganado que aún no se guardó",
      saving: "Guardando la entrada o salida…",
      another: "Anotar otra",
      here: "Anotar ganado",
    },
    words: {
      lot: "lote",
      lots: "lotes",
      nothing: "nada cambia en el lote",
      never: "no cambia el lote",
      approved: "Las cabezas del lote ya cuentan con este registro.",
      corrected:
        "El lote pasa a contar solo el valor corregido. Las cabezas para vender no aumentan solas.",
      suspected: {
        title: "Ya hay un registro igual en este día",
        ask: "Revise si es el mismo ganado antes de aprobar.",
        refused:
          "El lote no cambió. Si es el mismo ganado, vincúlelo al original. Si fueron dos movimientos, confirme.",
        distinct: "Son movimientos diferentes",
      },
      original: {
        about: "Elija el registro que ya cuenta este ganado. Solo ese va a cambiar el lote.",
        waits: "El original aún está pendiente. El lote solo cambia cuando se revise.",
        none: "No hay otro movimiento igual en este día que pueda ser el original.",
      },
    },
    titles: {
      cattle_in: (heads) => `Entrada de ganado · ${heads ?? "Sin conteo"}`,
      cattle_out: (heads) => `Salida de ganado · ${heads ?? "Sin conteo"}`,
    },
    names: { cattle_in: "Entrada", cattle_out: "Salida" },
    heads: "Cabezas",
    counted: {
      cattle_in: "El saldo del lote ya cuenta esta entrada",
      cattle_out: "El saldo del lote ya cuenta esta salida",
    },
    countedText: (day) =>
      `${day ? `El lote se contó el ${day}, después de este día.` : "El lote se contó después de este día."} No se guardó nada. Devuélvalo con el motivo o corrija la fecha.`,
    short: {
      cattle_in: [
        "El lote quedaría con menos cabezas de las que ya salieron",
        "Parte de este ganado ya salió o está reservada para la venta. No se guardó nada. Revise la cantidad y las salidas.",
      ],
      cattle_out: [
        "El lote no tiene tantas cabezas libres",
        "Una cabeza reservada para la venta no cuenta como libre. No se guardó nada. Revise la cantidad y el saldo del lote.",
      ],
    },
  },
);

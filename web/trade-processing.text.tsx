import type { ReactNode } from "react";
import { texts } from "./language.js";

export const words = texts(
  {
    changes: "O que este registro muda",
    leaves: (lot: ReactNode, used: ReactNode) => (
      <>
        Sai de {lot}: {used}
      </>
    ),
    enters: (lot: ReactNode, bags: ReactNode) => (
      <>
        Entra em {lot}: {bags}
      </>
    ),
    someLot: "um lote a conferir",
    form: {
      caps: "Beneficiamento",
      title: "Quanto café foi usado?",
      offers: ["beneficiamento"],
      pending: "Continue o beneficiamento que ainda não foi salvo",
      saving: "Salvando o beneficiamento…",
      another: "Anotar outro",
      here: "Anotar café",
    },
    words: {
      lot: "lote",
      lots: "lotes",
      nothing: "nada muda nos lotes",
      never: "não muda os lotes",
      approved: "O café usado saiu de um lote e as sacas entraram no outro.",
      corrected: "Os dois lotes passam a contar só o valor corrigido.",
      suspected: {
        title: "Já há um registro igual neste dia",
        ask: "Confira se é o mesmo café antes de aprovar.",
        refused:
          "Nada mudou nos lotes. Se é o mesmo café, ligue ao original. Se foram dois, confirme.",
        distinct: "São registros diferentes",
      },
      original: {
        about: "Escolha o registro que já conta este café. Só ele vai mudar os lotes.",
        waits: "O original ainda está pendente. Os lotes só mudam quando ele for conferido.",
        none: "Não há outro beneficiamento neste dia para ser o original.",
      },
    },
    used: "Café colhido usado, em kg",
    origin: "De qual lote saiu",
    bags: "Sacas de 60 kg prontas",
    bagUnit: "sacas",
    output: "Para qual lote foram",
    day: "Dia do beneficiamento",
    noDay: "Informe o dia do beneficiamento.",
    wrong: {
      origin: "Confira se este lote é de café colhido, em kg.",
      output: "Confira se este lote é de café beneficiado, em sacas.",
      weight: "As sacas pesam mais que o café usado. Confira os kg e as sacas.",
    },
    needs: {
      origin: "Escolha de onde o café saiu. Sem isso o registro não pode ser conferido.",
      used: "Informe os kg usados. Sem eles o registro não pode ser conferido.",
      output: "Escolha para onde as sacas foram. Sem isso o registro não pode ser conferido.",
      bags: "Informe as sacas medidas. Sem elas o registro não pode ser conferido.",
    },
    title: (bags: string | null) => `Café beneficiado · ${bags ?? "Sacas a informar"}`,
    usedKg: (kg: string | null) => (kg ? `usou ${kg}` : "kg usados a informar"),
    lotsUnnamed: "Lotes sem nome disponível",
    lotsToCheck: "Lotes a conferir",
    onlyFrom: (lot: string | null) => `De ${lot ?? "lote sem nome disponível"}, destino a conferir`,
    onlyTo: (lot: string | null) => `Para ${lot ?? "lote sem nome disponível"}, origem a conferir`,
    facts: {
      origin: "Lote colhido",
      used: "Café usado",
      output: "Lote beneficiado",
      bags: "Sacas",
      unknown: "a informar",
      kg: "kg a informar",
      sacks: "sacas a informar",
    },
    took: (kg: string | null, lot: string | null) =>
      `${kg ?? "Kg a informar"} ${lot ? `de ${lot}` : "de lote a conferir"}`,
    gave: (bags: string | null, lot: string | null) =>
      `${bags ?? "sacas a informar"} ${lot ? `em ${lot}` : "em lote a conferir"}`,
    names: {
      origin: "o lote colhido",
      used: "o total de kg usados",
      output: "o lote beneficiado",
      bags: "o número de sacas",
    },
    why: {
      counted: "O saldo do lote já conta este café",
      countedText: (lot: string | null, day: string | null) =>
        `${lot && day ? `${lot} foi contado em ${day}, depois deste dia.` : "Um dos lotes foi contado depois deste dia."} Nada foi gravado e os dois lotes continuam como estavam. Devolva com o motivo ou corrija o dia.`,
      shortPending: [
        "O lote colhido não tem todo este café",
        "Nada foi gravado e os dois lotes continuam como estavam. Confira os kg usados e a colheita antes de decidir.",
      ],
      shortDuplicate: [
        "Parte destas sacas já saiu do lote",
        "Nada foi gravado e os dois lotes continuam como estavam. Confira o que saiu do lote beneficiado.",
      ],
      short: [
        "Um dos lotes ficaria com menos de zero",
        "Nada foi gravado e os dois lotes continuam como estavam. Confira os kg, as sacas e o que já saiu dos lotes.",
      ],
      weight: [
        "As sacas pesam mais que o café usado",
        "Nada foi gravado e os dois lotes continuam como estavam. Confira os kg e as sacas. Corrija com motivo ou devolva.",
      ],
      wrongLot: [
        "Um dos lotes não serve para este registro",
        "O café sai de um lote colhido, em kg, e entra em um beneficiado, em sacas. Nada foi gravado e os dois lotes continuam como estavam. Corrija com motivo ou devolva.",
      ],
    },
  },
  {
    changes: "What this record changes",
    leaves: (lot, used) => (
      <>
        Out of {lot}: {used}
      </>
    ),
    enters: (lot, bags) => (
      <>
        Into {lot}: {bags}
      </>
    ),
    someLot: "a lot to be checked",
    form: {
      caps: "Coffee processing",
      title: "How much coffee was used?",
      offers: ["coffee processing"],
      pending: "Continue the coffee processing that has not been saved yet",
      saving: "Saving the coffee processing…",
      another: "Add another",
      here: "Add coffee record",
    },
    words: {
      lot: "lot",
      lots: "lots",
      nothing: "nothing changes in the lots",
      never: "does not change the lots",
      approved: "The coffee used left one lot and the bags went into the other.",
      corrected: "Both lots now count only the corrected value.",
      suspected: {
        title: "There is already an identical record on this day",
        ask: "Check whether it is the same coffee before approving.",
        refused:
          "Nothing changed in the lots. If it is the same coffee, link it to the original. If there were two, confirm.",
        distinct: "They are different records",
      },
      original: {
        about:
          "Choose the record that already counts this coffee. Only that one will change the lots.",
        waits: "The original is still pending. The lots only change when it is reviewed.",
        none: "There is no other coffee processing on this day to be the original.",
      },
    },
    used: "Harvested coffee used, in kg",
    origin: "Which lot did it come from",
    bags: "60 kg bags ready",
    bagUnit: "bags",
    output: "Which lot did they go to",
    day: "Coffee processing date",
    noDay: "Enter the coffee processing date.",
    wrong: {
      origin: "Check that this lot is harvested coffee, in kg.",
      output: "Check that this lot is green coffee, in bags.",
      weight: "The bags weigh more than the coffee used. Check the kg and the bags.",
    },
    needs: {
      origin: "Choose where the coffee came from. Without it, the record cannot be reviewed.",
      used: "Enter the kg used. Without them, the record cannot be reviewed.",
      output: "Choose where the bags went. Without it, the record cannot be reviewed.",
      bags: "Enter the bags measured. Without them, the record cannot be reviewed.",
    },
    title: (bags) => `Green coffee · ${bags ?? "Bags to be entered"}`,
    usedKg: (kg) => (kg ? `used ${kg}` : "kg used to be entered"),
    lotsUnnamed: "Lots with no name available",
    lotsToCheck: "Lots to be checked",
    onlyFrom: (lot) => `From ${lot ?? "a lot with no name available"}, destination to be checked`,
    onlyTo: (lot) => `To ${lot ?? "a lot with no name available"}, origin to be checked`,
    facts: {
      origin: "Harvested coffee lot",
      used: "Coffee used",
      output: "Green coffee lot",
      bags: "Bags",
      unknown: "to be entered",
      kg: "kg to be entered",
      sacks: "bags to be entered",
    },
    took: (kg, lot) => `${kg ?? "Kg to be entered"} from ${lot ?? "a lot to be checked"}`,
    gave: (bags, lot) => `${bags ?? "bags to be entered"} into ${lot ?? "a lot to be checked"}`,
    names: {
      origin: "the harvested coffee lot",
      used: "the total kg used",
      output: "the green coffee lot",
      bags: "the number of bags",
    },
    why: {
      counted: "The lot balance already includes this coffee",
      countedText: (lot, day) =>
        `${lot && day ? `${lot} was counted on ${day}, after this day.` : "One of the lots was counted after this day."} Nothing was saved, and both lots stay as they were. Return it with a reason or correct the date.`,
      shortPending: [
        "The harvested lot does not have all this coffee",
        "Nothing was saved, and both lots stay as they were. Check the kg used and the harvest before deciding.",
      ],
      shortDuplicate: [
        "Part of these bags already left the lot",
        "Nothing was saved, and both lots stay as they were. Check what left the green coffee lot.",
      ],
      short: [
        "One of the lots would go below zero",
        "Nothing was saved, and both lots stay as they were. Check the kg, the bags and what already left the lots.",
      ],
      weight: [
        "The bags weigh more than the coffee used",
        "Nothing was saved, and both lots stay as they were. Check the kg and the bags. Correct it with a reason or return it.",
      ],
      wrongLot: [
        "One of the lots does not work for this record",
        "The coffee leaves a harvested lot, in kg, and goes into a green coffee lot, in bags. Nothing was saved, and both lots stay as they were. Correct it with a reason or return it.",
      ],
    },
  },
  {
    changes: "Lo que cambia este registro",
    leaves: (lot, used) => (
      <>
        Sale de {lot}: {used}
      </>
    ),
    enters: (lot, bags) => (
      <>
        Entra en {lot}: {bags}
      </>
    ),
    someLot: "un lote por revisar",
    form: {
      caps: "Beneficio del café",
      title: "¿Cuánto café se usó?",
      offers: ["beneficio del café"],
      pending: "Continúe el beneficio del café que aún no se guardó",
      saving: "Guardando el beneficio del café…",
      another: "Anotar otro",
      here: "Anotar café",
    },
    words: {
      lot: "lote",
      lots: "lotes",
      nothing: "nada cambia en los lotes",
      never: "no cambia los lotes",
      approved: "El café usado salió de un lote y los sacos entraron en el otro.",
      corrected: "Los dos lotes pasan a contar solo el valor corregido.",
      suspected: {
        title: "Ya hay un registro igual en este día",
        ask: "Revise si es el mismo café antes de aprobar.",
        refused:
          "Nada cambió en los lotes. Si es el mismo café, vincúlelo al original. Si fueron dos, confirme.",
        distinct: "Son registros diferentes",
      },
      original: {
        about: "Elija el registro que ya cuenta este café. Solo ese va a cambiar los lotes.",
        waits: "El original aún está pendiente. Los lotes solo cambian cuando se revise.",
        none: "No hay otro beneficio del café en este día que pueda ser el original.",
      },
    },
    used: "Café cosechado usado, en kg",
    origin: "De qué lote salió",
    bags: "Sacos de 60 kg listos",
    bagUnit: "sacos",
    output: "A qué lote fueron",
    day: "Fecha del beneficio del café",
    noDay: "Ingrese la fecha del beneficio del café.",
    wrong: {
      origin: "Revise si este lote es de café cosechado, en kg.",
      output: "Revise si este lote es de café verde, en sacos.",
      weight: "Los sacos pesan más que el café usado. Revise los kg y los sacos.",
    },
    needs: {
      origin: "Elija de dónde salió el café. Sin eso, el registro no se puede revisar.",
      used: "Ingrese los kg usados. Sin ellos, el registro no se puede revisar.",
      output: "Elija a dónde fueron los sacos. Sin eso, el registro no se puede revisar.",
      bags: "Ingrese los sacos medidos. Sin ellos, el registro no se puede revisar.",
    },
    title: (bags) => `Café verde · ${bags ?? "Sacos por ingresar"}`,
    usedKg: (kg) => (kg ? `usó ${kg}` : "kg usados por ingresar"),
    lotsUnnamed: "Lotes sin nombre disponible",
    lotsToCheck: "Lotes por revisar",
    onlyFrom: (lot) => `De ${lot ?? "un lote sin nombre disponible"}, destino por revisar`,
    onlyTo: (lot) => `A ${lot ?? "un lote sin nombre disponible"}, origen por revisar`,
    facts: {
      origin: "Lote de café cosechado",
      used: "Café usado",
      output: "Lote de café verde",
      bags: "Sacos",
      unknown: "por ingresar",
      kg: "kg por ingresar",
      sacks: "sacos por ingresar",
    },
    took: (kg, lot) => `${kg ?? "Kg por ingresar"} de ${lot ?? "un lote por revisar"}`,
    gave: (bags, lot) => `${bags ?? "sacos por ingresar"} en ${lot ?? "un lote por revisar"}`,
    names: {
      origin: "el lote de café cosechado",
      used: "el total de kg usados",
      output: "el lote de café verde",
      bags: "el número de sacos",
    },
    why: {
      counted: "El saldo del lote ya cuenta este café",
      countedText: (lot, day) =>
        `${lot && day ? `${lot} se contó el ${day}, después de este día.` : "Uno de los lotes se contó después de este día."} No se guardó nada y los dos lotes siguen como estaban. Devuélvalo con el motivo o corrija la fecha.`,
      shortPending: [
        "El lote cosechado no tiene todo este café",
        "No se guardó nada y los dos lotes siguen como estaban. Revise los kg usados y la cosecha antes de decidir.",
      ],
      shortDuplicate: [
        "Parte de estos sacos ya salió del lote",
        "No se guardó nada y los dos lotes siguen como estaban. Revise lo que salió del lote de café verde.",
      ],
      short: [
        "Uno de los lotes quedaría con menos de cero",
        "No se guardó nada y los dos lotes siguen como estaban. Revise los kg, los sacos y lo que ya salió de los lotes.",
      ],
      weight: [
        "Los sacos pesan más que el café usado",
        "No se guardó nada y los dos lotes siguen como estaban. Revise los kg y los sacos. Corríjalo con motivo o devuélvalo.",
      ],
      wrongLot: [
        "Uno de los lotes no sirve para este registro",
        "El café sale de un lote cosechado, en kg, y entra en uno de café verde, en sacos. No se guardó nada y los dos lotes siguen como estaban. Corríjalo con motivo o devuélvalo.",
      ],
    },
  },
);

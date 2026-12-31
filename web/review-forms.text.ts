import { texts } from "./language.js";

export const words = texts(
  {
    noName: "lote sem nome disponível",
    findingName: "buscando o nome…",
    again: "Tentar de novo",
    cancel: "Cancelar",
    notYet: "Este dia ainda não chegou na fazenda. Confira a data e o relógio do aparelho.",
    sendBack: {
      title: "Devolver",
      about: (alias: string, nothing: string) =>
        `O registro volta para ${alias} corrigir, com o motivo. Até lá, ${nothing}.`,
      name: "Devolver com este motivo",
      doing: "Devolvendo",
      pickReason: "Escolha por que devolver.",
      why: "Por que devolver?",
    },
    /** A gestão corrige o registro. `lots` é “tanques”, “lotes”. */
    correct: {
      title: "Corrigir com motivo",
      findAgain: (lots: string) => `Buscar os ${lots} de novo`,
      wait: (lots: string) => `Aguarde os ${lots}`,
      finding: (lots: string) => `Buscando os ${lots}`,
      failed: (lots: string) => `Não foi possível abrir a lista de ${lots}`,
      pickReason: "Escolha o motivo da correção.",
      pending: "A correção já deixa o registro conferido. O que estava antes fica no histórico.",
      reviewed: (corrected: string) => `${corrected} O que estava antes fica no histórico.`,
      name: "Salvar correção",
      doing: "Salvando a correção",
      why: "Por que corrigir?",
    },
    /** Quem anotou corrige o devolvido. */
    resubmit: {
      title: "Corrigir e reapresentar",
      about:
        "É o mesmo registro. Ele volta a aguardar conferência, e o que você tinha anotado fica no histórico.",
      name: "Reapresentar",
      doing: "Enviando",
      why: "O que você corrigiu?",
    },
    link: {
      title: "Ligar ao original",
      findAgain: "Buscar de novo",
      doing: "Ligando ao original",
      busy: "Ligando ao original…",
      pick: "Escolha o registro original.",
      loading: "Buscando os registros deste dia…",
      failed: "Não foi possível abrir os registros deste dia",
      which: "Qual é o original?",
      see: "Ver registro escolhido",
    },
    undo: {
      now: (amount: string) => `Agora há ${amount} nele.`,
      nowEach: (each: string) => `Agora há ${each}.`,
      inLot: (amount: string, lot: string) => `${amount} em ${lot}`,
      about:
        "Este registro já valia. Ligado ao original, ele deixa de contar e continua no histórico.",
      other: "Escolher outro",
    },
  },
  {
    noName: "lot with no name available",
    findingName: "loading the name…",
    again: "Try again",
    cancel: "Cancel",
    notYet: "This day has not started yet at the farm. Check the date and the device clock.",
    sendBack: {
      title: "Return",
      about: (alias, nothing) =>
        `The record goes back to ${alias} to correct, with the reason. Until then, ${nothing}.`,
      name: "Return with this reason",
      doing: "Returning",
      pickReason: "Choose why you are returning it.",
      why: "Why return it?",
    },
    correct: {
      title: "Correct with a reason",
      findAgain: (lots) => `Load the ${lots} again`,
      wait: (lots) => `Wait for the ${lots}`,
      finding: (lots) => `Loading the ${lots}`,
      failed: (lots) => `Could not open the list of ${lots}`,
      pickReason: "Choose the reason for the correction.",
      pending:
        "The correction also marks the record as reviewed. What was there before stays in the history.",
      reviewed: (corrected) => `${corrected} What was there before stays in the history.`,
      name: "Save correction",
      doing: "Saving the correction",
      why: "Why correct it?",
    },
    resubmit: {
      title: "Correct and resubmit",
      about:
        "It is the same record. It goes back to waiting for review, and what you had recorded stays in the history.",
      name: "Resubmit",
      doing: "Sending",
      why: "What did you correct?",
    },
    link: {
      title: "Link to the original",
      findAgain: "Load again",
      doing: "Linking to the original",
      busy: "Linking to the original…",
      pick: "Choose the original record.",
      loading: "Loading the records for this day…",
      failed: "Could not open the records for this day",
      which: "Which one is the original?",
      see: "See chosen record",
    },
    undo: {
      now: (amount) => `Now on hand: ${amount}.`,
      nowEach: (each) => `Now on hand: ${each}.`,
      inLot: (amount, lot) => `${amount} in ${lot}`,
      about:
        "This record already counted. Once linked to the original, it no longer counts and stays in the history.",
      other: "Choose another",
    },
  },
  {
    noName: "lote sin nombre disponible",
    findingName: "buscando el nombre…",
    again: "Intentar de nuevo",
    cancel: "Cancelar",
    notYet: "Este día aún no llegó a la finca. Revise la fecha y el reloj del dispositivo.",
    sendBack: {
      title: "Devolver",
      about: (alias, nothing) =>
        `El registro vuelve a ${alias} para corregir, con el motivo. Hasta entonces, ${nothing}.`,
      name: "Devolver con este motivo",
      doing: "Devolviendo",
      pickReason: "Elija por qué devolverlo.",
      why: "¿Por qué devolverlo?",
    },
    correct: {
      title: "Corregir con motivo",
      findAgain: (lots) => `Buscar los ${lots} de nuevo`,
      wait: (lots) => `Espere los ${lots}`,
      finding: (lots) => `Buscando los ${lots}`,
      failed: (lots) => `No se pudo abrir la lista de ${lots}`,
      pickReason: "Elija el motivo de la corrección.",
      pending:
        "La corrección ya deja el registro revisado. Lo que estaba antes queda en el historial.",
      reviewed: (corrected) => `${corrected} Lo que estaba antes queda en el historial.`,
      name: "Guardar corrección",
      doing: "Guardando la corrección",
      why: "¿Por qué corregirlo?",
    },
    resubmit: {
      title: "Corregir y presentar de nuevo",
      about:
        "Es el mismo registro. Vuelve a quedar en espera de revisión, y lo que usted había anotado queda en el historial.",
      name: "Presentar de nuevo",
      doing: "Enviando",
      why: "¿Qué corrigió?",
    },
    link: {
      title: "Vincular al original",
      findAgain: "Buscar de nuevo",
      doing: "Vinculando al original",
      busy: "Vinculando al original…",
      pick: "Elija el registro original.",
      loading: "Buscando los registros de este día…",
      failed: "No se pudieron abrir los registros de este día",
      which: "¿Cuál es el original?",
      see: "Ver registro elegido",
    },
    undo: {
      now: (amount) => `Ahora hay ${amount} en él.`,
      nowEach: (each) => `Ahora hay ${each}.`,
      inLot: (amount, lot) => `${amount} en ${lot}`,
      about:
        "Este registro ya contaba. Vinculado al original, deja de contar y sigue en el historial.",
      other: "Elegir otro",
    },
  },
);

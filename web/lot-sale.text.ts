import { texts } from "./language.js";

export const words = texts(
  {
    /** As mesmas palavras do histórico do lote. */
    reasons: {
      missing_data: "Faltava informação",
      wrong_quantity: "A quantidade estava errada",
      mismatch: "A contagem não bateu",
      other: "Outro motivo",
    },
    wrong: {
      heads: "Escreva um número inteiro de cabeças, como 8.",
      noHeads: "Escreva quantas cabeças podem ser vendidas. Se nenhuma pode, escreva 0.",
      reason: "Escolha o motivo da mudança.",
      beforeCount: (day: string) =>
        `O lote foi contado em ${day}. Escolha esse dia ou um depois dele.`,
      tooMany: (heads: string) => `O lote tem ${heads}. Não dá para vender mais do que isso.`,
    },
    back: "Voltar ao lote",
    title: "Quantas podem ser vendidas?",
    loading: "Abrindo o lote…",
    kept: "O que você escreveu continua aqui.",
    has: (heads: string) => `O lote tem ${heads}.`,
    unknown: "Ainda não se sabe quantas podem ser vendidas.",
    eligible: (heads: string) => `Aptas para venda agora: ${heads}.`,
    closed: {
      uncounted: "Falta contar o lote",
      uncountedWhy:
        "Informe o saldo antes. Sem ele não dá para saber quantas cabeças podem ser vendidas.",
      enter: "Informar saldo",
      other: "Este lote não é de gado",
      otherWhy: "Só lote de gado tem cabeças para vender.",
      see: "Ver o lote",
    },
    heads: "Cabeças que podem ser vendidas",
    headsHint: "Conte as que você aceita vender hoje. Se nenhuma pode, escreva 0.",
    reason: "Por que mudar?",
    day: "Dia da mudança",
    save: "Guardar",
    saving: "Guardando",
    reread: "Reler o lote",
    refused: "As cabeças para vender não mudaram",
    unsure: "Ainda sem confirmação",
    changed: "O lote mudou antes desta gravação",
    arrived: "O primeiro envio já tinha chegado",
    refusals: {
      VERSION_CONFLICT:
        "Outra pessoa, outra aba ou uma conferência mudou o lote. O que você escreveu continua aqui e não foi guardado. Releia o lote antes de tentar de novo.",
      KEY_CONFLICT:
        "Ele levou o que estava escrito antes. Releia o lote para ver como ficou. O que está escrito agora não foi guardado.",
      INVALID_STATE: "O lote pode ter mudado. Releia e confira a quantidade.",
    },
  },
  {
    reasons: {
      missing_data: "Information was missing",
      wrong_quantity: "The quantity was wrong",
      mismatch: "The count did not match",
      other: "Other reason",
    },
    wrong: {
      heads: "Enter a whole number of head, such as 8.",
      noHeads: "Enter how many head can be sold. If none can, enter 0.",
      reason: "Choose the reason for the change.",
      beforeCount: (day) => `The lot was counted on ${day}. Choose that date or a later one.`,
      tooMany: (heads) => `The lot has ${heads}. You cannot sell more than that.`,
    },
    back: "Back to the lot",
    title: "How many can be sold?",
    loading: "Opening the lot…",
    kept: "What you typed is still here.",
    has: (heads) => `The lot has ${heads}.`,
    unknown: "It is not known yet how many can be sold.",
    eligible: (heads) => `Ready for sale now: ${heads}.`,
    closed: {
      uncounted: "The lot has not been counted",
      uncountedWhy:
        "Enter the balance first. Without it, there is no way to know how many head can be sold.",
      enter: "Enter balance",
      other: "This is not a cattle lot",
      otherWhy: "Only cattle lots have head to sell.",
      see: "See the lot",
    },
    heads: "Head that can be sold",
    headsHint: "Count the ones you are willing to sell today. If none can be sold, enter 0.",
    reason: "Why change it?",
    day: "Date of the change",
    save: "Save",
    saving: "Saving",
    reread: "Reload the lot",
    refused: "The number of head to sell did not change",
    unsure: "Not confirmed yet",
    changed: "The lot changed before this was saved",
    arrived: "The first submission had already arrived",
    refusals: {
      VERSION_CONFLICT:
        "Another person, another tab or a review changed the lot. What you typed is still here and was not saved. Reload the lot before trying again.",
      KEY_CONFLICT:
        "It carried what was written before. Reload the lot to see how it is now. What is written now was not saved.",
      INVALID_STATE: "The lot may have changed. Reload it and check the quantity.",
    },
  },
  {
    reasons: {
      missing_data: "Faltaba información",
      wrong_quantity: "La cantidad estaba mal",
      mismatch: "El conteo no coincidió",
      other: "Otro motivo",
    },
    wrong: {
      heads: "Escriba un número entero de cabezas, como 8.",
      noHeads: "Escriba cuántas cabezas se pueden vender. Si no se puede ninguna, escriba 0.",
      reason: "Elija el motivo del cambio.",
      beforeCount: (day) => `El lote se contó el ${day}. Elija esa fecha o una posterior.`,
      tooMany: (heads) => `El lote tiene ${heads}. No se puede vender más que eso.`,
    },
    back: "Volver al lote",
    title: "¿Cuántas se pueden vender?",
    loading: "Abriendo el lote…",
    kept: "Lo que usted escribió sigue aquí.",
    has: (heads) => `El lote tiene ${heads}.`,
    unknown: "Aún no se sabe cuántas se pueden vender.",
    eligible: (heads) => `Aptas para la venta ahora: ${heads}.`,
    closed: {
      uncounted: "Falta contar el lote",
      uncountedWhy:
        "Ingrese el saldo antes. Sin él no se puede saber cuántas cabezas se pueden vender.",
      enter: "Ingresar saldo",
      other: "Este lote no es de ganado",
      otherWhy: "Solo los lotes de ganado tienen cabezas para vender.",
      see: "Ver el lote",
    },
    heads: "Cabezas que se pueden vender",
    headsHint: "Cuente las que usted acepta vender hoy. Si no se puede ninguna, escriba 0.",
    reason: "¿Por qué cambiar?",
    day: "Fecha del cambio",
    save: "Guardar",
    saving: "Guardando",
    reread: "Volver a leer el lote",
    refused: "Las cabezas para vender no cambiaron",
    unsure: "Aún sin confirmación",
    changed: "El lote cambió antes de guardar esto",
    arrived: "El primer envío ya había llegado",
    refusals: {
      VERSION_CONFLICT:
        "Otra persona, otra pestaña o una revisión cambió el lote. Lo que usted escribió sigue aquí y no se guardó. Vuelva a leer el lote antes de intentar de nuevo.",
      KEY_CONFLICT:
        "Llevó lo que estaba escrito antes. Vuelva a leer el lote para ver cómo quedó. Lo que está escrito ahora no se guardó.",
      INVALID_STATE: "El lote puede haber cambiado. Vuelva a leerlo y revise la cantidad.",
    },
  },
);

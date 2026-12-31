import { texts } from "./language.js";

export const words = texts(
  {
    back: "Voltar ao lote",
    title: "O que falta ou está errado?",
    loading: "Abrindo o lote…",
    readAgain: "O lote foi lido de novo. O que você escreveu continua aqui.",
    coffeeIntro: "A qualidade e a praça decidem quais preços servem para comparar.",
    intro: "A praça decide quais preços servem para comparar.",
    labels: { quality: "Qualidade", market: "Praça de venda" },
    selling: "Há venda em aberto neste lote",
    reserved: (quantity: string) => `Reservado: ${quantity}.`,
    seeSales: "Ver as vendas",
    reason: "Motivo da correção",
    oldKept: "O valor antigo fica guardado com o motivo.",
    pickReason: "Escolha o motivo",
    save: "Guardar",
    saving: "Guardando",
    seeLot: "Ver o lote",
    reread: "Reler o lote",
    unsure: "Ainda sem confirmação",
    arrived: "O primeiro envio tinha chegado",
    unchanged: "O lote não mudou",
    refusals: {
      VERSION_CONFLICT:
        "Alguém mexeu neste lote depois que você abriu esta tela. Nada foi guardado. O que você escreveu continua aqui.",
      KEY_CONFLICT:
        "O lote foi guardado com o que estava escrito antes. O que está na tela agora não foi. Veja o lote antes de mudar de novo.",
      UNAVAILABLE:
        "O sistema está fora do ar. O que você escreveu continua aqui. Tente daqui a pouco: nada será guardado duas vezes.",
      INVALID_STATE: "Nada foi guardado. Releia o lote e confira.",
      INCOMPLETE_DATA:
        "Falta o motivo da correção. Nada foi guardado. O que você escreveu continua aqui.",
    },
    /** O que segura o lote é a venda, e a frase dela vem junto. */
    heldBack: (held: string) => `Nada foi guardado. ${held}`,
  },
  {
    back: "Back to the lot",
    title: "What is missing or wrong?",
    loading: "Opening the lot…",
    readAgain: "The lot was reloaded. What you typed is still here.",
    coffeeIntro: "The quality and the market location decide which prices can be compared.",
    intro: "The market location decides which prices can be compared.",
    labels: { quality: "Quality", market: "Market location" },
    selling: "There is an open sale on this lot",
    reserved: (quantity) => `Reserved: ${quantity}.`,
    seeSales: "See the sales",
    reason: "Reason for the correction",
    oldKept: "The old value is kept with the reason.",
    pickReason: "Choose the reason",
    save: "Save",
    saving: "Saving",
    seeLot: "See the lot",
    reread: "Reload the lot",
    unsure: "Not confirmed yet",
    arrived: "The first submission had arrived",
    unchanged: "The lot did not change",
    refusals: {
      VERSION_CONFLICT:
        "Someone changed this lot after you opened this screen. Nothing was saved. What you typed is still here.",
      KEY_CONFLICT:
        "The lot was saved with what was written before. What is on the screen now was not. See the lot before changing it again.",
      UNAVAILABLE:
        "The system is down. What you typed is still here. Try again in a while: nothing will be saved twice.",
      INVALID_STATE: "Nothing was saved. Reload the lot and check.",
      INCOMPLETE_DATA:
        "The reason for the correction is missing. Nothing was saved. What you typed is still here.",
    },
    heldBack: (held) => `Nothing was saved. ${held}`,
  },
  {
    back: "Volver al lote",
    title: "¿Qué falta o está mal?",
    loading: "Abriendo el lote…",
    readAgain: "El lote se leyó de nuevo. Lo que usted escribió sigue aquí.",
    coffeeIntro: "La calidad y la plaza deciden qué precios sirven para comparar.",
    intro: "La plaza decide qué precios sirven para comparar.",
    labels: { quality: "Calidad", market: "Plaza" },
    selling: "Hay una venta abierta en este lote",
    reserved: (quantity) => `Reservado: ${quantity}.`,
    seeSales: "Ver las ventas",
    reason: "Motivo de la corrección",
    oldKept: "El valor anterior queda guardado con el motivo.",
    pickReason: "Elija el motivo",
    save: "Guardar",
    saving: "Guardando",
    seeLot: "Ver el lote",
    reread: "Volver a leer el lote",
    unsure: "Aún sin confirmación",
    arrived: "El primer envío ya había llegado",
    unchanged: "El lote no cambió",
    refusals: {
      VERSION_CONFLICT:
        "Alguien cambió este lote después de que usted abrió esta pantalla. No se guardó nada. Lo que usted escribió sigue aquí.",
      KEY_CONFLICT:
        "El lote se guardó con lo que estaba escrito antes. Lo que está en la pantalla ahora no. Vea el lote antes de cambiarlo de nuevo.",
      UNAVAILABLE:
        "El sistema no está disponible. Lo que usted escribió sigue aquí. Intente en un rato: nada se guardará dos veces.",
      INVALID_STATE: "No se guardó nada. Vuelva a leer el lote y revise.",
      INCOMPLETE_DATA:
        "Falta el motivo de la corrección. No se guardó nada. Lo que usted escribió sigue aquí.",
    },
    heldBack: (held) => `No se guardó nada. ${held}`,
  },
);

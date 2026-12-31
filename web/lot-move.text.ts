import { texts } from "./language.js";

export const words = texts(
  {
    back: "Voltar ao lote",
    title: "O que mudou no lote?",
    loading: "Abrindo o lote…",
    readAgain: "Os saldos foram lidos de novo. O que você escreveu continua aqui.",
    uncounted: {
      here: "Este lote ainda não tem saldo",
      hereWhy: "Sem saber quanto há nele, não dá para registrar perda, saída, acerto nem passagem.",
      enter: "Informar saldo",
      there: "O lote que recebe ainda não tem saldo",
      thereWhy:
        "Informe quanto há nele antes de passar algo. O que você escreveu aqui espera por você.",
      enterOf: (lot: string) => `Informar saldo de ${lot}`,
    },
    kind: "O que aconteceu",
    to: "Para qual lote",
    toHint: (unit: string) => `Só aparecem os lotes contados em ${unit}.`,
    noOther: (unit: string) => `Não há outro lote contado em ${unit}. Abra um para poder passar.`,
    pickLot: "Escolha o lote",
    day: "Dia em que aconteceu",
    countedHere: (day: string) =>
      `Este lote foi contado em ${day}. O que veio antes já está no saldo.`,
    countedThere: (day: string) =>
      `O lote que recebe foi contado em ${day}. O que veio antes já está no saldo.`,
    reason: "Motivo",
    reasonHint: "Fica no histórico do lote.",
    pickReason: "Escolha o motivo",
    save: "Registrar movimento",
    saving: "Registrando",
    unsure: "Ainda sem confirmação",
    arrived: "O primeiro envio tinha chegado",
    refused: "O movimento não foi registrado",
    seeLot: "Ver o lote",
    rereadBoth: "Reler os dois lotes",
    reread: "Reler o lote",
    nothing: "Nada foi gravado.",
    nothingInBoth: "Nada foi gravado em nenhum dos dois.",
    /** `nothing` é a frase inteira que diz que nada foi gravado, com um lote ou com dois. */
    refusals: {
      lotChanged: (nothing: string) =>
        `O lote mudou depois que você abriu esta tela. ${nothing} O que você escreveu continua aqui.`,
      oneChanged: (nothing: string) =>
        `Um dos lotes mudou depois que você abriu esta tela. ${nothing} O que você escreveu continua aqui.`,
      sent: "O movimento foi registrado com o que estava escrito antes. O que está na tela agora não foi. Veja o lote antes de registrar outro.",
      down: "O sistema está fora do ar. O que você escreveu continua aqui. Tente daqui a pouco: nada será guardado duas vezes.",
      destination: (nothing: string) =>
        `O lote escolhido não pode receber esta passagem. ${nothing} Releia os lotes e escolha outro.`,
      state: (nothing: string) => `${nothing} Confira a quantidade.`,
      stateOfBoth: (nothing: string) =>
        `${nothing} Confira se quem recebe é outro lote e se a quantidade está certa.`,
      unit: (nothing: string) =>
        `Os lotes não são contados na mesma unidade. ${nothing} Releia os lotes e confira.`,
      incomplete: (nothing: string) => `Falta informar o saldo de um dos lotes. ${nothing}`,
    },
    check: {
      one: "O lote agora",
      both: "Os dois lotes agora",
      from: "De onde sai",
      to: "Quem recebe",
      exit: "A saída só baixa o saldo. Ela não registra venda nem recebimento.",
      coffee: "O café que passa vale pela qualidade e pela safra do lote que recebe.",
      beef: "No lote que recebe, estas cabeças só entram em venda quando você indicar.",
      eligible: "Se ficarem menos cabeças do que as aptas para venda, esse número baixa junto.",
    },
    now: {
      unknown: "Não se sabe",
      physical: "Físico",
      reserved: "Reservado",
      free: "Livre",
      quality: "Qualidade",
      noQuality: "Não informada",
      crop: "Safra",
      noCrop: "Não informada",
      eligible: "Aptas para venda",
      noEligible: "Não informado",
    },
  },
  {
    back: "Back to the lot",
    title: "What changed in the lot?",
    loading: "Opening the lot…",
    readAgain: "The balances were reloaded. What you typed is still here.",
    uncounted: {
      here: "This lot has no balance yet",
      hereWhy:
        "Without knowing how much is in it, you cannot record a loss, stock going out, an adjustment or a transfer.",
      enter: "Enter balance",
      there: "The lot that receives it has no balance yet",
      thereWhy:
        "Enter how much is in it before transferring anything. What you typed here will wait for you.",
      enterOf: (lot) => `Enter balance for ${lot}`,
    },
    kind: "What happened",
    to: "To which lot",
    toHint: (unit) => `Only lots counted in ${unit} appear here.`,
    noOther: (unit) =>
      `There is no other lot counted in ${unit}. Open one so you can make the transfer.`,
    pickLot: "Choose the lot",
    day: "Date it happened",
    countedHere: (day) =>
      `This lot was counted on ${day}. What came before is already in the balance.`,
    countedThere: (day) =>
      `The lot that receives it was counted on ${day}. What came before is already in the balance.`,
    reason: "Reason",
    reasonHint: "It stays in the lot history.",
    pickReason: "Choose the reason",
    save: "Record movement",
    saving: "Recording",
    unsure: "Not confirmed yet",
    arrived: "The first submission had arrived",
    refused: "The movement was not recorded",
    seeLot: "See the lot",
    rereadBoth: "Reload both lots",
    reread: "Reload the lot",
    nothing: "Nothing was saved.",
    nothingInBoth: "Nothing was saved in either lot.",
    refusals: {
      lotChanged: (nothing) =>
        `The lot changed after you opened this screen. ${nothing} What you typed is still here.`,
      oneChanged: (nothing) =>
        `One of the lots changed after you opened this screen. ${nothing} What you typed is still here.`,
      sent: "The movement was recorded with what was written before. What is on the screen now was not. See the lot before recording another one.",
      down: "The system is down. What you typed is still here. Try again in a while: nothing will be saved twice.",
      destination: (nothing) =>
        `The chosen lot cannot receive this transfer. ${nothing} Reload the lots and choose another one.`,
      state: (nothing) => `${nothing} Check the quantity.`,
      stateOfBoth: (nothing) =>
        `${nothing} Check that the receiving lot is a different one and that the quantity is right.`,
      unit: (nothing) =>
        `The lots are not counted in the same unit. ${nothing} Reload the lots and check.`,
      incomplete: (nothing) => `The balance of one of the lots has not been entered. ${nothing}`,
    },
    check: {
      one: "The lot now",
      both: "Both lots now",
      from: "Where it leaves",
      to: "Where it goes",
      exit: "An exit only lowers the balance. It does not record a sale or a payment received.",
      coffee:
        "The transferred coffee takes the quality and the crop year of the lot that receives it.",
      beef: "In the lot that receives them, these head can only be sold after you mark them for sale.",
      eligible:
        "If fewer head are left than the ones ready for sale, that number goes down with it.",
    },
    now: {
      unknown: "Unknown",
      physical: "On hand",
      reserved: "Reserved",
      free: "Available",
      quality: "Quality",
      noQuality: "Not provided",
      crop: "Crop year",
      noCrop: "Not provided",
      eligible: "Ready for sale",
      noEligible: "Not provided",
    },
  },
  {
    back: "Volver al lote",
    title: "¿Qué cambió en el lote?",
    loading: "Abriendo el lote…",
    readAgain: "Los saldos se leyeron de nuevo. Lo que usted escribió sigue aquí.",
    uncounted: {
      here: "Este lote aún no tiene saldo",
      hereWhy:
        "Sin saber cuánto hay en él, no se puede registrar pérdida, salida, ajuste ni traslado.",
      enter: "Ingresar saldo",
      there: "El lote que recibe aún no tiene saldo",
      thereWhy:
        "Ingrese cuánto hay en él antes de trasladar algo. Lo que usted escribió aquí lo espera.",
      enterOf: (lot) => `Ingresar saldo de ${lot}`,
    },
    kind: "Qué pasó",
    to: "A qué lote",
    toHint: (unit) => `Solo aparecen los lotes que se cuentan en ${unit}.`,
    noOther: (unit) =>
      `No hay otro lote que se cuente en ${unit}. Abra uno para poder hacer el traslado.`,
    pickLot: "Elija el lote",
    day: "Fecha en que pasó",
    countedHere: (day) => `Este lote se contó el ${day}. Lo que vino antes ya está en el saldo.`,
    countedThere: (day) =>
      `El lote que recibe se contó el ${day}. Lo que vino antes ya está en el saldo.`,
    reason: "Motivo",
    reasonHint: "Queda en el historial del lote.",
    pickReason: "Elija el motivo",
    save: "Registrar movimiento",
    saving: "Registrando",
    unsure: "Aún sin confirmación",
    arrived: "El primer envío ya había llegado",
    refused: "El movimiento no se registró",
    seeLot: "Ver el lote",
    rereadBoth: "Volver a leer los dos lotes",
    reread: "Volver a leer el lote",
    nothing: "No se guardó nada.",
    nothingInBoth: "No se guardó nada en ninguno de los dos.",
    refusals: {
      lotChanged: (nothing) =>
        `El lote cambió después de que usted abrió esta pantalla. ${nothing} Lo que usted escribió sigue aquí.`,
      oneChanged: (nothing) =>
        `Uno de los lotes cambió después de que usted abrió esta pantalla. ${nothing} Lo que usted escribió sigue aquí.`,
      sent: "El movimiento se registró con lo que estaba escrito antes. Lo que está en la pantalla ahora no. Vea el lote antes de registrar otro.",
      down: "El sistema no está disponible. Lo que usted escribió sigue aquí. Intente en un rato: nada se guardará dos veces.",
      destination: (nothing) =>
        `El lote elegido no puede recibir este traslado. ${nothing} Vuelva a leer los lotes y elija otro.`,
      state: (nothing) => `${nothing} Revise la cantidad.`,
      stateOfBoth: (nothing) =>
        `${nothing} Revise si el que recibe es otro lote y si la cantidad está bien.`,
      unit: (nothing) =>
        `Los lotes no se cuentan en la misma unidad. ${nothing} Vuelva a leer los lotes y revise.`,
      incomplete: (nothing) => `Falta ingresar el saldo de uno de los lotes. ${nothing}`,
    },
    check: {
      one: "El lote ahora",
      both: "Los dos lotes ahora",
      from: "De dónde sale",
      to: "Quién recibe",
      exit: "La salida solo baja el saldo. No registra venta ni cobro.",
      coffee: "El café que pasa toma la calidad y el año de cosecha del lote que recibe.",
      beef: "En el lote que recibe, estas cabezas solo entran en venta cuando usted lo indique.",
      eligible: "Si quedan menos cabezas que las aptas para la venta, ese número baja también.",
    },
    now: {
      unknown: "No se sabe",
      physical: "Físico",
      reserved: "Reservado",
      free: "Libre",
      quality: "Calidad",
      noQuality: "No informada",
      crop: "Año de cosecha",
      noCrop: "No informado",
      eligible: "Aptas para la venta",
      noEligible: "No informado",
    },
  },
);

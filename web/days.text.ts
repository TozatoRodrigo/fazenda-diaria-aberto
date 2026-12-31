import type { Problem, Rule } from "./api.js";
import type { Outcome } from "./days-api.js";
import { texts } from "./language.js";
import type { Told } from "./trade.js";

export const words = texts(
  {
    late: "Se algo deste dia chegar depois, ele reabre e pede nova decisão.",
    asking: "Consultando o dia…",
    asked: (hour: string) => `Consulta das ${hour}`,
    refresh: "Atualizar",

    blank: [
      "Ainda não chegou nenhuma anotação",
      "Nem de leite, café, gado ou gasto. O texto livre fica no Diário.",
    ] satisfies Told,
    closed: "Dia fechado",
    /** `at` é a hora no meio da frase: “às 16h35”. */
    closedOn: (day: string, at: string) => `Em ${day}, ${at}.`,
    reopened: "Dia reaberto",
    reopening: "Algo deste dia chegou ou mudou depois do fechamento.",
    decideAgain: (missing: string) => `Pede nova decisão: ${missing}.`,
    closeAgain: "Falta fechar de novo.",
    open: "Dia aberto",
    undecided: (missing: string) => `Falta decidir: ${missing}.`,
    onlyClose: "Falta só fechar.",
    received: (day: string, at: string) => `Último envio de rotina da fazenda: ${day}, ${at}.`,
    neverReceived: "Nenhum envio de rotina chegou à fazenda até agora.",

    glance: "Situação do dia",
    toActivities: "Ver atividades",
    unread: "Não foi possível consultar o dia",

    back: "Voltar para Hoje",
    title: (day: string) => `Dia ${day}`,
    unopened: "Não foi possível abrir o dia",
    unreadAfter: "Falta mostrar como o dia ficou",
    refreshFirst: "Para conferir ou fechar, toque antes em Atualizar.",
    around: "Outros dias",
    other: "Ver outro dia",
    openDay: "Abrir o dia",

    activities: "Atividades",
    noAnswer: "Escolha uma das duas respostas.",
    declared: (alias: string) =>
      `${alias} anotou dia sem movimento. A sua resposta vale também para esse registro.`,
    ask: (activity: string) => `Houve movimento em ${activity}?`,
    check: (activity: string) => `Conferir ${activity}`,
    saving: "Guardando…",
    again: "Tentar de novo",

    expenses: "Gastos do dia",
    checked: "Revisados",
    unchecked: "Falta revisar",
    toExpenses: "Ver gastos",
    howExpenses: "Veja se os gastos deste dia estão certos. Se não houve gasto, marque também.",
    checkExpenses: "Marcar gastos como revisados",

    unresolved: "Por resolver",
    changedNow: "Algo mudou agora há pouco. Toque em Atualizar para ver o que falta.",
    waiting: (alias: string, hour: string) => `${alias}, ${hour}. Aguarda a sua conferência.`,
    returned: (alias: string) => `Devolvido. Falta ${alias} corrigir e enviar de novo.`,
    disputed: (litres: string) => `${litres} em discussão`,
    someDisputed: "Litros em discussão",
    disputedOf: (tank: string) => `Coleta de ${tank}. Resolva com o laticínio.`,

    unaccepted: "Coletas a conferir",
    whyUnaccepted: "Falta o aceite do laticínio. Isso não impede de fechar o dia.",
    unacceptedOf: (tank: string) => `${tank}. A conferir.`,

    close: "Fechar o dia",
    closedAt: (day: string, at: string) => `Fechado em ${day}, ${at}.`,
    future: "Este dia ainda não chegou. Dá para fechar o de hoje ou um que já passou.",
    before: "Antes de fechar, falta:",
    beforeActivities: (activities: string) =>
      `Dizer se houve movimento em ${activities}, na parte Atividades.`,
    beforeExpenses: "Revisar os gastos, na parte Gastos do dia.",
    beforeUnresolved: "Abrir e resolver cada item da parte Por resolver.",
    ready: "Tudo o que se sabe deste dia está conferido.",
    confirm: (day: string) => `Fechar ${day}?`,
    expensesChecked: "Gastos: revisados",
    closeDay: (day: string) => `Fechar ${day}`,
    closing: "Fechando…",
    keepOpen: "Voltar sem fechar",

    /** O que o servidor confirmou. */
    done: {
      expenses: ["Gastos revisados", "Um gasto novo deste dia pede outra revisão."] satisfies Told,
      movement: {
        title: (activity: string) => `${activity} com movimento`,
        text: (activity: string) =>
          `Se alguém anotou dia sem movimento em ${activity}, o registro voltou para correção.`,
      },
      noActivity: {
        title: (activity: string) => `${activity} sem movimento`,
        text: "Vale só para esta atividade neste dia. O registro que esperava por isso está conferido.",
      },
    },

    /** Recusas em que só reler mostra o que decidir. */
    changed: {
      VERSION_CONFLICT: [
        "O dia mudou",
        "Chegou algo novo ou outra aba decidiu antes. O seu pedido não foi gravado. Releia antes de decidir de novo.",
      ],
      KEY_CONFLICT: ["O primeiro envio já tinha chegado", "Releia o dia para ver como ele ficou."],
      INCOMPLETE_DATA: [
        "Ainda falta conferir algo",
        "O dia não foi fechado. Releia para ver o que falta.",
      ],
      INVALID_STATE: [
        "O sistema não aceitou esta decisão",
        "O dia pode estar fechado ou ter algo por resolver. Nada foi gravado. Releia para ver.",
      ],
    } satisfies Partial<Record<Problem | Rule, Told>>,
    /** A resposta que não bate com o que a fazenda registrou. */
    denied: {
      movement: {
        title: (activity: string) => `Não há movimento em ${activity} neste dia`,
        text: "Nada foi gravado. Se houve trabalho, ele precisa ser anotado antes. Se não houve, escolha Sem movimento.",
      },
      no_activity: {
        title: (activity: string) => `Há movimento em ${activity} neste dia`,
        text: "Nada foi gravado. Veja os lançamentos do dia. Se o trabalho aconteceu, escolha Com movimento.",
      },
    } satisfies Record<Outcome, { title: (activity: string) => string; text: string }>,
    toRecords: "Ver lançamentos",
    reread: "Reler o dia",
    unsure: "Ainda sem confirmação",
    notAllowed: "Sem permissão",
    unsaved: "Nada foi gravado",
    closeUnsure:
      "O sistema não respondeu, e ainda não se sabe se o dia fechou. Tente de novo: ele não fecha duas vezes.",
    whyNotAllowed: "Este acesso não pode decidir o dia. Nada foi gravado.",
    notYet: "Este dia ainda não chegou na fazenda.",
  },
  {
    late: "If something from this day arrives later, it reopens and needs a new decision.",
    asking: "Checking the day…",
    asked: (hour) => `Checked at ${hour}`,
    refresh: "Refresh",

    blank: [
      "No record has arrived yet",
      "Nothing for milk, coffee, cattle or expenses. Notes are in the Journal.",
    ],
    closed: "Day closed",
    closedOn: (day, at) => `On ${day} ${at}.`,
    reopened: "Day reopened",
    reopening: "Something from this day arrived or changed after it was closed.",
    decideAgain: (missing) => `Needs a new decision: ${missing}.`,
    closeAgain: "It has to be closed again.",
    open: "Day open",
    undecided: (missing) => `Still to decide: ${missing}.`,
    onlyClose: "It only has to be closed.",
    received: (day, at) => `Last routine submission from the farm: ${day} ${at}.`,
    neverReceived: "No routine submission has reached the farm so far.",

    glance: "Status of the day",
    toActivities: "See activities",
    unread: "Could not check the day",

    back: "Back to Today",
    title: (day) => `Day of ${day}`,
    unopened: "Could not open the day",
    unreadAfter: "The updated day has not loaded yet",
    refreshFirst: "To review or close, tap Refresh first.",
    around: "Other days",
    other: "See another day",
    openDay: "Open the day",

    activities: "Activities",
    noAnswer: "Choose one of the two answers.",
    declared: (alias) =>
      `${alias} recorded a no activity day. Your answer also applies to that record.`,
    ask: (activity) => `Was there any activity in ${activity}?`,
    check: (activity) => `Review ${activity}`,
    saving: "Saving…",
    again: "Try again",

    expenses: "Expenses of the day",
    checked: "Reviewed",
    unchecked: "Still to review",
    toExpenses: "See expenses",
    howExpenses:
      "Check that the expenses of this day are right. If there were no expenses, mark it too.",
    checkExpenses: "Mark expenses as reviewed",

    unresolved: "To resolve",
    changedNow: "Something changed just now. Tap Refresh to see what is left.",
    waiting: (alias, hour) => `${alias}, ${hour}. Waiting for your review.`,
    returned: (alias) => `Returned. ${alias} still has to correct it and send it again.`,
    disputed: (litres) => `${litres} in dispute`,
    someDisputed: "Liters in dispute",
    disputedOf: (tank) => `Milk pickup from ${tank}. Resolve it with the milk plant.`,

    unaccepted: "Milk pickups to be checked",
    whyUnaccepted:
      "What the milk plant accepted is still missing. This does not prevent closing the day.",
    unacceptedOf: (tank) => `${tank}. To be checked.`,

    close: "Close the day",
    closedAt: (day, at) => `Closed on ${day} ${at}.`,
    future: "This day has not come yet. You can close today or a past day.",
    before: "Before closing, you still have to:",
    beforeActivities: (activities) =>
      `Say if there was any activity in ${activities}, under Activities.`,
    beforeExpenses: "Review the expenses, under Expenses of the day.",
    beforeUnresolved: "Open and resolve each item under To resolve.",
    ready: "Everything known about this day is reviewed.",
    confirm: (day) => `Close ${day}?`,
    expensesChecked: "Expenses: reviewed",
    closeDay: (day) => `Close ${day}`,
    closing: "Closing…",
    keepOpen: "Go back without closing",

    done: {
      expenses: ["Expenses reviewed", "A new expense on this day needs another review."],
      movement: {
        title: (activity) => `${activity} with activity`,
        text: (activity) =>
          `If someone recorded a no activity day in ${activity}, the record went back for correction.`,
      },
      noActivity: {
        title: (activity) => `${activity} with no activity`,
        text: "This applies only to this activity on this day. The record that was waiting for this is reviewed.",
      },
    },

    changed: {
      VERSION_CONFLICT: [
        "The day changed",
        "Something new arrived or another tab decided first. Your request was not saved. Reload before deciding again.",
      ],
      KEY_CONFLICT: [
        "The first submission had already arrived",
        "Reload the day to see how it looks now.",
      ],
      INCOMPLETE_DATA: [
        "Something still needs review",
        "The day was not closed. Reload to see what is left.",
      ],
      INVALID_STATE: [
        "The system did not accept this decision",
        "The day may be closed or have something to resolve. Nothing was saved. Reload to see.",
      ],
    },
    denied: {
      movement: {
        title: (activity) => `There is no activity in ${activity} on this day`,
        text: "Nothing was saved. If there was work, it has to be recorded first. If there was none, choose No activity.",
      },
      no_activity: {
        title: (activity) => `There is activity in ${activity} on this day`,
        text: "Nothing was saved. See the entries of the day. If the work happened, choose With activity.",
      },
    },
    toRecords: "See entries",
    reread: "Reload the day",
    unsure: "Not confirmed yet",
    notAllowed: "Not allowed",
    unsaved: "Nothing was saved",
    closeUnsure:
      "The system did not respond, and it is not known yet if the day was closed. Try again: it will not be closed twice.",
    whyNotAllowed: "This account is not allowed to decide the day. Nothing was saved.",
    notYet: "This day has not started yet at the farm.",
  },
  {
    late: "Si algo de este día llega después, se reabre y pide una nueva decisión.",
    asking: "Consultando el día…",
    asked: (hour) => `Consulta de ${hour.startsWith("01:") ? "la" : "las"} ${hour}`,
    refresh: "Actualizar",

    blank: [
      "Aún no llegó ninguna anotación",
      "Ni de leche, café, ganado o gasto. El texto libre está en el Diario.",
    ],
    closed: "Día cerrado",
    closedOn: (day, at) => `El ${day}, ${at}.`,
    reopened: "Día reabierto",
    reopening: "Algo de este día llegó o cambió después del cierre.",
    decideAgain: (missing) => `Pide una nueva decisión: ${missing}.`,
    closeAgain: "Falta cerrarlo de nuevo.",
    open: "Día abierto",
    undecided: (missing) => `Falta decidir: ${missing}.`,
    onlyClose: "Solo falta cerrarlo.",
    received: (day, at) => `Último envío de rutina de la finca: ${day}, ${at}.`,
    neverReceived: "Hasta ahora ningún envío de rutina llegó a la finca.",

    glance: "Situación del día",
    toActivities: "Ver actividades",
    unread: "No se pudo consultar el día",

    back: "Volver a Hoy",
    title: (day) => `Día ${day}`,
    unopened: "No se pudo abrir el día",
    unreadAfter: "Falta mostrar cómo quedó el día",
    refreshFirst: "Para revisar o cerrar, toque antes Actualizar.",
    around: "Otros días",
    other: "Ver otro día",
    openDay: "Abrir el día",

    activities: "Actividades",
    noAnswer: "Elija una de las dos respuestas.",
    declared: (alias) =>
      `${alias} anotó un día sin movimiento. Su respuesta vale también para ese registro.`,
    ask: (activity) => `¿Hubo movimiento en ${activity}?`,
    check: (activity) => `Revisar ${activity}`,
    saving: "Guardando…",
    again: "Intentar de nuevo",

    expenses: "Gastos del día",
    checked: "Revisados",
    unchecked: "Falta revisar",
    toExpenses: "Ver gastos",
    howExpenses: "Vea si los gastos de este día están bien. Si no hubo gastos, márquelo también.",
    checkExpenses: "Marcar gastos como revisados",

    unresolved: "Por resolver",
    changedNow: "Algo cambió hace poco. Toque Actualizar para ver lo que falta.",
    waiting: (alias, hour) => `${alias}, ${hour}. En espera de su revisión.`,
    returned: (alias) => `Devuelto. Falta que ${alias} lo corrija y lo envíe de nuevo.`,
    disputed: (litres) => `${litres} en disputa`,
    someDisputed: "Litros en disputa",
    disputedOf: (tank) => `Recolección de ${tank}. Resuélvala con la planta procesadora.`,

    unaccepted: "Recolecciones por revisar",
    whyUnaccepted: "Falta lo aceptado por la planta. Esto no impide cerrar el día.",
    unacceptedOf: (tank) => `${tank}. Por revisar.`,

    close: "Cerrar el día",
    closedAt: (day, at) => `Cerrado el ${day}, ${at}.`,
    future: "Este día aún no llegó. Puede cerrar el de hoy o uno que ya pasó.",
    before: "Antes de cerrar, falta:",
    beforeActivities: (activities) =>
      `Decir si hubo movimiento en ${activities}, en la parte Actividades.`,
    beforeExpenses: "Revisar los gastos, en la parte Gastos del día.",
    beforeUnresolved: "Abrir y resolver cada punto de la parte Por resolver.",
    ready: "Todo lo que se sabe de este día está revisado.",
    confirm: (day) => `¿Cerrar el ${day}?`,
    expensesChecked: "Gastos: revisados",
    closeDay: (day) => `Cerrar el ${day}`,
    closing: "Cerrando…",
    keepOpen: "Volver sin cerrar",

    done: {
      expenses: ["Gastos revisados", "Un gasto nuevo de este día pide otra revisión."],
      movement: {
        title: (activity) => `${activity} con movimiento`,
        text: (activity) =>
          `Si alguien anotó un día sin movimiento en ${activity}, el registro volvió para corrección.`,
      },
      noActivity: {
        title: (activity) => `${activity} sin movimiento`,
        text: "Vale solo para esta actividad en este día. El registro que esperaba esto está revisado.",
      },
    },

    changed: {
      VERSION_CONFLICT: [
        "El día cambió",
        "Llegó algo nuevo u otra pestaña decidió antes. Su pedido no se guardó. Vuelva a leer antes de decidir de nuevo.",
      ],
      KEY_CONFLICT: [
        "El primer envío ya había llegado",
        "Vuelva a leer el día para ver cómo quedó.",
      ],
      INCOMPLETE_DATA: [
        "Aún falta revisar algo",
        "El día no se cerró. Vuelva a leer para ver lo que falta.",
      ],
      INVALID_STATE: [
        "El sistema no aceptó esta decisión",
        "Es posible que el día esté cerrado o tenga algo por resolver. No se guardó nada. Vuelva a leer para ver.",
      ],
    },
    denied: {
      movement: {
        title: (activity) => `No hay movimiento en ${activity} en este día`,
        text: "No se guardó nada. Si hubo trabajo, hay que anotarlo antes. Si no hubo, elija Sin movimiento.",
      },
      no_activity: {
        title: (activity) => `Hay movimiento en ${activity} en este día`,
        text: "No se guardó nada. Vea las anotaciones del día. Si el trabajo ocurrió, elija Con movimiento.",
      },
    },
    toRecords: "Ver anotaciones",
    reread: "Volver a leer el día",
    unsure: "Aún sin confirmación",
    notAllowed: "Sin permiso",
    unsaved: "No se guardó nada",
    closeUnsure:
      "El sistema no respondió y aún no se sabe si el día se cerró. Intente de nuevo: no se cierra dos veces.",
    whyNotAllowed: "Este acceso no tiene permiso para decidir el día. No se guardó nada.",
    notYet: "Este día aún no llegó a la finca.",
  },
);

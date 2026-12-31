import { texts } from "./language.js";

export const words = texts(
  {
    /** Antes da decisão, no pendente, e depois dela. */
    openDay: "A atividade se confere no dia.",
    openDayPending: "Aprovar aqui vale só para este registro. A atividade se confere no dia.",
    goToDay: "Conferir no dia",
    form: {
      caps: "Dia sem movimento",
      title: "O que ficou sem movimento?",
      offers: ["atividade que parou no dia"],
      pending: "Continue o dia sem movimento que ainda não foi salvo",
      saving: "Salvando o dia sem movimento…",
      another: "Anotar outro",
      here: "Dia sem movimento",
    },
    words: {
      lot: "lote",
      nothing: "este registro não vale",
      never: "não vale",
      approved: "Falta conferir a atividade no dia. Abra o dia para isso.",
      corrected: "A atividade volta a pedir conferência no dia.",
      returned:
        "Dia sem movimento só vale quando não houve nenhum trabalho na atividade. Confira a atividade e o dia. Na dúvida, fale com a gestão.",
      suspected: {
        title: "Já há um registro igual neste dia",
        ask: "Confira se é o mesmo antes de aprovar.",
        refused: "Nada foi gravado. Se é o mesmo, ligue ao original. Se não é, confirme.",
        distinct: "São registros diferentes",
      },
      original: {
        about: "Escolha o registro que já diz isto. Só ele vai valer.",
        waits: "O original ainda está pendente. Nenhum dos dois vale até ele ser conferido.",
        none: "Não há outro registro igual neste dia para ser o original.",
      },
    },
    activity: "Atividade",
    when: "Use quando não houve nenhum trabalho nela. Se houve algum, anote o trabalho. A gestão confere.",
    noActivity: "Escolha a atividade que ficou sem movimento.",
    idle: "Sem movimento",
    undo: "Este dia sem movimento deixa de valer",
    refused: (activity: string) =>
      `Pode haver movimento em ${activity} neste dia, ou o registro mudou. Nada foi gravado. Releia o registro e confira a atividade no dia.`,
  },
  {
    openDay: "The activity is reviewed in the day.",
    openDayPending: "Approving here only covers this record. The activity is reviewed in the day.",
    goToDay: "Review in the day",
    form: {
      caps: "No activity day",
      title: "What had no activity?",
      offers: ["activity that stopped for the day"],
      pending: "Continue the no activity day that has not been saved yet",
      saving: "Saving the no activity day…",
      another: "Add another",
      here: "No activity day",
    },
    words: {
      lot: "lot",
      nothing: "this record does not count",
      never: "does not count",
      approved: "The activity still needs to be reviewed in the day. Open the day to do it.",
      corrected: "The activity needs to be reviewed in the day again.",
      returned:
        "A no activity day only counts when no work at all was done in the activity. Check the activity and the date. If in doubt, talk to management.",
      suspected: {
        title: "There is already an identical record on this day",
        ask: "Check whether it is the same one before approving.",
        refused:
          "Nothing was saved. If it is the same one, link it to the original. If not, confirm.",
        distinct: "They are different records",
      },
      original: {
        about: "Choose the record that already says this. Only that one will count.",
        waits: "The original is still pending. Neither one counts until it is reviewed.",
        none: "There is no other identical record on this day to be the original.",
      },
    },
    activity: "Activity",
    when: "Use it when no work at all was done in it. If there was any, record the work. Management reviews it.",
    noActivity: "Choose the activity that had no work.",
    idle: "No activity",
    undo: "This no activity day stops counting",
    refused: (activity) =>
      `There may be activity in ${activity} on this day, or the record changed. Nothing was saved. Reload the record and review the activity in the day.`,
  },
  {
    openDay: "La actividad se revisa en el día.",
    openDayPending: "Aprobar aquí vale solo para este registro. La actividad se revisa en el día.",
    goToDay: "Revisar en el día",
    form: {
      caps: "Día sin movimiento",
      title: "¿Qué quedó sin movimiento?",
      offers: ["actividad que paró en el día"],
      pending: "Continúe el día sin movimiento que aún no se guardó",
      saving: "Guardando el día sin movimiento…",
      another: "Anotar otro",
      here: "Día sin movimiento",
    },
    words: {
      lot: "lote",
      nothing: "este registro no vale",
      never: "no vale",
      approved: "Falta revisar la actividad en el día. Abra el día para hacerlo.",
      corrected: "La actividad vuelve a pedir revisión en el día.",
      returned:
        "Un día sin movimiento solo vale cuando no hubo ningún trabajo en la actividad. Revise la actividad y la fecha. Si tiene dudas, hable con la administración.",
      suspected: {
        title: "Ya hay un registro igual en este día",
        ask: "Revise si es el mismo antes de aprobar.",
        refused: "No se guardó nada. Si es el mismo, vincúlelo al original. Si no, confirme.",
        distinct: "Son registros diferentes",
      },
      original: {
        about: "Elija el registro que ya dice esto. Solo ese va a valer.",
        waits: "El original aún está pendiente. Ninguno de los dos vale hasta que se revise.",
        none: "No hay otro registro igual en este día que pueda ser el original.",
      },
    },
    activity: "Actividad",
    when: "Úselo cuando no hubo ningún trabajo en ella. Si hubo alguno, anote el trabajo. La administración lo revisa.",
    noActivity: "Elija la actividad que quedó sin movimiento.",
    idle: "Sin movimiento",
    undo: "Este día sin movimiento deja de valer",
    refused: (activity) =>
      `Puede haber movimiento en ${activity} en este día, o el registro cambió. No se guardó nada. Vuelva a leer el registro y revise la actividad en el día.`,
  },
);

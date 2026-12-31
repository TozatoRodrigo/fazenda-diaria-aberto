import { texts } from "./language.js";

export const words = texts(
  {
    /** O mesmo número quer dizer quatro coisas. Cada uma tem o nome da escolha e o do campo. */
    bases: {
      average: { name: "Média por cabeça", field: "Kg vivos por cabeça" },
      sample_average: {
        name: "Média de uma amostra",
        field: "Kg vivos por cabeça, na média da amostra",
      },
      total_live: { name: "Peso vivo de todas juntas", field: "Kg vivos de todas juntas" },
      carcass: { name: "Carcaça pesada", field: "Kg de carcaça de todas juntas" },
    },
    noWeight: "Informe o peso em kg. Sem peso não há pesagem.",
    noBasis: "Escolha o que este peso quer dizer.",
    what: "O que você pesou?",
    kg: "Peso em kg",
    heads: "Cabeças pesadas",
    day: "Dia da pesagem",
    /** O peso, sem dizer de quantas cabeças. */
    weight: {
      average: (live: string) => `Pesagem · ${live} por cabeça`,
      sample_average: (live: string) => `Pesagem · ${live} por cabeça, na amostra`,
      total_live: (live: string) => `Pesagem · ${live}`,
      carcass: (kg: string) => `Pesagem · ${kg} de carcaça`,
    },
    /** De quantas cabeças é o peso. Sem a contagem, a falta fica à vista. */
    counted: {
      average: (heads: string, total: string) => `Média de ${heads} · base de ${total}`,
      sample_average: (heads: string) => `Média de uma amostra de ${heads}`,
      total_live: (heads: string) => `Peso vivo de ${heads}`,
      carcass: (heads: string) => `Carcaça pesada de ${heads}`,
    },
    uncounted: {
      average: "Média por cabeça · falta a contagem para saber o total",
      sample_average: "Média de uma amostra, sem contagem",
      total_live: "Peso vivo, sem contagem",
      carcass: "Carcaça pesada, sem contagem",
    },
    moreThanLot: "A pesagem tem mais cabeças do que o lote",
    moreThanLotText: (weighed: string, there: string) =>
      `Foram pesadas ${weighed}, e o lote tem ${there} agora. Confira a contagem antes de aprovar.`,
    form: {
      caps: "Pesagem",
      title: "Quanto pesou o gado?",
      offers: ["pesagem"],
      pending: "Continue a pesagem que ainda não foi salva",
      saving: "Salvando a pesagem…",
      another: "Anotar outra",
      here: "Anotar pesagem",
    },
    words: {
      lot: "lote",
      lots: "lotes",
      nothing: "a pesagem não vale no lote",
      never: "não vale no lote",
      approved: "O lote mostra a pesagem conferida mais recente. As cabeças não mudaram.",
      corrected: "O lote passa a mostrar o valor corrigido, se esta for a pesagem mais recente.",
      suspected: {
        title: "Já há uma pesagem igual neste dia",
        ask: "Confira se é a mesma pesagem antes de aprovar.",
        refused:
          "O lote não mudou. Se é a mesma pesagem, ligue ao original. Se foram duas, confirme.",
        distinct: "São pesagens diferentes",
      },
      original: {
        about: "Escolha o registro que já conta esta pesagem. Só ele vai valer no lote.",
        waits: "O original ainda está pendente. A pesagem só vale quando ele for conferido.",
        none: "Não há outra pesagem neste dia para ser a original.",
      },
    },
    weightName: "Peso",
    undo: "Esta pesagem deixa de valer no lote",
  },
  {
    bases: {
      average: { name: "Average per head", field: "Live weight per head, in kg" },
      sample_average: {
        name: "Average of a sample",
        field: "Live weight per head, in kg, as the sample average",
      },
      total_live: {
        name: "Live weight of all head together",
        field: "Live weight of all head together, in kg",
      },
      carcass: {
        name: "Carcass weight",
        field: "Carcass weight of all head together, in kg",
      },
    },
    noWeight: "Enter the weight in kg. Without a weight there is no weighing.",
    noBasis: "Choose what this weight means.",
    what: "What did you weigh?",
    kg: "Weight in kg",
    heads: "Head weighed",
    day: "Weighing date",
    weight: {
      average: (live) => `Weighing · ${live} per head`,
      sample_average: (live) => `Weighing · ${live} per head, in the sample`,
      total_live: (live) => `Weighing · ${live}`,
      carcass: (kg) => `Weighing · ${kg} carcass weight`,
    },
    counted: {
      average: (heads, total) => `Average of ${heads} · based on ${total}`,
      sample_average: (heads) => `Average of a sample of ${heads}`,
      total_live: (heads) => `Live weight of ${heads}`,
      carcass: (heads) => `Carcass weight of ${heads}`,
    },
    uncounted: {
      average: "Average per head · the count is missing to know the total",
      sample_average: "Average of a sample, no count",
      total_live: "Live weight, no count",
      carcass: "Carcass weight, no count",
    },
    moreThanLot: "The weighing has more head than the lot",
    moreThanLotText: (weighed, there) =>
      `This weighing has ${weighed}, and the lot has ${there} now. Check the count before approving.`,
    form: {
      caps: "Weighing",
      title: "How much did the cattle weigh?",
      offers: ["weighing"],
      pending: "Continue the weighing that has not been saved yet",
      saving: "Saving the weighing…",
      another: "Add another",
      here: "Add weighing record",
    },
    words: {
      lot: "lot",
      lots: "lots",
      nothing: "the weighing does not count for the lot",
      never: "does not count for the lot",
      approved: "The lot shows the most recent reviewed weighing. The head count did not change.",
      corrected: "The lot now shows the corrected value, if this is the most recent weighing.",
      suspected: {
        title: "There is already an identical weighing on this day",
        ask: "Check whether it is the same weighing before approving.",
        refused:
          "The lot did not change. If it is the same weighing, link it to the original. If there were two, confirm.",
        distinct: "They are different weighings",
      },
      original: {
        about:
          "Choose the record that already counts this weighing. Only that one will count for the lot.",
        waits: "The original is still pending. The weighing only counts when it is reviewed.",
        none: "There is no other weighing on this day to be the original.",
      },
    },
    weightName: "Weight",
    undo: "This weighing stops counting for the lot",
  },
  {
    bases: {
      average: { name: "Promedio por cabeza", field: "Kg vivos por cabeza" },
      sample_average: {
        name: "Promedio de una muestra",
        field: "Kg vivos por cabeza, en el promedio de la muestra",
      },
      total_live: { name: "Peso vivo de todas juntas", field: "Kg vivos de todas juntas" },
      carcass: { name: "Peso en canal", field: "Kg de canal de todas juntas" },
    },
    noWeight: "Ingrese el peso en kg. Sin peso no hay pesaje.",
    noBasis: "Elija qué quiere decir este peso.",
    what: "¿Qué pesó?",
    kg: "Peso en kg",
    heads: "Cabezas pesadas",
    day: "Fecha del pesaje",
    weight: {
      average: (live) => `Pesaje · ${live} por cabeza`,
      sample_average: (live) => `Pesaje · ${live} por cabeza, en la muestra`,
      total_live: (live) => `Pesaje · ${live}`,
      carcass: (kg) => `Pesaje · ${kg} de canal`,
    },
    counted: {
      average: (heads, total) => `Promedio de ${heads} · base de ${total}`,
      sample_average: (heads) => `Promedio de una muestra de ${heads}`,
      total_live: (heads) => `Peso vivo de ${heads}`,
      carcass: (heads) => `Peso en canal de ${heads}`,
    },
    uncounted: {
      average: "Promedio por cabeza · falta el conteo para saber el total",
      sample_average: "Promedio de una muestra, sin conteo",
      total_live: "Peso vivo, sin conteo",
      carcass: "Peso en canal, sin conteo",
    },
    moreThanLot: "El pesaje tiene más cabezas que el lote",
    moreThanLotText: (weighed, there) =>
      `Se pesaron ${weighed}, y el lote tiene ${there} ahora. Revise el conteo antes de aprobar.`,
    form: {
      caps: "Pesaje",
      title: "¿Cuánto pesó el ganado?",
      offers: ["pesaje"],
      pending: "Continúe el pesaje que aún no se guardó",
      saving: "Guardando el pesaje…",
      another: "Anotar otro",
      here: "Anotar pesaje",
    },
    words: {
      lot: "lote",
      lots: "lotes",
      nothing: "el pesaje no vale en el lote",
      never: "no vale en el lote",
      approved: "El lote muestra el pesaje revisado más reciente. Las cabezas no cambiaron.",
      corrected: "El lote pasa a mostrar el valor corregido, si este es el pesaje más reciente.",
      suspected: {
        title: "Ya hay un pesaje igual en este día",
        ask: "Revise si es el mismo pesaje antes de aprobar.",
        refused:
          "El lote no cambió. Si es el mismo pesaje, vincúlelo al original. Si fueron dos, confirme.",
        distinct: "Son pesajes diferentes",
      },
      original: {
        about: "Elija el registro que ya cuenta este pesaje. Solo ese va a valer en el lote.",
        waits: "El original aún está pendiente. El pesaje solo vale cuando se revise.",
        none: "No hay otro pesaje en este día que pueda ser el original.",
      },
    },
    weightName: "Peso",
    undo: "Este pesaje deja de valer en el lote",
  },
);

import { texts } from "./language.js";

export const words = texts(
  {
    noAmount: "Sem valor",
    noActivity: "Sem atividade",
    form: {
      caps: "Gasto",
      title: "Qual foi o gasto?",
      offers: ["compra", "serviço", "conta"],
      pending: "Continue o gasto que ainda não foi salvo",
      saving: "Salvando o gasto…",
      another: "Anotar outro",
      here: "Anotar gasto",
    },
    words: {
      lot: "lote",
      lots: "lotes",
      nothing: "nada conta como gasto",
      never: "não conta como gasto",
      approved: "O gasto já aparece em Gastos, com as parcelas dele.",
      corrected: "Gastos passa a mostrar só os dados corrigidos.",
      suspected: {
        title: "Já há um gasto igual neste dia",
        ask: "Confira se é o mesmo gasto antes de aprovar.",
        refused:
          "Nada foi gravado. Se é o mesmo gasto, ligue ao original. Se foram dois gastos, confirme.",
        distinct: "São gastos diferentes",
      },
      original: {
        about: "Escolha o registro que já conta este gasto. Só ele vai contar.",
        waits: "O original ainda está pendente. O gasto só conta quando ele for conferido.",
        none: "Não há outro gasto neste dia para ser o original.",
      },
    },
    wrongLot: "Este lote não é desta atividade. Escolha outro ou use Sem lote.",
    title: (amount: string) => `Gasto · ${amount}`,
    what: "O que foi",
    amount: "Valor",
    amountUnknown: "não informado",
    activity: "Atividade",
    activityUnknown: "não informada",
    noLot: "sem lote",
    names: { amount: "o valor", activity: "a atividade" },
    undo: { title: "O gasto e as parcelas dele saem das contas", name: "Ligar e tirar das contas" },
    whyDuplicate:
      "Nada foi gravado. Compra que já foi usada não pode ser ligada ao original. Gasto que já tem pagamento também não. Se não é o caso, um dos dois registros mudou. Releia e escolha de novo.",
    whyCorrect:
      "Nada foi gravado. Se esta compra já foi usada, ela continua como compra guardada, o valor não pode ficar menor do que o usado e o dia não pode passar do primeiro uso. Se uma parcela já tem pagamento, ela continua no gasto, com valor igual ou maior do que o pago, e a resposta de “Como este gasto conta?” não muda. Se não é o caso, releia antes de decidir.",
  },
  {
    noAmount: "No amount",
    noActivity: "No activity set",
    form: {
      caps: "Expense",
      title: "What was the expense?",
      offers: ["purchase", "service", "bill"],
      pending: "Continue the expense that has not been saved yet",
      saving: "Saving the expense…",
      another: "Add another",
      here: "Add expense record",
    },
    words: {
      lot: "lot",
      lots: "lots",
      nothing: "nothing counts as an expense",
      never: "does not count as an expense",
      approved: "The expense already shows in Expenses, with its installments.",
      corrected: "Expenses now shows only the corrected information.",
      suspected: {
        title: "There is already an identical expense on this day",
        ask: "Check whether it is the same expense before approving.",
        refused:
          "Nothing was saved. If it is the same expense, link it to the original. If there were two expenses, confirm.",
        distinct: "They are different expenses",
      },
      original: {
        about: "Choose the record that already counts this expense. Only that one will count.",
        waits: "The original is still pending. The expense only counts when it is reviewed.",
        none: "There is no other expense on this day to be the original.",
      },
    },
    wrongLot: "This lot is not part of this activity. Choose another one or use No lot.",
    title: (amount) => `Expense · ${amount}`,
    what: "What it was",
    amount: "Amount",
    amountUnknown: "not provided",
    activity: "Activity",
    activityUnknown: "not provided",
    noLot: "no lot",
    names: { amount: "the amount", activity: "the activity" },
    undo: {
      title: "The expense and its installments leave the accounts",
      name: "Link and remove from the accounts",
    },
    whyDuplicate:
      "Nothing was saved. A purchase that was already used cannot be linked to the original. Neither can an expense that already has a payment. If that is not the case, one of the two records changed. Reload and choose again.",
    whyCorrect:
      "Nothing was saved. If this purchase was already used, it stays as a stored purchase, the amount cannot be less than what was used, and the date cannot be after the first use. If an installment already has a payment, it stays in the expense, with an amount equal to or greater than what was paid, and the answer to “How does this expense count?” does not change. If that is not the case, reload before deciding.",
  },
  {
    noAmount: "Sin valor",
    noActivity: "Sin actividad",
    form: {
      caps: "Gasto",
      title: "¿Cuál fue el gasto?",
      offers: ["compra", "servicio", "factura"],
      pending: "Continúe el gasto que aún no se guardó",
      saving: "Guardando el gasto…",
      another: "Anotar otro",
      here: "Anotar gasto",
    },
    words: {
      lot: "lote",
      lots: "lotes",
      nothing: "nada cuenta como gasto",
      never: "no cuenta como gasto",
      approved: "El gasto ya aparece en Gastos, con sus cuotas.",
      corrected: "Gastos pasa a mostrar solo los datos corregidos.",
      suspected: {
        title: "Ya hay un gasto igual en este día",
        ask: "Revise si es el mismo gasto antes de aprobar.",
        refused:
          "No se guardó nada. Si es el mismo gasto, vincúlelo al original. Si fueron dos gastos, confirme.",
        distinct: "Son gastos diferentes",
      },
      original: {
        about: "Elija el registro que ya cuenta este gasto. Solo ese va a contar.",
        waits: "El original aún está pendiente. El gasto solo cuenta cuando se revise.",
        none: "No hay otro gasto en este día que pueda ser el original.",
      },
    },
    wrongLot: "Este lote no es de esta actividad. Elija otro o use Sin lote.",
    title: (amount) => `Gasto · ${amount}`,
    what: "Qué fue",
    amount: "Valor",
    amountUnknown: "no informado",
    activity: "Actividad",
    activityUnknown: "no informada",
    noLot: "sin lote",
    names: { amount: "el valor", activity: "la actividad" },
    undo: {
      title: "El gasto y sus cuotas salen de las cuentas",
      name: "Vincular y quitar de las cuentas",
    },
    whyDuplicate:
      "No se guardó nada. Una compra que ya se usó no se puede vincular al original. Un gasto que ya tiene pago tampoco. Si no es el caso, uno de los dos registros cambió. Vuelva a leer y elija de nuevo.",
    whyCorrect:
      "No se guardó nada. Si esta compra ya se usó, sigue como compra guardada, el valor no puede ser menor que lo usado y la fecha no puede ser posterior al primer uso. Si una cuota ya tiene pago, sigue en el gasto, con un valor igual o mayor que lo pagado, y la respuesta de “¿Cómo cuenta este gasto?” no cambia. Si no es el caso, vuelva a leer antes de decidir.",
  },
);

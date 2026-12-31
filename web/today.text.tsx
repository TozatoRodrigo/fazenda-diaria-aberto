import { texts } from "./language.js";

export const words = texts(
  {
    title: "Resumo do dia",
    unread: "Não foi possível consultar os valores",
    listsNext: "As listas aparecem aqui em seguida.",
    /** `at` é só a hora, porque a linha também se mede com a hora mais comprida. */
    values: (at: string) => `Valores das ${at}`,
    valuesOf: (day: string, at: string) => `Valores de ${day}, às ${at}`,
    oldList: (at: string) => `Pendências anteriores\u00a0· ${at}`,
    asking: "Consultando os valores…",
    checkClock: "Confira o dia e a hora deste aparelho e tente de novo.",
    again: "Tentar de novo",
    pending: {
      left: (total: string, one: boolean) => (
        <>
          <strong>{one ? `${total} pendência` : `${total} pendências`}</strong>
          do dia para resolver
        </>
      ),
      none: "Nada por resolver neste dia.",
      opening: "Abrindo o que falta resolver…",
      unopened: "Não foi possível abrir as pendências",
    },
    accounts: {
      title: "Contas do dia",
      paidToday: "Pago hoje",
      paidOn: (day: string) => `Pago em ${day}`,
      seePayments: "Ver pagamentos",
      dueToday: "Vence hoje",
      dueOn: (day: string) => `Vence em ${day}`,
      seeAccounts: "Ver contas",
    },
    costs: {
      title: "Custos registrados",
      table: () => (
        <>
          Tabela<span className="unseen"> de custos registrados</span>
        </>
      ),
      onDay: (day: string) => `Em ${day}.`,
      between: (first: string, last: string) => `De ${first} a ${last}.`,
      none: "Nenhum custo neste período. Os gastos conferidos aparecem aqui, por atividade.",
      addExpense: "Anotar gasto",
      total: (total: string) => `Total de ${total}`,
      byActivity: "Custos por atividade",
      activity: "Atividade",
      cost: "Custo",
      share: "Parte",
      since: "Contar custos desde",
      change: "Mudar período",
    },
    milk: {
      title: "Leite entregue",
      table: () => (
        <>
          Tabela<span className="unseen"> de leite entregue</span>
        </>
      ),
      about: (days: string, last: string) => `${days} dias até ${last}, nas coletas conferidas.`,
      none: "Nenhum desses dias tem informação. A linha começa na primeira coleta conferida.",
      byDay: "Leite entregue por dia",
      day: "Dia",
      milk: "Leite",
      unknown: "Sem informação",
      gaps: (total: string, one: boolean) =>
        one
          ? `${total} dia sem informação. A linha para nele.`
          : `${total} dias sem informação. A linha para neles.`,
      see: "Ver coletas",
      up: (litres: string) => `Alta de ${litres}`,
      down: (litres: string) => `Queda de ${litres}`,
      same: "Igual",
      trend: (change: string, first: string, start: string, last: string, end: string) => (
        <>
          <strong>{change}</strong> do primeiro ao último dia: {first} em {start} e {last} em {end}.
        </>
      ),
      most: (litres: string, day: string) => `Maior: ${litres}, em ${day}`,
    },
    deadline: {
      title: "Fechamento no prazo",
      notYet: "A conta começa às 10h do dia seguinte ao primeiro envio.",
      closed: (done: string, total: string, one: boolean) => (
        <>
          <strong>
            {one ? `${done} de ${total} dia fechado` : `${done} de ${total} dias fechados`}
          </strong>{" "}
          até as 10h do dia seguinte.
        </>
      ),
      soFar: "São os dias observados até agora.",
      see: "Ver os dias",
    },
    sale: {
      title: "Venda de café",
      asking: "Consultando os lotes…",
      asOf: (at: string) => `Consulta das ${at}`,
      unread: "Não foi possível consultar os lotes",
      noBalance: (lot: string) => `Falta o saldo de ${lot} para simular a venda.`,
      noCoffee: "Com o saldo do café beneficiado, dá para simular a venda.",
      enterBalance: "Informar saldo",
      free: (quantity: string) => `${quantity} livres`,
      simulate: "Ver simulação",
      seeLot: "Ver lote",
    },
  },
  {
    title: "Summary of the day",
    unread: "Could not check the values",
    listsNext: "The lists appear here next.",
    values: (at) => `Values as of ${at}`,
    valuesOf: (day, at) => `Values for ${day}, as of ${at}`,
    oldList: (at) => `Earlier pending items\u00a0· ${at}`,
    asking: "Checking the values…",
    checkClock: "Check the date and time of this device and try again.",
    again: "Try again",
    pending: {
      left: (total, one) => (
        <>
          <strong>{one ? `${total} pending item` : `${total} pending items`}</strong>
          to resolve for the day
        </>
      ),
      none: "Nothing to resolve on this day.",
      opening: "Opening what is left to resolve…",
      unopened: "Could not open the pending items",
    },
    accounts: {
      title: "Payments of the day",
      paidToday: "Paid today",
      paidOn: (day) => `Paid on ${day}`,
      seePayments: "See payments",
      dueToday: "Due today",
      dueOn: (day) => `Due on ${day}`,
      seeAccounts: "See what is due",
    },
    costs: {
      title: "Recorded costs",
      table: () => (
        <>
          Table<span className="unseen"> of recorded costs</span>
        </>
      ),
      onDay: (day) => `On ${day}.`,
      between: (first, last) => `From ${first} to ${last}.`,
      none: "No costs in this period. Reviewed expenses appear here, by activity.",
      addExpense: "Record expense",
      total: (total) => `Total of ${total}`,
      byActivity: "Costs by activity",
      activity: "Activity",
      cost: "Cost",
      share: "Share",
      since: "Count costs since",
      change: "Change period",
    },
    milk: {
      title: "Milk delivered",
      table: () => (
        <>
          Table<span className="unseen"> of milk delivered</span>
        </>
      ),
      about: (days, last) => `${days} days up to ${last}, from the reviewed milk pickups.`,
      none: "None of these days has information. The line starts at the first reviewed milk pickup.",
      byDay: "Milk delivered by day",
      day: "Day",
      milk: "Milk",
      unknown: "No information",
      gaps: (total, one) =>
        one
          ? `${total} day with no information. The line stops there.`
          : `${total} days with no information. The line stops at them.`,
      see: "See milk pickups",
      up: (litres) => `Up ${litres}`,
      down: (litres) => `Down ${litres}`,
      same: "No change",
      trend: (change, first, start, last, end) => (
        <>
          <strong>{change}</strong> from the first to the last day: {first} on {start} and {last} on{" "}
          {end}.
        </>
      ),
      most: (litres, day) => `Highest: ${litres}, on ${day}`,
    },
    deadline: {
      title: "Closed on time",
      notYet: "Counting starts at 10:00\u00a0AM on the day after the first submission.",
      closed: (done, total, one) => (
        <>
          <strong>
            {one ? `${done} of ${total} day closed` : `${done} of ${total} days closed`}
          </strong>{" "}
          by 10:00&nbsp;AM on the following day.
        </>
      ),
      soFar: "These are the days observed so far.",
      see: "See the days",
    },
    sale: {
      title: "Coffee sale",
      asking: "Checking the lots…",
      asOf: (at) => `Checked at ${at}`,
      unread: "Could not check the lots",
      noBalance: (lot) => `The balance of ${lot} is missing to simulate the sale.`,
      noCoffee: "With the green coffee balance, you can simulate the sale.",
      enterBalance: "Enter balance",
      free: (quantity) => `${quantity} available`,
      simulate: "See simulation",
      seeLot: "See lot",
    },
  },
  {
    title: "Resumen del día",
    unread: "No se pudieron consultar los valores",
    listsNext: "Las listas aparecen aquí enseguida.",
    values: (at) => `Valores de ${at.startsWith("01:") ? "la" : "las"} ${at}`,
    valuesOf: (day, at) => `Valores del ${day}, a ${at.startsWith("01:") ? "la" : "las"} ${at}`,
    oldList: (at) => `Pendientes anteriores\u00a0· ${at}`,
    asking: "Consultando los valores…",
    checkClock: "Revise el día y la hora de este dispositivo e intente de nuevo.",
    again: "Intentar de nuevo",
    pending: {
      left: (total, one) => (
        <>
          <strong>{one ? `${total} pendiente` : `${total} pendientes`}</strong>
          del día por resolver
        </>
      ),
      none: "Nada por resolver en este día.",
      opening: "Abriendo lo que falta resolver…",
      unopened: "No se pudieron abrir los pendientes",
    },
    accounts: {
      title: "Cuentas del día",
      paidToday: "Pagado hoy",
      paidOn: (day) => `Pagado el ${day}`,
      seePayments: "Ver pagos",
      dueToday: "Vence hoy",
      dueOn: (day) => `Vence el ${day}`,
      seeAccounts: "Ver cuentas",
    },
    costs: {
      title: "Costos registrados",
      table: () => (
        <>
          Tabla<span className="unseen"> de costos registrados</span>
        </>
      ),
      onDay: (day) => `El ${day}.`,
      between: (first, last) => `Del ${first} al ${last}.`,
      none: "Ningún costo en este período. Los gastos revisados aparecen aquí, por actividad.",
      addExpense: "Anotar gasto",
      total: (total) => `Total de ${total}`,
      byActivity: "Costos por actividad",
      activity: "Actividad",
      cost: "Costo",
      share: "Parte",
      since: "Contar costos desde",
      change: "Cambiar período",
    },
    milk: {
      title: "Leche entregada",
      table: () => (
        <>
          Tabla<span className="unseen"> de leche entregada</span>
        </>
      ),
      about: (days, last) => `${days} días hasta el ${last}, en las recolecciones revisadas.`,
      none: "Ninguno de estos días tiene información. La línea empieza en la primera recolección revisada.",
      byDay: "Leche entregada por día",
      day: "Día",
      milk: "Leche",
      unknown: "Sin información",
      gaps: (total, one) =>
        one
          ? `${total} día sin información. La línea se detiene en él.`
          : `${total} días sin información. La línea se detiene en ellos.`,
      see: "Ver recolecciones",
      up: (litres) => `Aumento de ${litres}`,
      down: (litres) => `Baja de ${litres}`,
      same: "Igual",
      trend: (change, first, start, last, end) => (
        <>
          <strong>{change}</strong> del primer al último día: {first} el {start} y {last} el {end}.
        </>
      ),
      most: (litres, day) => `Mayor: ${litres}, el ${day}`,
    },
    deadline: {
      title: "Cierre a tiempo",
      notYet: "El conteo empieza a las 10:00 del día siguiente al primer envío.",
      closed: (done, total, one) => (
        <>
          <strong>
            {one ? `${done} de ${total} día cerrado` : `${done} de ${total} días cerrados`}
          </strong>{" "}
          hasta las 10:00 del día siguiente.
        </>
      ),
      soFar: "Son los días observados hasta ahora.",
      see: "Ver los días",
    },
    sale: {
      title: "Venta de café",
      asking: "Consultando los lotes…",
      asOf: (at) => `Consulta de ${at.startsWith("01:") ? "la" : "las"} ${at}`,
      unread: "No se pudieron consultar los lotes",
      noBalance: (lot) => `Falta el saldo de ${lot} para simular la venta.`,
      noCoffee: "Con el saldo del café verde, se puede simular la venta.",
      enterBalance: "Ingresar saldo",
      free: (quantity) => `${quantity} libres`,
      simulate: "Ver simulación",
      seeLot: "Ver lote",
    },
  },
);

import type { WorkDay } from "./days-api.js";
import { texts } from "./language.js";
import type { Activity } from "./lots-api.js";

export const words = texts(
  {
    outcomes: {
      unknown: "Sem informação",
      movement: "Com movimento",
      no_activity: "Sem movimento",
    } satisfies Record<WorkDay[Activity], string>,
    /** Entram em uma lista, depois das atividades: “Café, Leite e os gastos”. */
    expenses: "os gastos",
    unresolved: "o que está por resolver",
  },
  {
    outcomes: {
      unknown: "No information",
      movement: "With activity",
      no_activity: "No activity",
    },
    expenses: "the expenses",
    unresolved: "the items to resolve",
  },
  {
    outcomes: {
      unknown: "Sin información",
      movement: "Con movimiento",
      no_activity: "Sin movimiento",
    },
    expenses: "los gastos",
    unresolved: "lo que está por resolver",
  },
);

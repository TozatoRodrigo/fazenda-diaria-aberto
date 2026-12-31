import type { Kind, Product } from "./finance-api.js";
import { texts } from "./language.js";

export const words = texts(
  {
    kinds: {
      all: "Tudo",
      cost: "Custos",
      expense: "Gastos do dia",
      purchase: "Compras guardadas",
      due: "Contas que vencem",
      cash: "Pagamentos",
    } satisfies Record<Kind | "all", string>,
    settled: {
      coffee: "Acerto de café",
      beef: "Acerto de gado",
      milk: "Acerto de leite",
    } satisfies Record<Product, string>,
    noSuchDay: "Este dia não existe no calendário. Confira.",
    pickFirst: "Escolha o primeiro dia.",
    pickLast: "Escolha o último dia.",
    lastBefore: (first: string) => `O último dia não pode ser antes de ${first}.`,
  },
  {
    kinds: {
      all: "Everything",
      cost: "Costs",
      expense: "Daily expenses",
      purchase: "Stored purchases",
      due: "Amounts due",
      cash: "Payments",
    },
    settled: {
      coffee: "Coffee settlement",
      beef: "Cattle settlement",
      milk: "Milk settlement",
    },
    noSuchDay: "This date does not exist in the calendar. Check it.",
    pickFirst: "Choose the first day.",
    pickLast: "Choose the last day.",
    lastBefore: (first) => `The last day cannot be before ${first}.`,
  },
  {
    kinds: {
      all: "Todo",
      cost: "Costos",
      expense: "Gastos del día",
      purchase: "Compras guardadas",
      due: "Cuentas que vencen",
      cash: "Pagos",
    },
    settled: {
      coffee: "Liquidación de café",
      beef: "Liquidación de ganado",
      milk: "Liquidación de leche",
    },
    noSuchDay: "Esta fecha no existe en el calendario. Revísela.",
    pickFirst: "Elija el primer día.",
    pickLast: "Elija el último día.",
    lastBefore: (first) => `El último día no puede ser antes del ${first}.`,
  },
);

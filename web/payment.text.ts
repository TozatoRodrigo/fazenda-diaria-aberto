import { texts } from "./language.js";

export const words = texts(
  {
    noSuchDay: "Este dia não existe no calendário. Confira.",
    dueToday: "Vence hoje",
    due: (day: string) => `Vence em ${day}`,
    wasDue: (day: string) => `Venceu em ${day}`,
    installment: "Parcela",
    installmentOf: (amount: string) => `Parcela de ${amount}`,
  },
  {
    noSuchDay: "This date does not exist in the calendar. Check it.",
    dueToday: "Due today",
    due: (day) => `Due on ${day}`,
    wasDue: (day) => `Was due on ${day}`,
    installment: "Installment",
    installmentOf: (amount) => `Installment of ${amount}`,
  },
  {
    noSuchDay: "Esta fecha no existe en el calendario. Revísela.",
    dueToday: "Vence hoy",
    due: (day) => `Vence el ${day}`,
    wasDue: (day) => `Venció el ${day}`,
    installment: "Cuota",
    installmentOf: (amount) => `Cuota de ${amount}`,
  },
);

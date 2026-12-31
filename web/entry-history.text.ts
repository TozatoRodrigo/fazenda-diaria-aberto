import { texts } from "./language.js";

export const words = texts(
  {
    title: "Histórico",
    loading: "Buscando o histórico…",
    failed: "Não foi possível abrir o histórico",
    sameDelivery: "É a mesma saída da entrega. O lote não baixou de novo.",
    confirmed: (distinct: string) => `Confirmou: ${distinct}.`,
    original: "Ver registro original",
  },
  {
    title: "History",
    loading: "Loading the history…",
    failed: "Could not open the history",
    sameDelivery: "This is the same exit as the delivery. The lot was not reduced again.",
    confirmed: (distinct) => `Confirmed: ${distinct}.`,
    original: "See original record",
  },
  {
    title: "Historial",
    loading: "Buscando el historial…",
    failed: "No se pudo abrir el historial",
    sameDelivery: "Es la misma salida de la entrega. El lote no se descontó de nuevo.",
    confirmed: (distinct) => `Confirmó: ${distinct}.`,
    original: "Ver registro original",
  },
);

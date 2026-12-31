import { texts } from "./language.js";

export const words = texts(
  {
    works: (total: string, one: boolean) => `${total} ${one ? "lançamento" : "lançamentos"}`,
    records: (total: string, one: boolean) => `${total} ${one ? "registro" : "registros"}`,
    unknown: (day: string) => `Lançamento de ${day}`,
  },
  {
    works: (total, one) => `${total} ${one ? "entry" : "entries"}`,
    records: (total, one) => `${total} ${one ? "record" : "records"}`,
    unknown: (day) => `Entry for ${day}`,
  },
  {
    works: (total, one) => `${total} ${one ? "anotación" : "anotaciones"}`,
    records: (total, one) => `${total} ${one ? "registro" : "registros"}`,
    unknown: (day) => `Anotación del ${day}`,
  },
);

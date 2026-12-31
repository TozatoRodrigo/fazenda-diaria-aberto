import { texts } from "./language.js";
import type { Kept } from "./sendable.js";

export const words = texts(
  {
    stillHere: {
      note: "Nada foi enviado. A anotação continua guardada neste aparelho.",
      more: "Nada foi enviado. O que falta continua guardado neste aparelho.",
      unsure: "O que falta continua guardado neste aparelho.",
    } satisfies Record<Kept, string>,
  },
  {
    stillHere: {
      note: "Nothing was sent. The note is still saved on this device.",
      more: "Nothing was sent. What is missing is still saved on this device.",
      unsure: "What is missing is still saved on this device.",
    },
  },
  {
    stillHere: {
      note: "No se envió nada. La nota sigue guardada en este dispositivo.",
      more: "No se envió nada. Lo que falta sigue guardado en este dispositivo.",
      unsure: "Lo que falta sigue guardado en este dispositivo.",
    },
  },
);

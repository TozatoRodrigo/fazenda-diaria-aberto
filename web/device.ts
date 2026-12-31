import { words } from "./device.text.js";

export type Device = "computer" | "phone" | "tablet";

/** Como a pessoa chama este aparelho. Só muda a palavra na tela. */
const kind = (): Device =>
  !matchMedia("(pointer: coarse)").matches
    ? "computer"
    : Math.min(screen.width, screen.height) < 600
      ? "phone"
      : "tablet";

/** “Salvar no celular”. */
export const saveHere = () => words().save[kind()];
/** Do lançamento: “Salvo no celular”. */
export const workSavedHere = () => words().savedWork[kind()];
/** Da anotação: “Salva no celular”. */
export const noteSavedHere = () => words().savedNote[kind()];

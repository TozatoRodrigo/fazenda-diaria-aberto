import { type Language, texts } from "./language.js";

/** Cada idioma no próprio nome. Quem não lê o da tela acha o seu. */
export const names = {
  "pt-BR": "Português",
  en: "English",
  es: "Español",
} satisfies Record<Language, string>;

export const words = texts(
  {
    title: "Idioma",
    everywhere: "Vale em todos os aparelhos em que você entra.",
    late: "O idioma já mudou aqui, mas sua conta ainda não guardou a escolha. Ela vai quando o sinal voltar.",
  },
  {
    title: "Language",
    everywhere: "It applies on every device you sign in to.",
    late: "The language has changed here, but your account has not saved your choice yet. It will be sent when the signal is back.",
  },
  {
    title: "Idioma",
    everywhere: "Vale en todos los dispositivos en los que usted entra.",
    late: "El idioma ya cambió aquí, pero su cuenta aún no guardó la elección. Se enviará cuando vuelva la señal.",
  },
);

import { texts } from "./language.js";
import type { Trouble } from "./unlock.js";

export const words = texts(
  {
    title: "Abrir sem sinal",
    idle: "A tela ficou parada e foi fechada para proteger as anotações.",
    about: "Você pode anotar e reler o que guardou neste aparelho. O Diário volta com o sinal.",
    alias: "Seu nome no aplicativo",
    aliasHint: "O nome curto que aparece na sua conta.",
    troubles: {
      BLANK: "Escreva a frase do aparelho.",
      WRONG: "Não foi possível abrir. Confira a frase.",
      WAIT: "Muitas tentativas. Espere 1 minuto e tente de novo. Nada foi apagado.",
      NO_SPACE: "Falta espaço neste aparelho. Libere espaço e tente de novo. Nada foi apagado.",
      FAILED: "Não foi possível abrir agora. Tente de novo. Nada foi apagado.",
    } satisfies Record<Trouble, string>,
    wrongPair: "Não foi possível abrir. Confira o nome e a frase.",
    open: "Abrir",
    opening: "Abrindo…",
  },
  {
    title: "Open with no signal",
    idle: "The screen was idle and was closed to protect the notes.",
    about:
      "You can add records and read again what you saved on this device. The Journal comes back with the signal.",
    alias: "Your name in the app",
    aliasHint: "The short name shown in your account.",
    troubles: {
      BLANK: "Enter the device passphrase.",
      WRONG: "Could not open. Check the passphrase.",
      WAIT: "Too many attempts. Wait 1 minute and try again. Nothing was deleted.",
      NO_SPACE:
        "There is not enough space on this device. Free up some space and try again. Nothing was deleted.",
      FAILED: "Could not open right now. Try again. Nothing was deleted.",
    },
    wrongPair: "Could not open. Check the name and the passphrase.",
    open: "Open",
    opening: "Opening…",
  },
  {
    title: "Abrir sin señal",
    idle: "La pantalla quedó inactiva y se cerró para proteger las notas.",
    about:
      "Usted puede anotar y releer lo que guardó en este dispositivo. El Diario vuelve con la señal.",
    alias: "Su nombre en la aplicación",
    aliasHint: "El nombre corto que aparece en su cuenta.",
    troubles: {
      BLANK: "Escriba la frase del dispositivo.",
      WRONG: "No se pudo abrir. Revise la frase.",
      WAIT: "Demasiados intentos. Espere 1 minuto e intente de nuevo. No se borró nada.",
      NO_SPACE:
        "Falta espacio en este dispositivo. Libere espacio e intente de nuevo. No se borró nada.",
      FAILED: "No se pudo abrir ahora. Intente de nuevo. No se borró nada.",
    },
    wrongPair: "No se pudo abrir. Revise el nombre y la frase.",
    open: "Abrir",
    opening: "Abriendo…",
  },
);

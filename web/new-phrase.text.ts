import { texts } from "./language.js";
import type { Trouble } from "./new-phrase.js";

export const words = texts(
  {
    title: "Crie a frase deste aparelho",
    about:
      "Sem sinal, ela abre as anotações que você guardou aqui. Vale só neste aparelho e não substitui sua senha.",
    suggestion: "Sugestão: quatro palavras sorteadas",
    use: "Usar esta",
    draw: "Sortear outra",
    hint: "No mínimo 10 caracteres. Não use sua senha, seu nome ou uma sequência.",
    keep: "Guarde a frase em lugar seguro. Se esquecer, crie outra quando tiver sinal, entrando de novo com sua senha.",
    troubles: {
      SHORT: "Use pelo menos 10 caracteres.",
      EASY: "Essa frase é fácil de adivinhar. Use a sugestão ou escolha outra.",
      SAME: "A frase precisa ser diferente da sua senha.",
      NO_SPACE: "Falta espaço neste aparelho. Libere espaço e tente de novo.",
      FAILED: "Este aparelho ainda não está pronto. Confira a conexão e tente de novo.",
    } satisfies Record<Trouble, string>,
    save: "Guardar e continuar",
    saving: "Guardando…",
    savingPhrase: "Guardando a frase…",
    later: "Agora não",
  },
  {
    title: "Create the passphrase for this device",
    about:
      "With no signal, it opens the notes you saved here. It works only on this device and does not replace your password.",
    suggestion: "Suggestion: four random words",
    use: "Use this one",
    draw: "Draw another",
    hint: "At least 10 characters. Do not use your password, your name or a sequence.",
    keep: "Keep the passphrase in a safe place. If you forget it, create another one when you have a signal by signing in again with your password.",
    troubles: {
      SHORT: "Use at least 10 characters.",
      EASY: "This passphrase is easy to guess. Use the suggestion or choose another one.",
      SAME: "The passphrase must be different from your password.",
      NO_SPACE: "There is not enough space on this device. Free up some space and try again.",
      FAILED: "This device is not ready yet. Check the connection and try again.",
    },
    save: "Save and continue",
    saving: "Saving…",
    savingPhrase: "Saving the passphrase…",
    later: "Not now",
  },
  {
    title: "Cree la frase de este dispositivo",
    about:
      "Sin señal, abre las notas que usted guardó aquí. Vale solo en este dispositivo y no reemplaza su contraseña.",
    suggestion: "Sugerencia: cuatro palabras al azar",
    use: "Usar esta",
    draw: "Sortear otra",
    hint: "Al menos 10 caracteres. No use su contraseña, su nombre ni una secuencia.",
    keep: "Guarde la frase en un lugar seguro. Si la olvida, cree otra cuando tenga señal, entrando de nuevo con su contraseña.",
    troubles: {
      SHORT: "Use al menos 10 caracteres.",
      EASY: "Esa frase es fácil de adivinar. Use la sugerencia o elija otra.",
      SAME: "La frase tiene que ser diferente de su contraseña.",
      NO_SPACE: "Falta espacio en este dispositivo. Libere espacio e intente de nuevo.",
      FAILED: "Este dispositivo aún no está listo. Revise la conexión e intente de nuevo.",
    },
    save: "Guardar y continuar",
    saving: "Guardando…",
    savingPhrase: "Guardando la frase…",
    later: "Ahora no",
  },
);

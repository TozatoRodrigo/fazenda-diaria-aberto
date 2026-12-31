import { texts } from "./language.js";
import { listOf } from "./numbers.js";

/** O que só existe nesta tela e se perde ao sair. */
export type Unsaved = "text" | "work" | "form";

const pt = { text: "um texto", work: "um lançamento", form: "um formulário" };
const en = { text: "some text", work: "an entry", form: "a form" };
const es = { text: "un texto", work: "una anotación", form: "un formulario" };

export const words = texts(
  {
    title: "Conta",
    still: "Desativar animações",
    changePhrase: "Trocar a frase do aparelho",
    createPhrase: "Criar a frase do aparelho",
    unsaved: (all: Unsaved[]) => {
      const list = listOf(all.map((one) => pt[one]));
      return all.length > 1
        ? `Há ${list} que ainda não foram salvos`
        : `Há ${list} que ainda não foi salvo`;
    },
    erased: {
      one: "Se você sair, ele será apagado.",
      many: "Se você sair, eles serão apagados.",
    },
    late: (kept: string) => `Falta enviar ${kept}`,
    stays: {
      note: "Ela fica guardada neste aparelho e só abre com a sua conta ou a sua frase.",
      notes: "Elas ficam guardadas neste aparelho e só abrem com a sua conta ou a sua frase.",
      record: "Ele fica guardado neste aparelho e só abre com a sua conta ou a sua frase.",
      records: "Eles ficam guardados neste aparelho e só abrem com a sua conta ou a sua frase.",
    },
    failed: "A saída não foi confirmada",
    failedHelp: "Sua conta continua aberta neste aparelho. Confira a conexão e tente de novo.",
    toText: "Voltar ao texto",
    toWork: "Voltar ao lançamento",
    toForm: "Voltar ao formulário",
    toRecords: "Ver Meus registros",
    leave: "Sair",
    leaveAnd: {
      text: "Sair e apagar o texto",
      work: "Sair e apagar o lançamento",
      form: "Sair e apagar o formulário",
    },
    leaving: "Saindo…",
    retry: "Tentar de novo",
    closeHere: "Fechar neste aparelho",
  },
  {
    title: "Account",
    still: "Turn off animations",
    changePhrase: "Change the device passphrase",
    createPhrase: "Create the device passphrase",
    unsaved: (all) => {
      const list = listOf(all.map((one) => en[one]));
      return `You have ${list} not saved yet`;
    },
    erased: {
      one: "If you sign out, it will be deleted.",
      many: "If you sign out, they will be deleted.",
    },
    late: (kept) => `Not sent yet: ${kept}`,
    stays: {
      note: "The note stays saved on this device and only opens with your account or your passphrase.",
      notes:
        "The notes stay saved on this device and only open with your account or your passphrase.",
      record:
        "The record stays saved on this device and only opens with your account or your passphrase.",
      records:
        "The records stay saved on this device and only open with your account or your passphrase.",
    },
    failed: "Sign-out was not confirmed",
    failedHelp: "Your account is still open on this device. Check the connection and try again.",
    toText: "Back to the text",
    toWork: "Back to the entry",
    toForm: "Back to the form",
    toRecords: "See My records",
    leave: "Sign out",
    leaveAnd: {
      text: "Sign out and delete the text",
      work: "Sign out and delete the entry",
      form: "Sign out and delete the form",
    },
    leaving: "Signing out…",
    retry: "Try again",
    closeHere: "Close on this device",
  },
  {
    title: "Cuenta",
    still: "Desactivar animaciones",
    changePhrase: "Cambiar la frase del dispositivo",
    createPhrase: "Crear la frase del dispositivo",
    unsaved: (all) => `Aún sin guardar: ${listOf(all.map((one) => es[one]))}`,
    erased: {
      one: "Si usted sale, se borrará.",
      many: "Si usted sale, se borrarán.",
    },
    late: (kept) => `Falta enviar ${kept}`,
    stays: {
      note: "La nota queda guardada en este dispositivo y solo se abre con su cuenta o su frase.",
      notes:
        "Las notas quedan guardadas en este dispositivo y solo se abren con su cuenta o su frase.",
      record:
        "El registro queda guardado en este dispositivo y solo se abre con su cuenta o su frase.",
      records:
        "Los registros quedan guardados en este dispositivo y solo se abren con su cuenta o su frase.",
    },
    failed: "La salida no fue confirmada",
    failedHelp:
      "Su cuenta sigue abierta en este dispositivo. Revise la conexión e intente de nuevo.",
    toText: "Volver al texto",
    toWork: "Volver a la anotación",
    toForm: "Volver al formulario",
    toRecords: "Ver Mis registros",
    leave: "Salir",
    leaveAnd: {
      text: "Salir y borrar el texto",
      work: "Salir y borrar la anotación",
      form: "Salir y borrar el formulario",
    },
    leaving: "Saliendo…",
    retry: "Intentar de nuevo",
    closeHere: "Cerrar en este dispositivo",
  },
);

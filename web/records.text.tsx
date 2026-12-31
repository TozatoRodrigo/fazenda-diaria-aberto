import { texts } from "./language.js";

type Told = { readonly title: string; readonly text: string };
/** O que dizer do que ainda está no aparelho. `foreign`: foi guardado em outro acesso. */
export type State = "unknown" | "unreadable" | "foreign" | "refused" | "unconfirmed" | "waiting";

export const words = texts(
  {
    notes: {
      unknown: {
        title: "Atualize o aplicativo para ler esta anotação",
        text: "Ela continua guardada e não será enviada até lá.",
      },
      unreadable: {
        title: "Não foi possível ler esta anotação",
        text: "Ela continua guardada aqui e não será enviada.",
      },
      foreign: {
        title: "Guardada em um acesso anterior deste aparelho",
        text: "Ela não será enviada. Se ainda precisar, anote de novo.",
      },
      refused: {
        title: "O sistema recusou esta anotação",
        text: "Ela continua guardada aqui. Toque em Enviar agora para tentar de novo.",
      },
      unconfirmed: {
        title: "Envio sem confirmação",
        text: "Não deu para saber se ela chegou. Enviar de novo não repete a anotação.",
      },
      waiting: {
        title: "Falta enviar à gestão",
        text: "Quando o sinal voltar, abra o aplicativo para enviar.",
      },
    } satisfies Record<State, Told>,
    works: {
      unknown: {
        title: "Atualize o aplicativo para ler este lançamento",
        text: "Ele continua guardado e não será enviado até lá.",
      },
      unreadable: {
        title: "Não foi possível ler este lançamento",
        text: "Ele continua guardado aqui e não será enviado.",
      },
      foreign: {
        title: "Guardado em um acesso anterior deste aparelho",
        text: "Ele não será enviado. Se ainda precisar, anote de novo.",
      },
      refused: {
        title: "O lançamento não foi aceito",
        text: "Ele continua guardado aqui. Toque em Enviar agora para tentar de novo.",
      },
      unconfirmed: {
        title: "Envio sem confirmação",
        text: "Não deu para saber se o lançamento chegou. Enviar de novo não repete o lançamento.",
      },
      waiting: {
        title: "Falta enviar à gestão",
        text: "Quando o sinal voltar, abra o aplicativo para enviar.",
      },
    } satisfies Record<State, Told>,
    refused: {
      noPlace: "Não foi possível confirmar o destino. Ele continua guardado aqui.",
      // Pode ser o dia escolhido ou a hora do aparelho, então o texto não culpa um campo.
      futureDay:
        "A data dele ainda não chegou na fazenda. Confira a data e a hora do aparelho. Ele continua guardado aqui.",
    },
    lostWork: {
      title: "Este lançamento não está mais guardado aqui",
      text: "O navegador apagou o que estava neste aparelho, e não há confirmação de que chegou. Confira os registros antes de anotar de novo.",
    },
    lostNote: {
      title: "Esta anotação não está mais guardada aqui",
      text: "O navegador apagou o que estava neste aparelho, e não há confirmação de que ela chegou. Confira no Diário antes de anotar de novo.",
    },
    /** `kept` já traz a conta: “1 anotação”. */
    goneNotes: (kept: string, one: boolean) =>
      one ? `${kept} não está mais guardada aqui` : `${kept} não estão mais guardadas aqui`,
    goneWorks: (kept: string, one: boolean) =>
      one ? `${kept} não está mais guardado aqui` : `${kept} não estão mais guardados aqui`,
    sending: "Enviando…",
    send: "Enviar agora",
    signIn: "Entre de novo para enviar",
    enter: "Entrar",
    noAnswer: "O sistema não respondeu",
    nothingSent: "Nada foi enviado agora. O que falta continua guardado neste aparelho.",
    ready: "Pronto para anotar sem sinal",
    updateToAdd: "Atualize o aplicativo para anotar neste aparelho",
    copyFirst: "A anotação não foi guardada. O texto continua aqui. Copie antes de fechar.",
    reopen: "Com sinal, feche o aplicativo e abra de novo.",
    locked: "Abra o que está guardado aqui",
    lockedText: "Desta vez a sua conta não abriu as anotações deste aparelho. Use a frase.",
    unprepared: "Este aparelho ainda não está pronto",
    noPhrase:
      "Sem o preparo, a anotação poderia se perder. Entre de novo com sua senha para criar a frase.",
    noPreparation:
      "Sem o preparo, a anotação poderia se perder. Confira a conexão e tente de novo.",
    prepare: "Preparar este aparelho",
    again: "Tentar de novo",
    title: "Meus registros",
    seeDiary: "Ver diário",
    left: (kept: string) => `Falta enviar ${kept}`,
    opening: "Abrindo o que está guardado neste aparelho…",
    nothing: "Nada esperando envio",
    nothingWaits: "Nada esperando envio.",
    updateToOpen: "Atualize o aplicativo para abrir suas anotações",
    updateToOpenText:
      "Com sinal, feche o aplicativo e abra de novo. O que está guardado aqui continua protegido e não será enviado até lá.",
    older: "Há anotações de um acesso anterior deste aparelho",
    olderText: "A frase usada naquele acesso abre para você ler. Elas não serão enviadas.",
    mayVanish: "O navegador pode apagar o que ainda não foi enviado. Envie assim que tiver sinal.",
    first: "Sua primeira anotação vai aparecer aqui",
    appearsHere: "O que você salvar aparece aqui.",
    add: "Anotar",
    arrivals: "Lançamentos recebidos",
    refresh: "Atualizar",
    loadAgain: "Buscar de novo",
    loadingArrivals: "Buscando os lançamentos recebidos…",
    loading: "Buscando…",
    noMore: "Não foi possível mostrar mais.",
    noArrivals: "Não foi possível buscar os lançamentos recebidos.",
    latest: (total: string) => `Mostrando os ${total} mais recentes`,
    receivedWork: "Recebido",
    receivedWorkOn: (when: string) => (
      <>
        <strong>Recebido</strong> {when}
      </>
    ),
    receivedNote: "Recebida",
    receivedNoteOn: (when: string) => (
      <>
        <strong>Recebida</strong> no Diário {when}
      </>
    ),
    seeRecord: "Ver registro",
    seeInDiary: "Ver no Diário",
  },
  {
    notes: {
      unknown: {
        title: "Update the app to read this note",
        text: "It is still saved and will not be sent until then.",
      },
      unreadable: {
        title: "Could not read this note",
        text: "It is still saved here and will not be sent.",
      },
      foreign: {
        title: "Saved during an earlier sign-in on this device",
        text: "It will not be sent. If you still need it, add it again.",
      },
      refused: {
        title: "The system refused this note",
        text: "It is still saved here. Tap Send now to try again.",
      },
      unconfirmed: {
        title: "Sending not confirmed",
        text: "There was no way to know if it arrived. Sending again does not duplicate the note.",
      },
      waiting: {
        title: "Still to be sent to management",
        text: "When the signal comes back, open the app to send it.",
      },
    },
    works: {
      unknown: {
        title: "Update the app to read this entry",
        text: "It is still saved and will not be sent until then.",
      },
      unreadable: {
        title: "Could not read this entry",
        text: "It is still saved here and will not be sent.",
      },
      foreign: {
        title: "Saved during an earlier sign-in on this device",
        text: "It will not be sent. If you still need it, add it again.",
      },
      refused: {
        title: "The entry was not accepted",
        text: "It is still saved here. Tap Send now to try again.",
      },
      unconfirmed: {
        title: "Sending not confirmed",
        text: "There was no way to know if the entry arrived. Sending again does not duplicate the entry.",
      },
      waiting: {
        title: "Still to be sent to management",
        text: "When the signal comes back, open the app to send it.",
      },
    },
    refused: {
      noPlace: "Could not confirm the destination. The entry is still saved here.",
      futureDay:
        "The date of the entry has not come yet at the farm. Check the date and time on the device. The entry is still saved here.",
    },
    lostWork: {
      title: "This entry is no longer saved here",
      text: "The browser deleted what was on this device, and there is no confirmation that it arrived. Check the records before adding it again.",
    },
    lostNote: {
      title: "This note is no longer saved here",
      text: "The browser deleted what was on this device, and there is no confirmation that it arrived. Check the Journal before adding it again.",
    },
    goneNotes: (kept, one) =>
      one ? `${kept} is no longer saved here` : `${kept} are no longer saved here`,
    goneWorks: (kept, one) =>
      one ? `${kept} is no longer saved here` : `${kept} are no longer saved here`,
    sending: "Sending…",
    send: "Send now",
    signIn: "Sign in again to send",
    enter: "Sign in",
    noAnswer: "The system did not respond",
    nothingSent: "Nothing was sent now. What is missing is still saved on this device.",
    ready: "Ready to add records with no signal",
    updateToAdd: "Update the app to add records on this device",
    copyFirst: "What you wrote was not saved. It is still here. Copy it before closing.",
    reopen: "When you have a signal, close the app and open it again.",
    locked: "Open what is saved here",
    lockedText:
      "This time your account did not open what is saved on this device. Use the passphrase.",
    unprepared: "This device is not ready yet",
    noPhrase:
      "Without this setup, what you record could be lost. Sign in again with your password to create the passphrase.",
    noPreparation:
      "Without this setup, what you record could be lost. Check the connection and try again.",
    prepare: "Set up this device",
    again: "Try again",
    title: "My records",
    seeDiary: "See the Journal",
    left: (kept) => `Still to send: ${kept}`,
    opening: "Opening what is saved on this device…",
    nothing: "Nothing waiting to be sent",
    nothingWaits: "Nothing waiting to be sent.",
    updateToOpen: "Update the app to open your records",
    updateToOpenText:
      "When you have a signal, close the app and open it again. What is saved here is still protected and will not be sent until then.",
    older: "There are records from an earlier sign-in on this device",
    olderText: "The passphrase used then opens them for you to read. They will not be sent.",
    mayVanish:
      "The browser may delete what has not been sent yet. Send it as soon as you have a signal.",
    first: "Your first record will appear here",
    appearsHere: "What you save appears here.",
    add: "Add record",
    arrivals: "Entries received",
    refresh: "Refresh",
    loadAgain: "Load again",
    loadingArrivals: "Loading the entries received…",
    loading: "Loading…",
    noMore: "Could not show more.",
    noArrivals: "Could not load the entries received.",
    latest: (total) => `Showing the ${total} most recent`,
    receivedWork: "Received",
    receivedWorkOn: (when) => (
      <>
        <strong>Received</strong> {when}
      </>
    ),
    receivedNote: "Received",
    receivedNoteOn: (when) => (
      <>
        <strong>Received</strong> in the Journal {when}
      </>
    ),
    seeRecord: "See record",
    seeInDiary: "See in the Journal",
  },
  {
    notes: {
      unknown: {
        title: "Actualice la aplicación para leer esta nota",
        text: "Sigue guardada y no se enviará hasta entonces.",
      },
      unreadable: {
        title: "No se pudo leer esta nota",
        text: "Sigue guardada aquí y no se enviará.",
      },
      foreign: {
        title: "Guardada en un acceso anterior de este dispositivo",
        text: "No se enviará. Si todavía la necesita, anótela de nuevo.",
      },
      refused: {
        title: "El sistema rechazó esta nota",
        text: "Sigue guardada aquí. Toque Enviar ahora para intentar de nuevo.",
      },
      unconfirmed: {
        title: "Envío sin confirmación",
        text: "No se pudo saber si llegó. Enviar de nuevo no repite la nota.",
      },
      waiting: {
        title: "Falta enviar a la administración",
        text: "Cuando vuelva la señal, abra la aplicación para enviar.",
      },
    },
    works: {
      unknown: {
        title: "Actualice la aplicación para leer esta anotación",
        text: "Sigue guardada y no se enviará hasta entonces.",
      },
      unreadable: {
        title: "No se pudo leer esta anotación",
        text: "Sigue guardada aquí y no se enviará.",
      },
      foreign: {
        title: "Guardada en un acceso anterior de este dispositivo",
        text: "No se enviará. Si todavía la necesita, anótela de nuevo.",
      },
      refused: {
        title: "La anotación no fue aceptada",
        text: "Sigue guardada aquí. Toque Enviar ahora para intentar de nuevo.",
      },
      unconfirmed: {
        title: "Envío sin confirmación",
        text: "No se pudo saber si la anotación llegó. Enviar de nuevo no repite la anotación.",
      },
      waiting: {
        title: "Falta enviar a la administración",
        text: "Cuando vuelva la señal, abra la aplicación para enviar.",
      },
    },
    refused: {
      noPlace: "No se pudo confirmar el destino. La anotación sigue guardada aquí.",
      futureDay:
        "La fecha de la anotación aún no llegó a la finca. Revise la fecha y la hora del dispositivo. La anotación sigue guardada aquí.",
    },
    lostWork: {
      title: "Esta anotación ya no está guardada aquí",
      text: "El navegador borró lo que estaba en este dispositivo, y no hay confirmación de que llegó. Revise los registros antes de anotar de nuevo.",
    },
    lostNote: {
      title: "Esta nota ya no está guardada aquí",
      text: "El navegador borró lo que estaba en este dispositivo, y no hay confirmación de que llegó. Revise el Diario antes de anotar de nuevo.",
    },
    goneNotes: (kept, one) =>
      one ? `${kept} ya no está guardada aquí` : `${kept} ya no están guardadas aquí`,
    goneWorks: (kept, one) =>
      one ? `${kept} ya no está guardada aquí` : `${kept} ya no están guardadas aquí`,
    sending: "Enviando…",
    send: "Enviar ahora",
    signIn: "Entre de nuevo para enviar",
    enter: "Entrar",
    noAnswer: "El sistema no respondió",
    nothingSent: "No se envió nada ahora. Lo que falta sigue guardado en este dispositivo.",
    ready: "Listo para anotar sin señal",
    updateToAdd: "Actualice la aplicación para anotar en este dispositivo",
    copyFirst: "Lo que usted escribió no se guardó. Sigue aquí. Cópielo antes de cerrar.",
    reopen: "Con señal, cierre la aplicación y ábrala de nuevo.",
    locked: "Abra lo que está guardado aquí",
    lockedText:
      "Esta vez su cuenta no abrió lo que está guardado en este dispositivo. Use la frase.",
    unprepared: "Este dispositivo aún no está listo",
    noPhrase:
      "Sin esa preparación, lo que usted anote podría perderse. Entre de nuevo con su contraseña para crear la frase.",
    noPreparation:
      "Sin esa preparación, lo que usted anote podría perderse. Revise la conexión e intente de nuevo.",
    prepare: "Preparar este dispositivo",
    again: "Intentar de nuevo",
    title: "Mis registros",
    seeDiary: "Ver el Diario",
    left: (kept) => `Falta enviar ${kept}`,
    opening: "Abriendo lo que está guardado en este dispositivo…",
    nothing: "Nada en espera de envío",
    nothingWaits: "Nada en espera de envío.",
    updateToOpen: "Actualice la aplicación para abrir sus registros",
    updateToOpenText:
      "Con señal, cierre la aplicación y ábrala de nuevo. Lo que está guardado aquí sigue protegido y no se enviará hasta entonces.",
    older: "Hay registros de un acceso anterior de este dispositivo",
    olderText: "La frase usada en ese acceso los abre para que usted los lea. No se enviarán.",
    mayVanish:
      "El navegador puede borrar lo que aún no se ha enviado. Envíelo en cuanto tenga señal.",
    first: "Su primer registro aparecerá aquí",
    appearsHere: "Lo que usted guarde aparece aquí.",
    add: "Anotar",
    arrivals: "Anotaciones recibidas",
    refresh: "Actualizar",
    loadAgain: "Buscar de nuevo",
    loadingArrivals: "Buscando las anotaciones recibidas…",
    loading: "Buscando…",
    noMore: "No se pudo mostrar más.",
    noArrivals: "No se pudieron buscar las anotaciones recibidas.",
    latest: (total) => `Mostrando las ${total} más recientes`,
    receivedWork: "Recibido",
    receivedWorkOn: (when) => (
      <>
        <strong>Recibido</strong> {when}
      </>
    ),
    receivedNote: "Recibida",
    receivedNoteOn: (when) => (
      <>
        <strong>Recibida</strong> en el Diario {when}
      </>
    ),
    seeRecord: "Ver registro",
    seeInDiary: "Ver en el Diario",
  },
);

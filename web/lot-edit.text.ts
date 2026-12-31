import type { components } from "../contrato/generated.js";
import { texts } from "./language.js";

type Reason = NonNullable<components["schemas"]["LotEdit"]["reason"]>;
/** Quais dados entram na frase. Os dois juntos têm frase própria, porque o verbo e o artigo mudam. */
export type EditSet = "quality" | "market" | "both";
type Told = Record<Exclude<EditSet, "both">, (text: string) => string>;

export const words = texts(
  {
    reasons: {
      wrong_text: "O texto estava errado",
      missing_data: "Faltava informação",
      other: "Outro motivo",
    } satisfies Partial<Record<Reason, string>>,
    blank: {
      quality: "A qualidade já foi informada e não volta a ficar em branco. Escreva a certa.",
      market: "A praça já foi informada e não volta a ficar em branco. Escreva a certa.",
    },
    reason: "Escolha o motivo da correção.",
    unchanged: "Nada mudou ainda. Escreva o que falta ou corrija o que está errado.",
    correct: {
      quality: "Corrigir a qualidade",
      market: "Corrigir a praça",
      both: "Corrigir a qualidade ou a praça",
    } satisfies Record<EditSet, string>,
    complete: {
      quality: "Informar a qualidade",
      market: "Informar a praça",
      both: "Informar a qualidade e a praça",
    } satisfies Record<EditSet, string>,
    /** A chave é o dado que falta. O outro já está no lote. */
    mixed: {
      quality: "Informar a qualidade ou corrigir a praça",
      market: "Informar a praça ou corrigir a qualidade",
    },
    lacking: {
      quality: "Informar a qualidade no lote",
      market: "Informar a praça no lote",
      both: "Informar a qualidade e a praça no lote",
    } satisfies Record<EditSet, string>,
    differing: {
      quality: "Conferir a qualidade do lote",
      market: "Conferir a praça do lote",
      both: "Conferir a qualidade e a praça do lote",
    } satisfies Record<EditSet, string>,
    before: {
      quality: (text) => `A qualidade era “${text}”.`,
      market: (text) => `A praça era “${text}”.`,
    } satisfies Told,
    now: {
      quality: (text) => `A qualidade é “${text}”.`,
      market: (text) => `A praça é “${text}”.`,
    } satisfies Told,
    held: {
      quality: "A qualidade só muda depois da entrega ou do encerramento da venda.",
      market: "A praça só muda depois da entrega ou do encerramento da venda.",
      both: "A qualidade e a praça só mudam depois da entrega ou do encerramento da venda.",
    } satisfies Record<EditSet, string>,
  },
  {
    reasons: {
      wrong_text: "The text was wrong",
      missing_data: "Information was missing",
      other: "Other reason",
    },
    blank: {
      quality: "The quality was already entered and cannot go back to blank. Enter the right one.",
      market:
        "The market location was already entered and cannot go back to blank. Enter the right one.",
    },
    reason: "Choose the reason for the correction.",
    unchanged: "Nothing has changed yet. Enter what is missing or correct what is wrong.",
    correct: {
      quality: "Correct the quality",
      market: "Correct the market location",
      both: "Correct the quality or the market location",
    },
    complete: {
      quality: "Enter the quality",
      market: "Enter the market location",
      both: "Enter the quality and the market location",
    },
    mixed: {
      quality: "Enter the quality or correct the market location",
      market: "Enter the market location or correct the quality",
    },
    lacking: {
      quality: "Enter the quality on the lot",
      market: "Enter the market location on the lot",
      both: "Enter the quality and the market location on the lot",
    },
    differing: {
      quality: "Check the lot quality",
      market: "Check the lot market location",
      both: "Check the lot quality and market location",
    },
    before: {
      quality: (text) => `The quality was “${text}”.`,
      market: (text) => `The market location was “${text}”.`,
    },
    now: {
      quality: (text) => `The quality is “${text}”.`,
      market: (text) => `The market location is “${text}”.`,
    },
    held: {
      quality: "The quality can only change after the delivery or after the sale is closed.",
      market: "The market location can only change after the delivery or after the sale is closed.",
      both: "The quality and the market location can only change after the delivery or after the sale is closed.",
    },
  },
  {
    reasons: {
      wrong_text: "El texto estaba mal",
      missing_data: "Faltaba información",
      other: "Otro motivo",
    },
    blank: {
      quality:
        "La calidad ya se ingresó y no puede volver a quedar en blanco. Escriba la correcta.",
      market: "La plaza ya se ingresó y no puede volver a quedar en blanco. Escriba la correcta.",
    },
    reason: "Elija el motivo de la corrección.",
    unchanged: "Nada cambió todavía. Escriba lo que falta o corrija lo que está mal.",
    correct: {
      quality: "Corregir la calidad",
      market: "Corregir la plaza",
      both: "Corregir la calidad o la plaza",
    },
    complete: {
      quality: "Ingresar la calidad",
      market: "Ingresar la plaza",
      both: "Ingresar la calidad y la plaza",
    },
    mixed: {
      quality: "Ingresar la calidad o corregir la plaza",
      market: "Ingresar la plaza o corregir la calidad",
    },
    lacking: {
      quality: "Ingresar la calidad en el lote",
      market: "Ingresar la plaza en el lote",
      both: "Ingresar la calidad y la plaza en el lote",
    },
    differing: {
      quality: "Revisar la calidad del lote",
      market: "Revisar la plaza del lote",
      both: "Revisar la calidad y la plaza del lote",
    },
    before: {
      quality: (text) => `La calidad era “${text}”.`,
      market: (text) => `La plaza era “${text}”.`,
    },
    now: {
      quality: (text) => `La calidad es “${text}”.`,
      market: (text) => `La plaza es “${text}”.`,
    },
    held: {
      quality: "La calidad solo cambia después de la entrega o del cierre de la venta.",
      market: "La plaza solo cambia después de la entrega o del cierre de la venta.",
      both: "La calidad y la plaza solo cambian después de la entrega o del cierre de la venta.",
    },
  },
);

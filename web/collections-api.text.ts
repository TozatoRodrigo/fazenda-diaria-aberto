import type { Collection } from "./collections-api.js";
import { texts } from "./language.js";

export const words = texts(
  {
    statuses: {
      pending: "A conferir",
      disputed: "Em discussão",
      resolved: "Resolvida",
    } satisfies Record<Collection["status"], string>,
    noAccepted: "Informe quantos litros foram aceitos. Se nada foi aceito, escreva 0.",
    onlyNumber: "Escreva só o número, com até três casas depois da vírgula.",
    overTaken: (taken: string) =>
      `O aceite não passa do que saiu, ${taken}. Se saiu mais, revise o registro da retirada.`,
    /** O que aconteceu em uma versão e quem fez. */
    did: {
      reviewed: (alias: string) => `Retirada conferida por ${alias}`,
      corrected: (alias: string) => `Retirada corrigida por ${alias}`,
      disputed: (alias: string) => `Posta em discussão por ${alias}`,
      resolved: (alias: string) => `Resolvida por ${alias}`,
    },
    accepted: (litres: string) => `Aceito: ${litres}.`,
    same: "Sem diferença.",
    difference: (litres: string) => `Diferença: ${litres}.`,
  },
  {
    statuses: { pending: "To be checked", disputed: "In dispute", resolved: "Resolved" },
    noAccepted: "Enter how many liters were accepted. If nothing was accepted, enter 0.",
    onlyNumber: "Enter only the number, with up to three decimal places.",
    overTaken: (taken) =>
      `The accepted liters cannot be more than what was taken out, ${taken}. If more was taken out, check the record of the milk taken out.`,
    did: {
      reviewed: (alias) => `Milk taken out reviewed by ${alias}`,
      corrected: (alias) => `Milk taken out corrected by ${alias}`,
      disputed: (alias) => `Put in dispute by ${alias}`,
      resolved: (alias) => `Resolved by ${alias}`,
    },
    accepted: (litres) => `Accepted: ${litres}.`,
    same: "No difference.",
    difference: (litres) => `Difference: ${litres}.`,
  },
  {
    statuses: { pending: "Por revisar", disputed: "En disputa", resolved: "Resuelta" },
    noAccepted: "Ingrese cuántos litros se aceptaron. Si no se aceptó nada, escriba 0.",
    onlyNumber: "Escriba solo el número, con hasta tres decimales.",
    overTaken: (taken) =>
      `Los litros aceptados no pueden pasar de lo que salió, ${taken}. Si salió más, revise el registro de la salida de leche.`,
    did: {
      reviewed: (alias) => `Salida de leche revisada por ${alias}`,
      corrected: (alias) => `Salida de leche corregida por ${alias}`,
      disputed: (alias) => `Puesta en disputa por ${alias}`,
      resolved: (alias) => `Resuelta por ${alias}`,
    },
    accepted: (litres) => `Aceptado: ${litres}.`,
    same: "Sin diferencia.",
    difference: (litres) => `Diferencia: ${litres}.`,
  },
);

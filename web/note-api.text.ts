import type { components } from "../contrato/generated.js";
import { texts } from "./language.js";

export const words = texts(
  {
    reasons: {
      wrong_text: "Texto incorreto",
      missing_data: "Faltava informação",
      wrong_date: "Data incorreta",
      wrong_quantity: "Quantidade incorreta",
      wrong_unit: "Unidade incorreta",
      wrong_value: "Valor incorreto",
      wrong_destination: "Destino incorreto",
      duplicate: "Anotação repetida",
      mismatch: "Conta que não bate",
      other: "Outro motivo",
      privacy: "Privacidade",
    } satisfies Record<components["schemas"]["Reason"], string>,
  },
  {
    reasons: {
      wrong_text: "Wrong text",
      missing_data: "Information was missing",
      wrong_date: "Wrong date",
      wrong_quantity: "Wrong quantity",
      wrong_unit: "Wrong unit",
      wrong_value: "Wrong amount",
      wrong_destination: "Wrong destination",
      duplicate: "Duplicate note",
      mismatch: "Totals do not match",
      other: "Other reason",
      privacy: "Privacy",
    },
  },
  {
    reasons: {
      wrong_text: "Texto incorrecto",
      missing_data: "Faltaba información",
      wrong_date: "Fecha incorrecta",
      wrong_quantity: "Cantidad incorrecta",
      wrong_unit: "Unidad incorrecta",
      wrong_value: "Valor incorrecto",
      wrong_destination: "Destino incorrecto",
      duplicate: "Nota repetida",
      mismatch: "Cuenta que no cuadra",
      other: "Otro motivo",
      privacy: "Privacidad",
    },
  },
);

import type { components } from "../contrato/generated.js";
import { texts } from "./language.js";

type Reason = components["schemas"]["Reason"];

export const words = texts(
  {
    missing_data: "Falta informação",
    wrong_quantity: "Quantidade errada",
    wrong_destination: "Destino errado",
    wrong_date: "Dia errado",
    wrong_unit: "Unidade errada",
    mismatch: "A contagem não bate",
    other: "Outro motivo",
  } satisfies Partial<Record<Reason, string>>,
  {
    missing_data: "Information is missing",
    wrong_quantity: "Wrong quantity",
    wrong_destination: "Wrong destination",
    wrong_date: "Wrong date",
    wrong_unit: "Wrong unit",
    mismatch: "The count does not match",
    other: "Other reason",
  },
  {
    missing_data: "Falta información",
    wrong_quantity: "Cantidad incorrecta",
    wrong_destination: "Destino incorrecto",
    wrong_date: "Fecha incorrecta",
    wrong_unit: "Unidad incorrecta",
    mismatch: "El conteo no coincide",
    other: "Otro motivo",
  },
);

import { words } from "./review-reasons.text.js";

const order = [
  "missing_data",
  "wrong_quantity",
  "wrong_destination",
  "wrong_date",
  "wrong_unit",
  "mismatch",
  "other",
] as const satisfies readonly (keyof ReturnType<typeof words>)[];

/** Motivos compartilhados pelas telas de conferência e de venda. */
export const reasons = () => order.map((reason) => [reason, words()[reason]] as const);

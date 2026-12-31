import type { components } from "../contrato/generated.js";
import { texts } from "./language.js";
import type { MoveKind } from "./moves-api.js";

type Schemas = components["schemas"];
type Unit = Schemas["StockUnit"];
type Reason = Exclude<
  Schemas["Reason"],
  "wrong_value" | "wrong_text" | "privacy" | "buyer_withdrew"
>;

export const words = texts(
  {
    kinds: {
      loss: "Perda",
      exit: "Saída",
      transfer: "Passar para outro lote",
      increase: "Acertar para mais",
      decrease: "Acertar para menos",
    } satisfies Record<MoveKind, string>,
    reasons: {
      mismatch: "A contagem não bateu",
      missing_data: "Faltava informação",
      wrong_quantity: "A quantidade estava errada",
      wrong_destination: "O destino estava errado",
      wrong_date: "O dia estava errado",
      wrong_unit: "A unidade estava errada",
      duplicate: "Estava repetido",
      other: "Outro motivo",
    } satisfies Record<Reason, string>,
    howMany: {
      kgHarvest: "Quantos kg",
      bag60kg: "Quantas sacas de 60\u00a0kg",
      head: "Quantas cabeças",
      litre: "Quantos litros",
    } satisfies Record<Unit, string>,
    kind: "Escolha o que aconteceu.",
    to: "Escolha o lote que recebe.",
    toUncounted: "Este lote ainda não tem saldo. Informe o saldo dele antes de passar algo.",
    quantity: "Escreva a quantidade.",
    whole: "Escreva um número inteiro de cabeças, como 12.",
    onlyNumber: (unit: string) =>
      `Escreva só o número, como 40 ou 40,5. Este lote é contado em ${unit}.`,
    positive: "Escreva uma quantidade maior que zero.",
    reason: "Escolha o motivo.",
    futureDay: "Esse dia ainda não chegou na fazenda. Confira a data e o relógio do aparelho.",
    /** O movimento é de antes da contagem, neste lote ou no que recebe. O dia dela pode faltar. */
    beforeHere:
      "O saldo deste lote foi contado e já inclui o que veio antes. Escolha o dia da contagem ou um depois.",
    beforeHereOn: (day: string) =>
      `O saldo deste lote foi contado em ${day} e já inclui o que veio antes. Escolha o dia da contagem ou um depois.`,
    beforeThere:
      "O saldo do lote que recebe foi contado e já inclui o que veio antes. Escolha o dia da contagem ou um depois.",
    beforeThereOn: (day: string) =>
      `O saldo do lote que recebe foi contado em ${day} e já inclui o que veio antes. Escolha o dia da contagem ou um depois.`,
    tooMuch: (free: string, reserved: string) =>
      `É mais do que está livre. Livre: ${free}. Reservado: ${reserved}.`,
  },
  {
    kinds: {
      loss: "Loss",
      exit: "Out",
      transfer: "Transfer to another lot",
      increase: "Adjust up",
      decrease: "Adjust down",
    },
    reasons: {
      mismatch: "The count did not match",
      missing_data: "Information was missing",
      wrong_quantity: "The quantity was wrong",
      wrong_destination: "The destination was wrong",
      wrong_date: "The date was wrong",
      wrong_unit: "The unit was wrong",
      duplicate: "It was a duplicate",
      other: "Other reason",
    },
    howMany: {
      kgHarvest: "How many kg",
      bag60kg: "How many 60\u00a0kg bags",
      head: "How many head",
      litre: "How many liters",
    },
    kind: "Choose what happened.",
    to: "Choose the lot that receives it.",
    toUncounted: "This lot has no balance yet. Enter its balance before transferring anything.",
    quantity: "Enter the quantity.",
    whole: "Enter a whole number of head, like 12.",
    onlyNumber: (unit) => `Enter only the number, like 40 or 40.5. This lot is counted in ${unit}.`,
    positive: "Enter a quantity greater than zero.",
    reason: "Choose the reason.",
    futureDay: "That day has not started yet at the farm. Check the date and the device clock.",
    beforeHere:
      "This lot's balance was counted and already includes what came before. Choose the count date or a later one.",
    beforeHereOn: (day) =>
      `This lot's balance was counted on ${day} and already includes what came before. Choose the count date or a later one.`,
    beforeThere:
      "The balance of the lot that receives it was counted and already includes what came before. Choose the count date or a later one.",
    beforeThereOn: (day) =>
      `The balance of the lot that receives it was counted on ${day} and already includes what came before. Choose the count date or a later one.`,
    tooMuch: (free, reserved) =>
      `That is more than what is available. Available: ${free}. Reserved: ${reserved}.`,
  },
  {
    kinds: {
      loss: "Pérdida",
      exit: "Salida",
      transfer: "Trasladar a otro lote",
      increase: "Ajustar hacia arriba",
      decrease: "Ajustar hacia abajo",
    },
    reasons: {
      mismatch: "El conteo no coincidió",
      missing_data: "Faltaba información",
      wrong_quantity: "La cantidad estaba mal",
      wrong_destination: "El destino estaba mal",
      wrong_date: "La fecha estaba mal",
      wrong_unit: "La unidad estaba mal",
      duplicate: "Estaba repetido",
      other: "Otro motivo",
    },
    howMany: {
      kgHarvest: "Cuántos kg",
      bag60kg: "Cuántos sacos de 60\u00a0kg",
      head: "Cuántas cabezas",
      litre: "Cuántos litros",
    },
    kind: "Elija lo que pasó.",
    to: "Elija el lote que recibe.",
    toUncounted: "Este lote aún no tiene saldo. Ingrese su saldo antes de trasladar algo.",
    quantity: "Escriba la cantidad.",
    whole: "Escriba un número entero de cabezas, como 12.",
    onlyNumber: (unit) => `Escriba solo el número, como 40 o 40,5. Este lote se cuenta en ${unit}.`,
    positive: "Escriba una cantidad mayor que cero.",
    reason: "Elija el motivo.",
    futureDay: "Ese día aún no llegó a la finca. Revise la fecha y el reloj del dispositivo.",
    beforeHere:
      "El saldo de este lote ya se contó e incluye lo que vino antes. Elija la fecha del conteo o una posterior.",
    beforeHereOn: (day) =>
      `El saldo de este lote se contó el ${day} y ya incluye lo que vino antes. Elija la fecha del conteo o una posterior.`,
    beforeThere:
      "El saldo del lote que recibe ya se contó e incluye lo que vino antes. Elija la fecha del conteo o una posterior.",
    beforeThereOn: (day) =>
      `El saldo del lote que recibe se contó el ${day} y ya incluye lo que vino antes. Elija la fecha del conteo o una posterior.`,
    tooMuch: (free, reserved) =>
      `Es más de lo que está libre. Libre: ${free}. Reservado: ${reserved}.`,
  },
);

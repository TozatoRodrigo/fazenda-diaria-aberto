import { texts } from "./language.js";
import type { AnyUnit } from "./numbers.js";

type Names = Record<AnyUnit, readonly [one: string, many: string]>;

export const words = texts(
  {
    names: {
      kgHarvest: ["kg", "kg"],
      bag60kg: ["saca de 60\u00a0kg", "sacas de 60\u00a0kg"],
      head: ["cabeça", "cabeças"],
      litre: ["L", "L"],
      kgLive: ["kg vivo", "kg vivos"],
      arroba: ["arroba", "arrobas"],
    } satisfies Names,
    litre: "litro",
    example: {
      whole: "Escreva 1.500 para mil e quinhentos.",
      parts: "Escreva 1.500 para mil e quinhentos, ou 1,5 para um e meio.",
    },
  },
  {
    names: {
      kgHarvest: ["kg", "kg"],
      bag60kg: ["bag of 60\u00a0kg", "bags of 60\u00a0kg"],
      head: ["head", "head"],
      litre: ["L", "L"],
      kgLive: ["kg live weight", "kg live weight"],
      arroba: ["arroba (15\u00a0kg)", "arrobas (15\u00a0kg)"],
    },
    litre: "liter",
    example: {
      whole: "Type 1,500 for one thousand five hundred.",
      parts: "Type 1,500 for one thousand five hundred, or 1.5 for one and a half.",
    },
  },
  {
    names: {
      kgHarvest: ["kg", "kg"],
      bag60kg: ["saco de 60\u00a0kg", "sacos de 60\u00a0kg"],
      head: ["cabeza", "cabezas"],
      litre: ["L", "L"],
      kgLive: ["kg vivo", "kg vivos"],
      arroba: ["arroba (15\u00a0kg)", "arrobas (15\u00a0kg)"],
    },
    litre: "litro",
    example: {
      whole: "Escriba 1.500 para mil quinientos.",
      parts: "Escriba 1.500 para mil quinientos, o 1,5 para uno y medio.",
    },
  },
);

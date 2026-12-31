import { texts } from "./language.js";

export const words = texts(
  {
    repeated: (letter: string) => `Esta já é a oferta ${letter}. Escolha outra.`,
    reference: "Escolha uma referência ou uma oferta.",
    share: "Escreva uma porcentagem maior que 0 e até 100, como 52 ou 52,5.",
  },
  {
    repeated: (letter) => `This is already offer ${letter}. Choose another one.`,
    reference: "Choose a reference price or an offer.",
    share: "Enter a percentage above 0 and up to 100, like 52 or 52.5.",
  },
  {
    repeated: (letter) => `Esta ya es la oferta ${letter}. Elija otra.`,
    reference: "Elija un precio de referencia o una oferta.",
    share: "Escriba un porcentaje mayor que 0 y hasta 100, como 52 o 52,5.",
  },
);

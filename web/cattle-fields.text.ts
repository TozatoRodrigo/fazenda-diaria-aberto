import { texts } from "./language.js";

export const words = texts(
  {
    /** O dia que falta, com a frase inteira de cada formulário. */
    noDay: {
      move: "Informe o dia em que o gado entrou ou saiu.",
      weighing: "Informe o dia da pesagem.",
    },
    wrongHeads: "Use um número inteiro de cabeças, maior que zero, como 3.",
    needsHeads: "Informe as cabeças. Sem elas o registro não pode ser conferido.",
    names: { lot: "o lote", heads: "a quantidade de cabeças" },
    uncounted: "Se não contou, deixe em branco. A gestão completa depois.",
    noLots: "Sem lista de lotes de gado. A gestão pode completar depois.",
    /** Os dois formulários recusam o lote que não é de gado. */
    notCattle: "Este lote não é de gado",
    notCattleField: "Este lote não é de gado. Escolha outro.",
    noCount: "sem contagem",
  },
  {
    noDay: {
      move: "Enter the date the cattle came in or went out.",
      weighing: "Enter the weighing date.",
    },
    wrongHeads: "Use a whole number of head, greater than zero, such as 3.",
    needsHeads: "Enter the number of head. Without it, the record cannot be reviewed.",
    names: { lot: "the lot", heads: "the number of head" },
    uncounted: "If you did not count, leave it blank. Management will fill it in later.",
    noLots: "No list of cattle lots. Management can fill it in later.",
    notCattle: "This is not a cattle lot",
    notCattleField: "This is not a cattle lot. Choose another one.",
    noCount: "no count",
  },
  {
    noDay: {
      move: "Ingrese la fecha en que el ganado entró o salió.",
      weighing: "Ingrese la fecha del pesaje.",
    },
    wrongHeads: "Use un número entero de cabezas, mayor que cero, como 3.",
    needsHeads: "Ingrese las cabezas. Sin ellas, el registro no se puede revisar.",
    names: { lot: "el lote", heads: "la cantidad de cabezas" },
    uncounted: "Si no contó, déjelo en blanco. La administración lo completa después.",
    noLots: "Sin lista de lotes de ganado. La administración puede completarlo después.",
    notCattle: "Este lote no es de ganado",
    notCattleField: "Este lote no es de ganado. Elija otro.",
    noCount: "sin conteo",
  },
);

import { texts } from "./language.js";

export const words = texts(
  {
    note: (litres: string) => (
      <>
        <strong>{litres} em discussão.</strong> Não são receita nem estoque e ficam fora desta
        conta.
      </>
    ),
  },
  {
    note: (litres) => (
      <>
        <strong>{litres} in dispute.</strong> They are neither income nor stock and are left out of
        this calculation.
      </>
    ),
  },
  {
    note: (litres) => (
      <>
        <strong>{litres} en disputa.</strong> No son ingreso ni existencias y quedan fuera de este
        cálculo.
      </>
    ),
  },
);

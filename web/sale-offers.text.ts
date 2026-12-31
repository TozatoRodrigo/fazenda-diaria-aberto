import { texts } from "./language.js";

export const words = texts(
  {
    title: "Vender por esta conta",
    unsure: "Uma venda ainda está sem confirmação",
    unsureWhy: "O sistema não disse se ela foi guardada. Confira antes de fazer outra.",
    check: "Conferir a venda",
    sold: "Esta coleta já está em uma venda. A conta acima serve só para comparar.",
    see: "Ver a venda",
    noOffer: "O preço de referência não fecha venda. Escolha a oferta de um comprador.",
    offer: (letter: string) => `Oferta ${letter}`,
    sell: (letter: string) => `Vender pela oferta ${letter}`,
  },
  {
    title: "Sell with this calculation",
    unsure: "A sale is still not confirmed",
    unsureWhy: "The system did not say whether it was saved. Check before making another one.",
    check: "Check the sale",
    sold: "This milk pickup is already in a sale. The calculation above is only for comparing.",
    see: "See the sale",
    noOffer: "The reference price does not close a sale. Choose an offer from a buyer.",
    offer: (letter) => `Offer ${letter}`,
    sell: (letter) => `Sell with offer ${letter}`,
  },
  {
    title: "Vender con este cálculo",
    unsure: "Una venta aún está sin confirmación",
    unsureWhy: "El sistema no dijo si se guardó. Revise antes de hacer otra.",
    check: "Revisar la venta",
    sold: "Esta recolección ya está en una venta. El cálculo de arriba sirve solo para comparar.",
    see: "Ver la venta",
    noOffer: "El precio de referencia no cierra una venta. Elija la oferta de un comprador.",
    offer: (letter) => `Oferta ${letter}`,
    sell: (letter) => `Vender con la oferta ${letter}`,
  },
);

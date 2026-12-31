import { texts } from "./language.js";

export const words = texts(
  {
    title: "Vendas",
    refresh: "Atualizar",
    loading: "Buscando as vendas…",
    busy: "Buscando…",
    total: (total: string, one: boolean) => `${total} ${one ? "venda" : "vendas"}`,
    /** Enquanto há outra parte, a conta é só do que está na tela. */
    showing: (total: string, one: boolean) => `Mostrando ${total} ${one ? "venda" : "vendas"}`,
    failed: "Não foi possível abrir as vendas",
    empty: "Nenhuma venda confirmada ainda",
    emptyHint:
      "A venda começa na simulação. Escolha um lote, veja quanto cada oferta deixa e confirme a que quiser.",
    chooseLot: "Escolher um lote para simular",
    pickup: "coleta de leite",
    net: (amount: string) => `Líquido estimado: ${amount}`,
  },
  {
    title: "Sales",
    refresh: "Refresh",
    loading: "Loading the sales…",
    busy: "Loading…",
    total: (total, one) => `${total} ${one ? "sale" : "sales"}`,
    showing: (total, one) => `Showing ${total} ${one ? "sale" : "sales"}`,
    failed: "Could not open the sales",
    empty: "No confirmed sales yet",
    emptyHint:
      "A sale starts in the simulation. Choose a lot, see how much each offer leaves and confirm the one you want.",
    chooseLot: "Choose a lot to simulate",
    pickup: "milk pickup",
    net: (amount) => `Estimated net: ${amount}`,
  },
  {
    title: "Ventas",
    refresh: "Actualizar",
    loading: "Buscando las ventas…",
    busy: "Buscando…",
    total: (total, one) => `${total} ${one ? "venta" : "ventas"}`,
    showing: (total, one) => `Mostrando ${total} ${one ? "venta" : "ventas"}`,
    failed: "No se pudieron abrir las ventas",
    empty: "Aún no hay ventas confirmadas",
    emptyHint:
      "La venta empieza en la simulación. Elija un lote, vea cuánto deja cada oferta y confirme la que quiera.",
    chooseLot: "Elegir un lote para simular",
    pickup: "recolección de leche",
    net: (amount) => `Neto estimado: ${amount}`,
  },
);

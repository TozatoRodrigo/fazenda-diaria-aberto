import { texts } from "./language.js";
import type { Product } from "./quotes-api.js";

export const words = texts(
  {
    /** O que cada página publica. */
    sources: { conilon: "Café conilon", beef: "Boi, por arroba", all: "Café, gado e leite" },
    saved: { offer: "Oferta guardada", reference: "Referência guardada" },
    title: "Preços e ofertas",
    newOffer: "Nova oferta",
    newReference: "Nova referência",
    filters: "Filtros",
    query: "Consulta",
    from: "De",
    to: "Até",
    product: "Produto",
    all: "Todos",
    buyer: "Comprador",
    buyerHint: "O apelido inteiro, como foi guardado. Vazio traz todos.",
    search: "Buscar",
    searching: "Buscando…",
    clear: "Limpar filtros",
    noMatch: "Nenhum preço com estes filtros",
    noMatchWhy: "Confira o apelido inteiro do comprador, o produto e as datas.",
    none: "Ainda não há preços guardados",
    noneOn: (day: string) =>
      `De ${day}. Copie um preço publicado em Nova referência ou guarde a proposta de um comprador em Nova oferta.`,
    noneFrom: (from: string, to: string) =>
      `De ${from} a ${to}. Copie um preço publicado em Nova referência ou guarde a proposta de um comprador em Nova oferta.`,
    noMore: "Não foi possível mostrar mais",
    again: "Tentar de novo",
    more: "Mostrar mais",
    status: {
      loading: "Buscando os preços…",
      on: (day: string) => `de ${day}`,
      between: (from: string, to: string) => `de ${from} a ${to}`,
      nothing: (when: string) => `Nenhum preço, ${when}.`,
      all: (total: string, one: boolean, when: string) =>
        one ? `${total} preço, ${when}.` : `${total} preços, ${when}.`,
      some: (total: string, one: boolean, when: string) =>
        one ? `Mostrando ${total} preço, ${when}.` : `Mostrando ${total} preços, ${when}.`,
      only: { coffee: "Só café.", beef: "Só gado.", milk: "Só leite." } satisfies Record<
        Product,
        string
      >,
      onlyBuyer: (buyer: string) => `Só do comprador ${buyer}.`,
      more: "Há mais.",
    },
    refused: "O sistema não aceitou esta consulta",
    refusedWhy: "Confira as datas e o comprador nos filtros e busque de novo.",
    earlier: (at: string) => `Preços da consulta anterior, ${at}`,
    failed: "Não foi possível buscar",
    references: {
      title: "Referências",
      about: "Preço publicado, sem comprador. Abra a página, veja o preço e copie à mão.",
      none: "Sem referência",
      ofOne: "Com um comprador na consulta, aparecem só as ofertas.",
      later: "Nenhuma entre os preços que estão na tela. Há mais para mostrar.",
      copy: "Copie um preço em Nova referência. As ofertas continuam abaixo.",
      noneToday: "Nenhuma referência vale hoje",
    },
    offers: {
      title: "Ofertas",
      about: "Proposta de um comprador, com o apelido dele.",
      none: "Nenhuma nesta consulta.",
      noneToday: "Nenhuma oferta vale hoje",
    },
    notToday: "Não valem hoje",
    states: {
      valid: "Valendo",
      expired: "Vencida",
      future: "Ainda não vale",
      unverified: "Sem validade conferida",
    },
    per: (unit: string) => `por ${unit}`,
    fresh: "Guardada agora",
    previous: (day: string) => (
      <>
        <strong>Preço anterior</strong>, de {day}.
      </>
    ),
    priceOf: (day: string) => `Preço de ${day}.`,
    until: (day: string) => `Vale até ${day}.`,
    wasUntil: (day: string) => `Valeu até ${day}.`,
    notPriceOfToday: "Não serve como preço de hoje.",
    readAt: (day: string, hour: string) => `Consulta em ${day}, ${hour}.`,
    /** O resto da frase é só para o leitor de tela saber de quem são as condições. */
    termsOfOffer: (buyer: string) => (
      <>
        Condições<span className="unseen"> da oferta de {buyer}</span>
      </>
    ),
    termsOfReference: (category: string) => (
      <>
        Condições<span className="unseen"> da referência {category}</span>
      </>
    ),
    terms: {
      conditions: "Condições de qualidade",
      quality: "Qualidade do lote",
      noQuality: "Não informada",
      market: "Praça",
      source: "Origem",
      payment: "Pagamento",
      installment: (share: string, day: string) => `${share} em ${day}`,
      freight: "Frete",
      commission: "Comissão",
      ofSale: (rate: string) => `${rate} da venda`,
      bonus: "Bônus",
      noBonus: "Não tem ou já está no preço",
      included: "Já incluído no preço",
      none: "Não tem",
      extra: (value: string) => `Por fora, ${value}`,
      unknown: "Não informado",
    },
  },
  {
    sources: {
      conilon: "Conilon coffee",
      beef: "Cattle, per arroba (15\u00a0kg carcass weight)",
      all: "Coffee, cattle and milk",
    },
    saved: { offer: "Offer saved", reference: "Reference price saved" },
    title: "Prices and offers",
    newOffer: "New offer",
    newReference: "New reference price",
    filters: "Filters",
    query: "Search",
    from: "From",
    to: "To",
    product: "Product",
    all: "All",
    buyer: "Buyer",
    buyerHint: "The full nickname, as it was saved. Leave it empty to get all of them.",
    search: "Search",
    searching: "Loading…",
    clear: "Clear filters",
    noMatch: "No prices with these filters",
    noMatchWhy: "Check the buyer's full nickname, the product and the dates.",
    none: "No prices saved yet",
    noneOn: (day) =>
      `For ${day}. Copy a published price in New reference price or save a buyer's proposal in New offer.`,
    noneFrom: (from, to) =>
      `From ${from} to ${to}. Copy a published price in New reference price or save a buyer's proposal in New offer.`,
    noMore: "Could not show more",
    again: "Try again",
    more: "Show more",
    status: {
      loading: "Loading the prices…",
      on: (day) => `for ${day}`,
      between: (from, to) => `from ${from} to ${to}`,
      nothing: (when) => `No prices, ${when}.`,
      all: (total, one, when) => (one ? `${total} price, ${when}.` : `${total} prices, ${when}.`),
      some: (total, one, when) =>
        one ? `Showing ${total} price, ${when}.` : `Showing ${total} prices, ${when}.`,
      only: { coffee: "Coffee only.", beef: "Cattle only.", milk: "Milk only." },
      onlyBuyer: (buyer) => `Only from buyer ${buyer}.`,
      more: "There are more.",
    },
    refused: "The system did not accept this search",
    refusedWhy: "Check the dates and the buyer in the filters and search again.",
    earlier: (at) => `Prices from the previous search, ${at}`,
    failed: "Could not search",
    references: {
      title: "Reference prices",
      about: "Published price, with no buyer. Open the page, see the price and copy it by hand.",
      none: "No reference price",
      ofOne: "With a buyer in the search, only offers appear.",
      later: "None among the prices on the screen. There are more to show.",
      copy: "Copy a price in New reference price. The offers are still below.",
      noneToday: "No reference price is valid today",
    },
    offers: {
      title: "Offers",
      about: "Proposal from a buyer, with their nickname.",
      none: "None in this search.",
      noneToday: "No offer is valid today",
    },
    notToday: "Not valid today",
    states: {
      valid: "Valid now",
      expired: "Expired",
      future: "Not valid yet",
      unverified: "Validity not checked",
    },
    per: (unit) => `per ${unit}`,
    fresh: "Just saved",
    previous: (day) => (
      <>
        <strong>Previous price</strong>, from {day}.
      </>
    ),
    priceOf: (day) => `Price from ${day}.`,
    until: (day) => `Valid until ${day}.`,
    wasUntil: (day) => `It was valid until ${day}.`,
    notPriceOfToday: "It does not count as today's price.",
    readAt: (day, hour) => `Checked on ${day}, ${hour}.`,
    termsOfOffer: (buyer) => (
      <>
        Terms<span className="unseen"> of the offer from {buyer}</span>
      </>
    ),
    termsOfReference: (category) => (
      <>
        Terms<span className="unseen"> of the reference price {category}</span>
      </>
    ),
    terms: {
      conditions: "Quality terms",
      quality: "Lot quality",
      noQuality: "Not provided",
      market: "Market location",
      source: "Source",
      payment: "Payment",
      installment: (share, day) => `${share} on ${day}`,
      freight: "Freight",
      commission: "Commission",
      ofSale: (rate) => `${rate} of the sale`,
      bonus: "Bonus",
      noBonus: "None, or already in the price",
      included: "Already included in the price",
      none: "None",
      extra: (value) => `Charged separately, ${value}`,
      unknown: "Not provided",
    },
  },
  {
    sources: {
      conilon: "Café conilon",
      beef: "Ganado, por arroba (15\u00a0kg de canal)",
      all: "Café, ganado y leche",
    },
    saved: { offer: "Oferta guardada", reference: "Precio de referencia guardado" },
    title: "Precios y ofertas",
    newOffer: "Nueva oferta",
    newReference: "Nuevo precio de referencia",
    filters: "Filtros",
    query: "Consulta",
    from: "Desde",
    to: "Hasta",
    product: "Producto",
    all: "Todos",
    buyer: "Comprador",
    buyerHint: "El apodo completo, como se guardó. Vacío trae todos.",
    search: "Buscar",
    searching: "Buscando…",
    clear: "Limpiar filtros",
    noMatch: "Ningún precio con estos filtros",
    noMatchWhy: "Revise el apodo completo del comprador, el producto y las fechas.",
    none: "Aún no hay precios guardados",
    noneOn: (day) =>
      `Del ${day}. Copie un precio publicado en Nuevo precio de referencia o guarde la propuesta de un comprador en Nueva oferta.`,
    noneFrom: (from, to) =>
      `Del ${from} al ${to}. Copie un precio publicado en Nuevo precio de referencia o guarde la propuesta de un comprador en Nueva oferta.`,
    noMore: "No se pudo mostrar más",
    again: "Intentar de nuevo",
    more: "Mostrar más",
    status: {
      loading: "Buscando los precios…",
      on: (day) => `del ${day}`,
      between: (from, to) => `del ${from} al ${to}`,
      nothing: (when) => `Ningún precio, ${when}.`,
      all: (total, one, when) => (one ? `${total} precio, ${when}.` : `${total} precios, ${when}.`),
      some: (total, one, when) =>
        one ? `Mostrando ${total} precio, ${when}.` : `Mostrando ${total} precios, ${when}.`,
      only: { coffee: "Solo café.", beef: "Solo ganado.", milk: "Solo leche." },
      onlyBuyer: (buyer) => `Solo del comprador ${buyer}.`,
      more: "Hay más.",
    },
    refused: "El sistema no aceptó esta consulta",
    refusedWhy: "Revise las fechas y el comprador en los filtros y busque de nuevo.",
    earlier: (at) => `Precios de la consulta anterior, ${at}`,
    failed: "No se pudo buscar",
    references: {
      title: "Precios de referencia",
      about: "Precio publicado, sin comprador. Abra la página, vea el precio y cópielo a mano.",
      none: "Sin precio de referencia",
      ofOne: "Con un comprador en la consulta, aparecen solo las ofertas.",
      later: "Ninguno entre los precios que están en la pantalla. Hay más para mostrar.",
      copy: "Copie un precio en Nuevo precio de referencia. Las ofertas siguen abajo.",
      noneToday: "Ningún precio de referencia vale hoy",
    },
    offers: {
      title: "Ofertas",
      about: "Propuesta de un comprador, con su apodo.",
      none: "Ninguna en esta consulta.",
      noneToday: "Ninguna oferta vale hoy",
    },
    notToday: "No valen hoy",
    states: {
      valid: "Vale ahora",
      expired: "Ya venció",
      future: "Aún no vale",
      unverified: "Validez sin revisar",
    },
    per: (unit) => `por ${unit}`,
    fresh: "Se guardó ahora",
    previous: (day) => (
      <>
        <strong>Precio anterior</strong>, del {day}.
      </>
    ),
    priceOf: (day) => `Precio del ${day}.`,
    until: (day) => `Vale hasta el ${day}.`,
    wasUntil: (day) => `Valió hasta el ${day}.`,
    notPriceOfToday: "No sirve como precio de hoy.",
    readAt: (day, hour) => `Consulta del ${day}, ${hour}.`,
    termsOfOffer: (buyer) => (
      <>
        Condiciones<span className="unseen"> de la oferta de {buyer}</span>
      </>
    ),
    termsOfReference: (category) => (
      <>
        Condiciones<span className="unseen"> del precio de referencia {category}</span>
      </>
    ),
    terms: {
      conditions: "Condiciones de calidad",
      quality: "Calidad del lote",
      noQuality: "No informada",
      market: "Plaza",
      source: "Origen",
      payment: "Pago",
      installment: (share, day) => `${share} el ${day}`,
      freight: "Flete",
      commission: "Comisión",
      ofSale: (rate) => `${rate} de la venta`,
      bonus: "Bonificación",
      noBonus: "No tiene o ya está en el precio",
      included: "Ya incluido en el precio",
      none: "No tiene",
      extra: (value) => `Aparte, ${value}`,
      unknown: "No informado",
    },
  },
);

import { texts } from "./language.js";

export const words = texts(
  {
    title: "Entregas",
    left: (quantity: string) => `Falta entregar: ${quantity}.`,
    noneLeft: "Não falta entregar mais nada.",
    collected:
      "Este leite saiu do tanque na coleta. Não há entrega para registrar. Litros em discussão se resolvem no aceite da coleta.",
    /** Por que a venda não recebe entrega, e o caminho se o comprador quer mais. */
    delivered:
      "Tudo o que foi combinado já foi entregue. Se o comprador quer mais, faça uma venda nova.",
    cancellation:
      "Esta venda foi cancelada e não tem o que entregar. Se o comprador voltar, faça uma venda nova.",
    closure:
      "O restante foi encerrado. Esta venda não recebe mais entregas. Se o comprador voltar, faça uma venda nova.",
    simulate: "Simular venda nova",
    mistyped: "Lançou a quantidade errada?",
    final: "Entrega guardada não se corrige nem se desfaz.",
    closed: "Lançou a mais antes de encerrar",
    closedHow: (delivered: string) =>
      `Ajuste o lote para mais com o que não saiu. A venda continua com ${delivered} entregues.`,
    adjust: "Ajustar o lote",
    less: "Lançou a menos",
    lessHow: "Registre outra entrega com o que faltou.",
    more: "Lançou a mais, e a venda continua",
    moreHow:
      "Não ajuste o lote agora: o que está livre para vender já está certo. Quando o resto sair, registre só o que a venda ainda aceita, e a conta fecha.",
    withdrew: "Lançou a mais, e o comprador desistiu do resto",
    withdrewHow: "Primeiro encerre o restante. Só depois ajuste o lote para mais.",
  },
  {
    title: "Deliveries",
    left: (quantity) => `Left to deliver: ${quantity}.`,
    noneLeft: "Nothing left to deliver.",
    collected:
      "This milk left the bulk tank in the milk pickup. There is no delivery to record. Liters in dispute are resolved in the milk pickup, with the accepted liters.",
    delivered:
      "Everything that was agreed has been delivered. If the buyer wants more, make a new sale.",
    cancellation:
      "This sale was canceled and has nothing to deliver. If the buyer comes back, make a new sale.",
    closure:
      "The rest was closed out. This sale does not take any more deliveries. If the buyer comes back, make a new sale.",
    simulate: "Simulate new sale",
    mistyped: "Recorded the wrong quantity?",
    final: "A saved delivery cannot be corrected or undone.",
    closed: "Recorded too much before closing out",
    closedHow: (delivered) =>
      `Adjust the lot up by what did not go out. The sale still shows ${delivered} delivered.`,
    adjust: "Adjust the lot",
    less: "Recorded too little",
    lessHow: "Record another delivery with what was missing.",
    more: "Recorded too much, and the sale goes on",
    moreHow:
      "Do not adjust the lot now: what is available to sell is already right. When the rest goes out, record only what the sale still accepts, and the numbers will match.",
    withdrew: "Recorded too much, and the buyer gave up the rest",
    withdrewHow: "Close out the rest first. Only then adjust the lot up.",
  },
  {
    title: "Entregas",
    left: (quantity) => `Falta entregar: ${quantity}.`,
    noneLeft: "No falta entregar nada más.",
    collected:
      "Esta leche salió del tanque en la recolección. No hay entrega que registrar. Los litros en disputa se resuelven en la recolección, con los litros aceptados.",
    delivered: "Todo lo acordado ya se entregó. Si el comprador quiere más, haga una venta nueva.",
    cancellation:
      "Esta venta fue cancelada y no tiene nada que entregar. Si el comprador vuelve, haga una venta nueva.",
    closure:
      "El resto se cerró. Esta venta no recibe más entregas. Si el comprador vuelve, haga una venta nueva.",
    simulate: "Simular venta nueva",
    mistyped: "¿Registró la cantidad equivocada?",
    final: "Una entrega guardada no se corrige ni se deshace.",
    closed: "Registró de más antes de cerrar",
    closedHow: (delivered) =>
      `Ajuste el lote hacia arriba con lo que no salió. La cantidad entregada de la venta sigue siendo ${delivered}.`,
    adjust: "Ajustar el lote",
    less: "Registró de menos",
    lessHow: "Registre otra entrega con lo que faltó.",
    more: "Registró de más, y la venta sigue",
    moreHow:
      "No ajuste el lote ahora: lo que está libre para vender ya es correcto. Cuando salga el resto, registre solo lo que la venta aún acepta, y la cuenta cierra.",
    withdrew: "Registró de más, y el comprador desistió del resto",
    withdrewHow: "Primero cierre el resto. Solo después ajuste el lote hacia arriba.",
  },
);

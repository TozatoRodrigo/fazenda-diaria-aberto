import { texts } from "./language.js";

export const words = texts(
  {
    title: "O que já saiu",
    moved:
      "A venda mudou enquanto a lista era lida. Ela recomeçou do início, com os números de agora.",
    loading: "Buscando as entregas…",
    failed: "Não foi possível abrir as entregas",
    none: "Nenhuma entrega registrada ainda.",
    carcass: (kg: string) => `Peso de carcaça: ${kg}`,
    accepted: (litres: string) => `Aceito pelo laticínio: ${litres}`,
    left: (quantity: string) => `Faltava entregar depois dela: ${quantity}`,
    /** De onde a entrega veio e quando chegou ao sistema. */
    fromCollection: (day: string, hour: string) =>
      `A partir da coleta do tanque. Guardada em ${day}, ${hour}.`,
    fromExit: (day: string, hour: string) =>
      `A partir de uma saída anotada. Guardada em ${day}, ${hour}.`,
    fromSale: (day: string, hour: string) =>
      `Registrada direto na venda. Guardada em ${day}, ${hour}.`,
    distinct: (alias: string, day: string, hour: string) =>
      `Saídas distintas. Confirmação de ${alias} em ${day}, ${hour}.`,
    seeCollection: "Ver a coleta",
    seeEntry: "Ver o registro",
    checking: "Conferindo a diferença do aceite…",
    unread: "Não deu para conferir se há litros em discussão. Abra a coleta para ver.",
    disputed: (litres: string) => `Em discussão: ${litres}`,
  },
  {
    title: "What has already gone out",
    moved:
      "The sale changed while the list was being read. The list started over, with the current numbers.",
    loading: "Loading the deliveries…",
    failed: "Could not open the deliveries",
    none: "No delivery recorded yet.",
    carcass: (kg) => `Carcass weight: ${kg}`,
    accepted: (litres) => `Accepted by the milk plant: ${litres}`,
    left: (quantity) => `Left to deliver after it: ${quantity}`,
    fromCollection: (day, hour) => `From the bulk tank milk pickup. Saved on ${day}, ${hour}.`,
    fromExit: (day, hour) => `From a recorded exit. Saved on ${day}, ${hour}.`,
    fromSale: (day, hour) => `Recorded directly in the sale. Saved on ${day}, ${hour}.`,
    distinct: (alias, day, hour) => `Different exits. Confirmed by ${alias} on ${day}, ${hour}.`,
    seeCollection: "See the milk pickup",
    seeEntry: "See the record",
    checking: "Checking the difference in the accepted liters…",
    unread: "Could not check whether there are liters in dispute. Open the milk pickup to see.",
    disputed: (litres) => `In dispute: ${litres}`,
  },
  {
    title: "Lo que ya salió",
    moved:
      "La venta cambió mientras se leía la lista. La lista empezó de nuevo, con los números de ahora.",
    loading: "Buscando las entregas…",
    failed: "No se pudieron abrir las entregas",
    none: "Aún no hay entregas registradas.",
    carcass: (kg) => `Peso en canal: ${kg}`,
    accepted: (litres) => `Aceptado por la planta: ${litres}`,
    left: (quantity) => `Faltaba entregar después de ella: ${quantity}`,
    fromCollection: (day, hour) =>
      `A partir de la recolección del tanque. Guardada el ${day}, ${hour}.`,
    fromExit: (day, hour) => `A partir de una salida anotada. Guardada el ${day}, ${hour}.`,
    fromSale: (day, hour) => `Registrada directamente en la venta. Guardada el ${day}, ${hour}.`,
    distinct: (alias, day, hour) =>
      `Salidas distintas. Confirmación de ${alias} el ${day}, ${hour}.`,
    seeCollection: "Ver la recolección",
    seeEntry: "Ver el registro",
    checking: "Revisando la diferencia en los litros aceptados…",
    unread: "No se pudo revisar si hay litros en disputa. Abra la recolección para verlo.",
    disputed: (litres) => `En disputa: ${litres}`,
  },
);

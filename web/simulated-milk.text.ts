import { texts } from "./language.js";

export const words = texts(
  {
    quantity: {
      label: "Quantos litros",
      wrong: "Escreva quantos litros, maior que zero, como 20 ou 20,5.",
    },
    reserved: "reservados",
    free: "livres",
    reference:
      "É só o preço vezes os litros. Não é uma oferta e ainda não tem bônus nem descontos.",
    estimate: "Estimativa",
    settled:
      "É só o preço vezes os litros aceitos. Não é uma oferta e ainda não tem bônus nem descontos.",
    accepted: (litres: string) => `${litres} aceitos`,
    notAccepted: "litros ainda sem aceite",
    nowNone: "Ela ainda está sem aceite.",
    now: (litres: string) => `Agora são ${litres} aceitos.`,
    changed: "A coleta ou um preço mudou",
    pickupChanged: "Esta coleta mudou",
    acceptedChanged: "O aceite desta coleta mudou",
  },
  {
    quantity: {
      label: "How many liters",
      wrong: "Enter how many liters, more than zero, such as 20 or 20.5.",
    },
    reserved: "reserved",
    free: "available",
    reference:
      "It is only the price times the liters. It is not an offer and has no bonus or deductions yet.",
    estimate: "Estimate",
    settled:
      "It is only the price times the accepted liters. It is not an offer and has no bonus or deductions yet.",
    accepted: (litres) => `${litres} accepted`,
    notAccepted: "liters not accepted yet",
    nowNone: "It has not been accepted yet.",
    now: (litres) => `It is now ${litres} accepted.`,
    changed: "The milk pickup or a price changed",
    pickupChanged: "This milk pickup changed",
    acceptedChanged: "The accepted liters of this milk pickup changed",
  },
  {
    quantity: {
      label: "Cuántos litros",
      wrong: "Escriba cuántos litros, más que cero, como 20 o 20,5.",
    },
    reserved: "reservados",
    free: "libres",
    reference:
      "Es solo el precio por los litros. No es una oferta y aún no tiene bonificación ni descuentos.",
    estimate: "Estimación",
    settled:
      "Es solo el precio por los litros aceptados. No es una oferta y aún no tiene bonificación ni descuentos.",
    accepted: (litres) => `${litres} aceptados`,
    notAccepted: "litros aún sin aceptar",
    nowNone: "Aún está sin aceptar.",
    now: (litres) => `Ahora son ${litres} aceptados.`,
    changed: "La recolección o un precio cambió",
    pickupChanged: "Esta recolección cambió",
    acceptedChanged: "Los litros aceptados de esta recolección cambiaron",
  },
);

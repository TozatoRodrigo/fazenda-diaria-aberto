import { texts } from "./language.js";

export const words = texts(
  {
    quantity: {
      label: "Quantas sacas",
      wrong: "Escreva quantas sacas, maior que zero, como 80 ou 40,5.",
    },
    reserved: "reservadas",
    free: "livres",
    reference: "É só o preço vezes as sacas. Não é uma oferta e ainda não tem descontos.",
  },
  {
    quantity: {
      label: "How many bags",
      wrong: "Enter how many bags, more than zero, such as 80 or 40.5.",
    },
    reserved: "reserved",
    free: "available",
    reference: "It is only the price times the bags. It is not an offer and has no deductions yet.",
  },
  {
    quantity: {
      label: "Cuántos sacos",
      wrong: "Escriba cuántos sacos, más que cero, como 80 o 40,5.",
    },
    reserved: "reservados",
    free: "libres",
    reference: "Es solo el precio por los sacos. No es una oferta y aún no tiene descuentos.",
  },
);

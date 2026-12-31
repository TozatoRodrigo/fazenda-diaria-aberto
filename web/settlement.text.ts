import { texts } from "./language.js";

export const words = texts(
  {
    back: "Voltar à coleta",
    title: "Simular acerto",
    collectionOf: (day: string) => `Coleta de ${day}`,
    opening: "Abrindo a coleta e os preços…",
    unopened: "Não foi possível abrir a coleta",

    taken: (litres: string) => `${litres} retirados`,
    unaccepted: "Sem aceite",
    accepted: (litres: string) => `${litres} aceitos`,
    missing: "Falta o aceite do laticínio",
    missingWhy: "A conta fica em aberto até lá. O que saiu do tanque não vale como aceito.",
    accept: "Informar o aceite",
  },
  {
    back: "Back to the milk pickup",
    title: "Simulate settlement",
    collectionOf: (day) => `Milk pickup on ${day}`,
    opening: "Opening the milk pickup and the prices…",
    unopened: "Could not open the milk pickup",

    taken: (litres) => `${litres} taken out`,
    unaccepted: "Not accepted yet",
    accepted: (litres) => `${litres} accepted`,
    missing: "What the milk plant accepted is still missing",
    missingWhy:
      "The calculation stays incomplete until then. What left the bulk tank does not count as accepted.",
    accept: "Enter the accepted liters",
  },
  {
    back: "Volver a la recolección",
    title: "Simular liquidación",
    collectionOf: (day) => `Recolección del ${day}`,
    opening: "Abriendo la recolección y los precios…",
    unopened: "No se pudo abrir la recolección",

    taken: (litres) => `Salida: ${litres}`,
    unaccepted: "Aún sin aceptar",
    accepted: (litres) => `${litres} aceptados`,
    missing: "Falta lo aceptado por la planta",
    missingWhy:
      "El cálculo queda incompleto hasta entonces. Lo que salió del tanque no vale como aceptado.",
    accept: "Ingresar los litros aceptados",
  },
);

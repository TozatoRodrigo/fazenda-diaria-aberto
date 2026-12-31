import type { Device } from "./device.js";
import { texts } from "./language.js";

type Phrases = Record<Device, string>;

export const words = texts(
  {
    save: {
      computer: "Salvar no computador",
      phone: "Salvar no celular",
      tablet: "Salvar no tablet",
    } satisfies Phrases,
    savedWork: {
      computer: "Salvo no computador",
      phone: "Salvo no celular",
      tablet: "Salvo no tablet",
    } satisfies Phrases,
    savedNote: {
      computer: "Salva no computador",
      phone: "Salva no celular",
      tablet: "Salva no tablet",
    } satisfies Phrases,
  },
  {
    save: {
      computer: "Save on this computer",
      phone: "Save on this phone",
      tablet: "Save on this tablet",
    },
    savedWork: {
      computer: "Saved on this computer",
      phone: "Saved on this phone",
      tablet: "Saved on this tablet",
    },
    savedNote: {
      computer: "Saved on this computer",
      phone: "Saved on this phone",
      tablet: "Saved on this tablet",
    },
  },
  {
    save: {
      computer: "Guardar en la computadora",
      phone: "Guardar en el celular",
      tablet: "Guardar en la tableta",
    },
    savedWork: {
      computer: "Guardado en la computadora",
      phone: "Guardado en el celular",
      tablet: "Guardado en la tableta",
    },
    savedNote: {
      computer: "Guardada en la computadora",
      phone: "Guardada en el celular",
      tablet: "Guardada en la tableta",
    },
  },
);

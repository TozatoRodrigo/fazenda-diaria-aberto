import type { ReactNode } from "react";
import { texts } from "./language.js";

export const words = texts(
  {
    title: "Buscar no Diário",
    word: "Buscar por palavra",
    over: (extra: string, one: boolean, limit: string) =>
      `Passou ${extra} ${one ? "caractere" : "caracteres"} do limite de ${limit}. Encurte para buscar.`,
    symbol: "A palavra tem um símbolo que o sistema não aceita. Retire o símbolo e busque de novo.",
    day: "Data",
    search: "Buscar",
    badDay: "Esta data não existe ou está incompleta. Escreva dia, mês e ano com 4 números.",
    /** `what`: a palavra, o dia ou os dois. */
    stillShows: (what: ReactNode) => <>A lista ainda mostra {what}</>,
    stillRecent: "A lista ainda mostra as anotações recentes",
    filter: (what: ReactNode) => <>Filtro: {what}</>,
    recent: "Filtro: as anotações recentes",
    none: "Nenhuma anotação encontrada",
    tryWord: "Escreva a palavra inteira, com os acentos.",
    tryDay: "Escolha outra data.",
    tryBoth: "Escreva a palavra inteira, com os acentos. Ou busque sem a data.",
  },
  {
    title: "Search the Journal",
    word: "Search by word",
    over: (extra, one, limit) =>
      `This is ${extra} ${one ? "character" : "characters"} over the limit of ${limit}. Shorten it to search.`,
    symbol: "The word has a symbol the system does not accept. Remove the symbol and search again.",
    day: "Date",
    search: "Search",
    badDay:
      "This date does not exist or is incomplete. Enter the full date, with 4 digits for the year.",
    stillShows: (what) => <>The list still shows {what}</>,
    stillRecent: "The list still shows the recent notes",
    filter: (what) => <>Filter: {what}</>,
    recent: "Filter: recent notes",
    none: "No notes found",
    tryWord: "Type the whole word, with any accents it has.",
    tryDay: "Choose another date.",
    tryBoth: "Type the whole word, with any accents it has. Or search without the date.",
  },
  {
    title: "Buscar en el Diario",
    word: "Buscar por palabra",
    over: (extra, one, limit) =>
      `Pasó ${extra} ${one ? "carácter" : "caracteres"} del límite de ${limit}. Acorte para buscar.`,
    symbol:
      "La palabra tiene un símbolo que el sistema no acepta. Quite el símbolo y busque de nuevo.",
    day: "Fecha",
    search: "Buscar",
    badDay:
      "Esta fecha no existe o está incompleta. Escriba el día, el mes y el año con 4 números.",
    stillShows: (what) => <>La lista todavía muestra {what}</>,
    stillRecent: "La lista todavía muestra las notas recientes",
    filter: (what) => <>Filtro: {what}</>,
    recent: "Filtro: las notas recientes",
    none: "No se encontró ninguna nota",
    tryWord: "Escriba la palabra completa, con los acentos.",
    tryDay: "Elija otra fecha.",
    tryBoth: "Escriba la palabra completa, con los acentos. O busque sin la fecha.",
  },
);

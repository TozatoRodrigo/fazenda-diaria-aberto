import { useEffect, useState } from "react";
import { type Farm, isDay, type Note, type NoteFilter, type Problem, problemOf } from "./api.js";
import { countPoints } from "./note.js";
import { createStore } from "./store.js";

export type Reading<T> =
  { state: "loading" } | { state: "failed"; problem: Problem } | { state: "ready"; value: T };

/** Leitura única, com nova tentativa. */
export function createReading<T extends object>(ask: () => Promise<T>) {
  const reading = createStore<Reading<T>>({ state: "loading" });
  return {
    read: reading.read,
    subscribe: reading.subscribe,
    async load() {
      reading.put({ state: "loading" });
      const answer = await ask().catch(problemOf);
      reading.put(
        typeof answer === "string"
          ? { state: "failed", problem: answer }
          : { state: "ready", value: answer },
      );
    },
  };
}

/** Com a lista já na tela: a atualização, a parte seguinte ou outra busca. */
type Step = "refresh" | "more" | "search";

export type NoteList =
  | { state: "loading" }
  | { state: "failed"; problem: Problem }
  | {
      state: "ready";
      /** A busca que esta lista responde. A que está a caminho só entra aqui quando dá certo. */
      filter: NoteFilter;
      notes: Note[];
      total: number;
      next: string | null;
      readAt: number;
      busy: Step | null;
      failed: { what: Step; problem: Problem } | null;
    };

export const isFiltered = ({ word, day }: NoteFilter) => Boolean(word || day);
export const isSame = (one: NoteFilter, other: NoteFilter) =>
  one.word === other.word && one.day === other.day;

/**
 * Lista do Diário, das recentes ou de uma busca. Resposta que falha não apaga a última lista
 * válida, salvo por perda de acesso.
 */
export function createNoteList(farm: Pick<Farm, "search">, first: NoteFilter = {}) {
  const list = createStore<NoteList>({ state: "loading" });
  /** A última busca pedida. É ela que se repete depois de uma falha. */
  let asked = first;
  /** O pedido que vale. A resposta de um anterior chega tarde e é descartada. */
  let flight: { what: Step; filter: NoteFilter; cursor: string | undefined } | null = null;
  /** O que saiu do Diário não volta em uma resposta que já estava a caminho. */
  const gone = new Set<string>();

  async function ask(what: Step, filter: NoteFilter, cursor?: string) {
    const current = list.read();
    const before = current.state === "ready" ? { ...current, busy: null, failed: null } : null;
    const mine = { what, filter, cursor };
    asked = filter;
    flight = mine;
    list.put(before ? { ...before, busy: what } : { state: "loading" });
    const page = await farm.search(isFiltered(filter) ? 50 : 20, cursor, filter).catch(problemOf);
    if (flight !== mine) return;
    flight = null;
    if (typeof page === "string") {
      list.put(
        before && page !== "FORBIDDEN"
          ? { ...before, failed: { what, problem: page } }
          : { state: "failed", problem: page },
      );
      return;
    }
    const first = cursor && before ? before : { notes: [], readAt: Date.now() };
    const items = page.items.filter(({ id }) => !gone.has(id));
    const notes = new Map([...first.notes, ...items].map((note) => [note.id, note]));
    list.put({
      state: "ready",
      filter,
      notes: [...notes.values()],
      total: page.total - (page.items.length - items.length),
      next: page.nextCursor,
      readAt: first.readAt,
      busy: null,
      failed: null,
    });
  }

  /**
   * A anotação foi corrigida. O item muda na hora. O pedido que já tinha saído pode trazer o texto
   * de antes, e a busca por palavra pode ter outro resultado: os dois se repetem.
   */
  function corrected(note: Note) {
    const current = list.read();
    if (current.state === "ready") {
      const notes = current.notes.map((item) => (item.id === note.id ? note : item));
      list.put({ ...current, notes });
    }
    if (flight) void ask(flight.what, flight.filter, flight.cursor);
    else if (current.state === "ready" && current.filter.word) void ask("refresh", current.filter);
  }

  return {
    read: list.read,
    subscribe: list.subscribe,
    /** Relê o que está na tela. Sem lista, repete a última busca. */
    async load() {
      const current = list.read();
      if (current.state !== "ready") await ask("search", asked);
      else if (!current.busy) await ask("refresh", current.filter);
    },
    async loadMore() {
      const current = list.read();
      if (current.state === "ready" && current.next && !current.busy)
        await ask("more", current.filter, current.next);
    },
    /** Vale a última. Repetir a que já está a caminho, como no clique duplo, não pede de novo. */
    async search(filter: NoteFilter) {
      if (flight && isSame(flight.filter, filter)) return;
      const current = list.read();
      if (current.state === "ready" && isSame(current.filter, filter))
        await ask("refresh", current.filter);
      else await ask("search", filter);
    },
    /** Repete a busca que falhou, mesmo que os campos já tenham mudado. */
    searchAgain: () => ask("search", asked),
    corrected,
    /** A leitura trouxe uma versão mais nova do que a da lista: outra pessoa corrigiu. */
    follow(note: Note) {
      const current = list.read();
      if (current.state !== "ready") return;
      const item = current.notes.find(({ id }) => id === note.id);
      if (item && item.version < note.version) corrected(note);
    },
    /** A anotação foi retirada, ou este acesso deixou de alcançá-la. */
    removed(id: string) {
      gone.add(id);
      const current = list.read();
      if (current.state !== "ready") return;
      const notes = current.notes.filter((item) => item.id !== id);
      if (notes.length === current.notes.length) return;
      list.put({ ...current, notes, total: current.total - 1 });
      // Sem nenhuma à vista e com outras no servidor, a tela diria que o Diário está vazio.
      if (!notes.length && current.next && !flight) void ask("refresh", current.filter);
    },
  };
}
export type NoteListControl = ReturnType<typeof createNoteList>;

/** Limite do contrato para a palavra, em pontos de código Unicode. */
export const wordLimit = 100;

export type WrongFilter = { word?: "TOO_LONG" | "SYMBOL"; day?: "IMPOSSIBLE" };

/** O que os dois campos pedem ou o que há de errado neles. Espaço nas pontas não conta. */
export function readFilter(typed: string, day: string): NoteFilter | { wrong: WrongFilter } {
  const word = typed.trim();
  const wrong: WrongFilter = {};
  if (countPoints(word) > wordLimit) wrong.word = "TOO_LONG";
  else if (/[\0\p{Cs}]/u.test(word)) wrong.word = "SYMBOL";
  // “26” no lugar do ano vira o ano 26, que o calendário aceita.
  if (day && (!isDay(day) || day < "1900")) wrong.day = "IMPOSSIBLE";
  if (wrong.word || wrong.day) return { wrong };
  return { ...(word && { word }), ...(day && { day }) };
}

/** Cria a leitura junto com a tela e faz o primeiro pedido. */
export function useReading<C extends { load: () => Promise<void> }>(create: () => C): C {
  const [reading] = useState(create);
  useEffect(() => {
    void reading.load();
  }, [reading]);
  return reading;
}

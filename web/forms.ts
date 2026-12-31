import { createContext, useContext, useSyncExternalStore } from "react";
import type { NoteFilter, Problem, Rule, Suspicions } from "./api.js";
import { createKey } from "./note.js";
import { createStore } from "./store.js";

/** Um formulário que só o servidor grava, com a tentativa que está aberta. */
export type Held<T> = {
  fields: T;
  blank: T;
  /** A chave do envio. Nasce no primeiro e vale até dar certo. */
  key: string;
  busy: boolean;
  refusal: Problem | Rule | null;
  suspicions?: Suspicions | undefined;
  /** O servidor confirmou. Os campos só ficam à vista até a pessoa sair desta tela. */
  done: boolean;
};

export type FormControl<T> = {
  read: () => Held<T>;
  subscribe: (listener: () => void) => () => void;
  write: (part: (before: T) => T) => void;
  /** A chave deste envio, ou nada se já há um a caminho. */
  start: () => string | null;
  /** O servidor respondeu ao envio `key`. Sem recusa, está gravado. */
  settle: (key: string, refusal: Problem | Rule | null, suspicions?: Suspicions) => void;
  /** A pessoa foi para outra tela. */
  leave: () => void;
};

type Search = { typed: { word: string; day: string }; asked: NoteFilter };
const noSearch: Search = { typed: { word: "", day: "" }, asked: {} };

/** Tudo o que há nos campos, em uma linha só. */
const typed = (value: unknown): string =>
  typeof value === "object" && value !== null
    ? Object.values(value).map(typed).join("")
    : String(value ?? "").trim();
const isWritten = ({ fields, blank, done }: Held<object>) =>
  !done && typed(fields) !== typed(blank);

/**
 * O que a pessoa escreveu em telas que dependem do servidor: os formulários, cada um pelo endereço
 * dele, e a busca do Diário. Fica só na memória da aba e resiste ao bloqueio. Quando a pessoa sai ou
 * outra entra, tudo se apaga.
 */
export function createForms() {
  const all = createStore<Readonly<Record<string, Held<object>>>>({});
  const search = createStore(noSearch);
  /** O que a pessoa deixou com o envio a caminho, pela chave de cada envio. */
  const away = new Map<string, Held<object>>();

  /** O formulário de um endereço. Cada endereço tem um só, sempre com os mesmos campos. */
  function form<T extends object>(place: string, blank: T): FormControl<T> {
    const clean: Held<T> = {
      fields: blank,
      blank,
      key: "",
      busy: false,
      refusal: null,
      done: false,
    };
    const read = () => (all.read()[place] as Held<T> | undefined) ?? clean;
    const put = (held: Held<T>) => all.put({ ...all.read(), [place]: held });
    function clear() {
      const { [place]: _gone, ...others } = all.read();
      all.put(others);
    }
    return {
      read,
      subscribe: all.subscribe,
      write(part) {
        const now = read();
        put({ ...now, fields: part(now.fields), done: false });
      },
      start() {
        const now = read();
        if (now.busy) return null;
        const key = now.key || createKey();
        put({ ...now, key, busy: true, refusal: null, done: false });
        return key;
      },
      settle(key, refusal, suspicions) {
        const now = read();
        const left = away.get(key) as Held<T> | undefined;
        away.delete(key);
        if (now.key === key)
          put({
            ...now,
            key: refusal ? key : "",
            busy: false,
            refusal,
            suspicions,
            done: !refusal,
          });
        // Quem saiu antes da recusa encontra tudo de volta, se não começou outro no lugar.
        else if (left && refusal && now === clean)
          // O acesso que venceu não diz nada sobre os campos.
          put({
            ...left,
            busy: false,
            suspicions,
            refusal: refusal === "UNAUTHENTICATED" ? null : refusal,
          });
      },
      /**
       * O que está a caminho dá lugar a um formulário em branco, e o que já chegou ao servidor não
       * volta como novo. O resto espera pela pessoa.
       */
      leave() {
        const now = read();
        if (now.busy) away.set(now.key, now);
        if (now.busy || now.done || now.refusal === "KEY_CONFLICT") clear();
        // Sem resposta, ela ainda precisa saber. As outras recusas se conferem de novo ao enviar.
        else if (now.refusal && now.refusal !== "NO_ANSWER") put({ ...now, refusal: null });
      },
    };
  }

  return {
    form,
    search,
    /** Outra tela, com o acesso valendo: a busca do Diário acabou. */
    endSearch() {
      if (search.read() !== noSearch) search.put(noSearch);
    },
    subscribe: all.subscribe,
    /** O endereço do primeiro formulário com algo que só existe nesta aba. */
    pending: () => Object.entries(all.read()).find(([, held]) => isWritten(held))?.[0] ?? null,
    clear() {
      away.clear();
      all.put({});
      search.put(noSearch);
    },
  };
}
export type FormsControl = ReturnType<typeof createForms>;

export const Forms = createContext(createForms());
export const useForms = () => useContext(Forms);
/** O endereço do formulário que se perderia se a pessoa saísse agora. */
export function usePendingForm() {
  const forms = useForms();
  return useSyncExternalStore(forms.subscribe, forms.pending);
}

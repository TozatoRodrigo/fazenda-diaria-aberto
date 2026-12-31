import type { Farm } from "./api.js";
import type { Reason, Task } from "./review-api.js";
import { createStore, type Store } from "./store.js";
import type { Fields } from "./work-draft.js";

/**
 * O formulário aberto em um lançamento, só com os campos em que a pessoa mexeu. Aprovar só abre um
 * quando o tipo do lançamento pede mais dados.
 */
export type OpenTask = {
  entry: string;
  task: Task;
  fields: Fields;
  reason: Reason | null;
};
/** O que o servidor acabou de confirmar e a versão que nasceu disso. */
export type DoneTask = { entry: string; task: Task; version: number; sameDelivery?: boolean };
type Memory = { open: OpenTask | null; done: DoneTask | null };
export type MemoryControl = Store<Memory>;

const memories = new WeakMap<Farm, MemoryControl>();

/**
 * O que a conferência lembra enquanto a sessão dura, só na memória desta aba. A correção começada
 * espera a pessoa voltar de Informar saldo, e a confirmação aparece mesmo se a tela for relida.
 */
export function memoryOf(farm: Farm): MemoryControl {
  const known = memories.get(farm);
  if (known) return known;
  const memory = createStore<Memory>({ open: null, done: null });
  memories.set(farm, memory);
  return memory;
}

/** Guarda a confirmação até a pessoa ir para outra tela, e fecha o formulário que a pediu. */
export function confirm(memory: MemoryControl, done: DoneTask) {
  memory.put({ open: null, done });
  const forget = () => {
    if (memory.read().done === done) memory.put({ ...memory.read(), done: null });
  };
  addEventListener("hashchange", forget, { once: true });
}

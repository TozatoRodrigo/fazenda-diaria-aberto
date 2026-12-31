import { useSyncExternalStore } from "react";

export type Store<T> = {
  read: () => T;
  put: (value: T) => void;
  subscribe: (listener: () => void) => () => void;
};

/** Valor único que a tela acompanha. Quem grava lê sempre o atual, mesmo em dois toques seguidos. */
export function createStore<T>(value: T): Store<T> {
  const listeners = new Set<() => void>();
  return {
    read: () => value,
    put(next) {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const useStore = <T>(store: Pick<Store<T>, "read" | "subscribe">) =>
  useSyncExternalStore(store.subscribe, store.read);

import { useSyncExternalStore } from "react";

function listen(listener: () => void) {
  addEventListener("online", listener);
  addEventListener("offline", listener);
  return () => {
    removeEventListener("online", listener);
    removeEventListener("offline", listener);
  };
}

/** O aparelho tem rede. Não diz se o sistema responde. */
export const useSignal = () => useSyncExternalStore(listen, () => navigator.onLine);

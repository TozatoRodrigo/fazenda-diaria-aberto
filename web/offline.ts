let ready: Promise<boolean> | null = null;

/** Guarda o aplicativo no aparelho para abrir sem sinal. Falso quando o navegador não permite. */
export function installApp(): Promise<boolean> {
  ready ??= install()
    .catch(() => false)
    .then((done) => {
      // A próxima conferência tenta de novo.
      if (!done) ready = null;
      return done;
    });
  return ready;
}

/** O navegador apagou a guarda, e o aplicativo pode ter ido junto. A próxima conferência refaz. */
export const forgetApp = () => {
  ready = null;
};

async function install() {
  const registration = await navigator.serviceWorker.register("/worker.js");
  if (registration.active) return true;
  const worker = registration.installing ?? registration.waiting;
  if (!worker) return false;
  return new Promise<boolean>((resolve) => {
    const follow = () => {
      if (worker.state === "activated") resolve(true);
      if (worker.state === "redundant") resolve(false);
    };
    worker.addEventListener("statechange", follow);
    follow();
  });
}

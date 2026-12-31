import { useState } from "react";
import { words } from "./no-signal.text.js";
import { focusTitle, Icon, Title } from "./parts.js";
import type { AccessControl } from "./session.js";

/**
 * Tela que só existe com o servidor. Quem abriu com a frase ou ficou sem sinal tem só o que está no
 * aparelho.
 */
export function NoSignal({ access, screen }: NoSignalProps) {
  const [answer, setAnswer] = useState<"asking" | "signin" | "signal" | null>(null);
  async function retry() {
    if (answer === "asking") return;
    setAnswer("asking");
    const next = await access.reconnect();
    // Com a sessão aceita, a tela pedida já tomou o lugar desta.
    if (typeof next === "string") setAnswer(next);
  }
  const t = words();
  const { title, back } = t.screens[screen];
  return (
    <main className="content">
      <div className="notice wait">
        <span className="badge">
          <Icon name="offline" />
        </span>
        <div>
          <Title>{title}</Title>
          <p>{t.kept}</p>
          <p role="status">
            {answer === "asking" && t.asking}
            {answer === "signin" && back}
            {answer === "signal" && t.silent}
          </p>
        </div>
        <div className="actions">
          <a className="button primary" href="#/registros">
            {t.toRecords}
          </a>
          {answer === "signin" ? (
            <button type="button" onClick={() => access.askPassword("none")}>
              {t.enter}
            </button>
          ) : (
            <button type="button" aria-disabled={answer === "asking"} onClick={retry}>
              {t.retry}
            </button>
          )}
        </div>
      </div>
    </main>
  );
}

/** O mesmo aviso dentro de uma tela que já abriu, com a sessão aceita e o aparelho sem rede. */
export const NeedsSignal = ({ title, retry }: { title: string; retry: () => void }) => (
  <div className="notice wait">
    <span className="badge">
      <Icon name="offline" />
    </span>
    <div role="alert">
      <p className="strong">{title}</p>
      <p>{words().kept}</p>
    </div>
    <div className="actions">
      <a className="button primary" href="#/registros">
        {words().toRecords}
      </a>
      <button
        type="button"
        onClick={() => {
          focusTitle();
          retry();
        }}
      >
        {words().retry}
      </button>
    </div>
  </div>
);
type NoSignalProps = {
  access: AccessControl;
  screen: keyof ReturnType<typeof words>["screens"];
};

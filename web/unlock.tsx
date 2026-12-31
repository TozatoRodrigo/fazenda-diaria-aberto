import { type FormEvent, useRef, useState } from "react";
import type { Denial } from "./attempts.js";
import { Entry, PhraseField } from "./entry.js";
import { Field } from "./form.js";
import { Icon, Title, Waiting } from "./parts.js";
import type { AccessControl, Reason } from "./session.js";
import { words } from "./unlock.text.js";

export type Trouble = "BLANK" | Denial | "FAILED";

/** Uma tentativa por vez. A mensagem anterior some antes de a próxima aparecer. */
function useUnlock(open: (form: FormData) => Promise<Denial | null>) {
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    const form = new FormData(event.currentTarget);
    setTrouble(null);
    if (!String(form.get("phrase")).trim()) {
      setTrouble("BLANK");
      event.currentTarget.querySelector<HTMLInputElement>("#phrase")?.focus();
      return;
    }
    running.current = true;
    setBusy(true);
    setTrouble(await open(form).catch(() => "FAILED" as const));
    running.current = false;
    setBusy(false);
  }
  return { trouble, busy, submit };
}

/** Abre com a frase o que a pessoa guardou aqui. Antes disso, a tela não diz nada sobre pendências. */
export function OpenOffline({ reason, open, back }: OpenOfflineProps) {
  const { trouble, busy, submit } = useUnlock((form) =>
    open(String(form.get("alias")), String(form.get("phrase"))),
  );
  const t = words();
  return (
    <Entry onSubmit={submit}>
      <Title>{t.title}</Title>
      {reason === "idle" && (
        <p className="callout" role="status">
          {t.idle}
        </p>
      )}
      <p>{t.about}</p>
      <Field
        id="alias"
        label={t.alias}
        hint={t.aliasHint}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
      />
      <PhraseField id="phrase" error={trouble === "BLANK" && t.troubles.BLANK} />
      {trouble && trouble !== "BLANK" && (
        <p className="error" role="alert">
          <Icon name="alert" />
          {trouble === "WRONG" ? t.wrongPair : t.troubles[trouble]}
        </p>
      )}
      <button type="submit" className="primary" aria-disabled={busy}>
        {busy ? t.opening : t.open}
      </button>
      <Waiting>{busy && t.opening}</Waiting>
      <button type="button" onClick={back.go}>
        {back.label}
      </button>
    </Entry>
  );
}
type OpenOfflineProps = {
  reason: Reason;
  open: AccessControl["open"];
  back: { label: string; go: () => void };
};

/** Pede só a frase, para quem já está na própria conta. */
export function PhraseForm({ title, text, unlock }: PhraseFormProps) {
  const { trouble, busy, submit } = useUnlock((form) => unlock(String(form.get("phrase"))));
  const t = words();
  return (
    <form className="notice wait unlock" noValidate onSubmit={submit}>
      <span className="badge">
        <Icon name="lock" />
      </span>
      <div>
        <p className="strong">{title}</p>
        <p>{text}</p>
      </div>
      <PhraseField id="phrase" error={trouble !== null && t.troubles[trouble]} />
      <button type="submit" className="primary" aria-disabled={busy}>
        {busy ? t.opening : t.open}
      </button>
      <Waiting>{busy && t.opening}</Waiting>
    </form>
  );
}
type PhraseFormProps = {
  title: string;
  text: string;
  unlock: (phrase: string) => Promise<Denial | null>;
};

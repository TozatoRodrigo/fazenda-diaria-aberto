import { type FormEvent, useRef, useState } from "react";
import { type Problem, problemOf } from "./api.js";
import type { DraftControl } from "./draft.js";
import { Entry } from "./entry.js";
import { Field } from "./form.js";
import { usePendingForm } from "./forms.js";
import { Icon, Title, Waiting } from "./parts.js";
import type { QueueControl } from "./queue.js";
import { type Kept, stillHere } from "./sendable.js";
import type { AccessControl, Reason } from "./session.js";
import { words } from "./sign-in.text.js";
import { useStore } from "./store.js";
import { pendingOf, type WorkDrafts } from "./work-draft.js";

type Missing = "identifier" | "password";

export function SignIn(props: SignInProps) {
  const { reason, pending, enter, leaving, draft, works, queue, offline } = props;
  const { lost } = useStore(queue);
  const text = useStore(draft).text.trim() !== "" || lost.length > 0;
  const work = pendingOf(useStore(works)) !== null;
  const form = usePendingForm() !== null;
  /** Quem saiu mandou apagar. Enquanto a resposta não chega, a tela não promete o texto de volta. */
  const waiting = useStore(leaving) === null && (text || work || form);
  const [missing, setMissing] = useState<Missing | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(false);
  const sending = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const [identifier, password, code] = ["identifier", "password", "code"].map((name) =>
      String(data.get(name)),
    ) as [string, string, string];
    const empty: Missing | null = !identifier.trim() ? "identifier" : !password ? "password" : null;
    setMissing(empty);
    setProblem(null);
    if (empty) {
      form.querySelector<HTMLInputElement>(`#${empty}`)?.focus();
      return;
    }
    sending.current = true;
    setBusy(true);
    setShown(false);
    // O aplicativo de códigos mostra o número com espaço no meio.
    const secondFactor = code.replace(/\s/g, "");
    try {
      const credentials = { identifier, password, ...(secondFactor && { secondFactor }) };
      await enter(credentials, reason === "phrase");
    } catch (error) {
      setProblem(problemOf(error));
    }
    sending.current = false;
    setBusy(false);
  }

  const t = words();
  const refusals: Partial<Record<Problem, string>> = t.refusals;
  return (
    <Entry onSubmit={submit}>
      <Title>{t.title}</Title>
      {reason !== "none" && (
        <div className="callout" role="status">
          {pending && <p className="strong">{t.toSend}</p>}
          <p>
            {pending ? stillHere(pending) : t.reasons[reason]}
            {waiting && ` ${t.waiting[text ? "text" : work ? "work" : "form"]}`}
          </p>
        </div>
      )}
      <Field
        id="identifier"
        label={t.identifier}
        error={missing === "identifier" && t.noIdentifier}
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
      />
      <Field
        id="password"
        label={t.password}
        error={missing === "password" && t.noPassword}
        type={shown ? "text" : "password"}
        autoComplete="current-password"
        autoCapitalize="none"
        spellCheck={false}
      >
        <button
          type="button"
          className="quiet"
          aria-label={shown ? t.hidePassword : t.showPassword}
          onClick={() => setShown(!shown)}
        >
          {shown ? t.hide : t.show}
        </button>
      </Field>
      <Field
        id="code"
        label={t.code}
        hint={t.codeHint}
        autoComplete="one-time-code"
        inputMode="numeric"
      />
      {problem && (
        <p className="error" role="alert">
          <Icon name="alert" />
          {refusals[problem] ?? t.refused}
        </p>
      )}
      <button type="submit" className="primary" aria-disabled={busy}>
        {busy ? t.entering : t.enter}
      </button>
      <Waiting>{busy && t.entering}</Waiting>
      {offline && (
        <button type="button" onClick={offline}>
          <Icon name="offline" />
          {t.offline}
        </button>
      )}
    </Entry>
  );
}
type SignInProps = {
  reason: Reason;
  /** O servidor recusou o acesso com algo ainda por enviar. A tela não mostra nada do que é. */
  pending: Kept | null;
  enter: AccessControl["enter"];
  leaving: AccessControl["leaving"];
  draft: DraftControl;
  works: WorkDrafts;
  queue: QueueControl;
  /** Só existe quando alguém já preparou este aparelho. */
  offline: (() => void) | null;
};

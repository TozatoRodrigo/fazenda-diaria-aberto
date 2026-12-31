import { type FormEvent, useRef, useState } from "react";
import { Entry, PhraseField } from "./entry.js";
import { words } from "./new-phrase.text.js";
import { Icon, Title, Waiting } from "./parts.js";
import { type PhraseProblem, phraseProblem, suggestPhrase } from "./phrase.js";
import type { PhraseRefusal, QueueControl } from "./queue.js";

export type Trouble = PhraseProblem | Exclude<PhraseRefusal, "EXPIRED">;

const inField = (trouble: Trouble | null) =>
  trouble === "SHORT" || trouble === "EASY" || trouble === "SAME";

/** Aparece logo depois de entrar com a senha, no primeiro uso do aparelho ou para trocar a frase. */
export function NewPhrase({ alias, queue, expired }: NewPhraseProps) {
  const [suggestion, setSuggestion] = useState(() => suggestPhrase(alias));
  const [phrase, setPhrase] = useState("");
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    const field = event.currentTarget.querySelector<HTMLInputElement>("#phrase");
    const refuse = (next: Trouble | null) => {
      setTrouble(next);
      if (inField(next)) field?.focus();
    };
    const problem = phraseProblem(phrase, alias);
    if (problem) {
      refuse(problem);
      return;
    }
    running.current = true;
    setTrouble(null);
    setBusy(true);
    const refusal = await queue.setPhrase(phrase);
    running.current = false;
    setBusy(false);
    if (refusal === "EXPIRED") expired();
    else refuse(refusal);
  }

  const t = words();
  return (
    <Entry onSubmit={submit}>
      <Title>{t.title}</Title>
      <p>{t.about}</p>
      <section className="suggestion" aria-labelledby="suggestion">
        <h2 id="suggestion">{t.suggestion}</h2>
        <p className="words" role="status">
          {suggestion}
        </p>
        <div className="actions">
          <button type="button" onClick={() => setPhrase(suggestion)}>
            {t.use}
          </button>
          <button
            type="button"
            onClick={() => {
              const next = suggestPhrase(alias);
              setSuggestion(next);
              if (phrase === suggestion) setPhrase(next);
            }}
          >
            {t.draw}
          </button>
        </div>
      </section>
      <PhraseField
        id="phrase"
        shownAtFirst
        hint={t.hint}
        error={trouble && inField(trouble) ? t.troubles[trouble] : false}
        value={phrase}
        onChange={({ target }) => setPhrase(target.value)}
      />
      <p className="rule">
        <Icon name="info" />
        <span>{t.keep}</span>
      </p>
      {trouble && !inField(trouble) && (
        <p className="error" role="alert">
          <Icon name="alert" />
          {t.troubles[trouble]}
        </p>
      )}
      <button type="submit" className="primary" aria-disabled={busy}>
        {busy ? t.saving : t.save}
      </button>
      <Waiting>{busy && t.savingPhrase}</Waiting>
      <button type="button" className="quiet" onClick={queue.forgetPhrase}>
        {t.later}
      </button>
    </Entry>
  );
}
type NewPhraseProps = { alias: string; queue: QueueControl; expired: () => void };

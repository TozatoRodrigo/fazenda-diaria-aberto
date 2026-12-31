import { type FormEvent, type ReactNode, useState } from "react";
import { words } from "./entry.text.js";
import { Field, type FieldProps } from "./form.js";
import { keepPlace } from "./place.js";

/** Desenho comum de Entrar, criar a frase e abrir sem sinal. */
export const Entry = ({ onSubmit, children }: EntryProps) => (
  <main ref={keepPlace} className="entry">
    <img className="landscape" src="/landscape.svg" alt="" />
    <form noValidate onSubmit={onSubmit}>
      {children}
    </form>
  </main>
);
type EntryProps = { onSubmit: (event: FormEvent<HTMLFormElement>) => void; children: ReactNode };

/**
 * Campo da frase. É de texto, e não de senha, para o navegador não oferecer guardar nem preencher.
 * O estilo esconde as letras.
 */
export function PhraseField({ shownAtFirst = false, ...field }: PhraseFieldProps) {
  const [shown, setShown] = useState(shownAtFirst);
  const t = words();
  return (
    <Field
      {...field}
      label={t.phrase}
      className={shown ? undefined : "masked"}
      autoComplete="off"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
    >
      <button
        type="button"
        className="quiet"
        aria-label={shown ? t.hidePhrase : t.showPhrase}
        onClick={() => setShown(!shown)}
      >
        {shown ? t.hide : t.show}
      </button>
    </Field>
  );
}
type PhraseFieldProps = Omit<FieldProps, "label" | "children"> & { shownAtFirst?: boolean };

import { type Language, language, languages } from "./language.js";
import { names, words } from "./language-switch.text.js";
import type { AccessControl } from "./session.js";
import { useStore } from "./store.js";

type Speak = (next: Language) => void;

/** A troca vale na hora. O botão tocado continua no lugar e com o foco. */
export function LanguageSwitch({ speak }: { speak: Speak }) {
  const spoken = useStore(language);
  return (
    // biome-ignore lint/a11y/useSemanticElements: são botões, e não campos de um formulário.
    <div className="languages" role="group" aria-label={words().title}>
      {languages.map((one) => (
        <button
          key={one}
          type="button"
          lang={one}
          aria-pressed={one === spoken}
          onClick={() => speak(one)}
        >
          {names[one]}
        </button>
      ))}
    </div>
  );
}

/** A troca em Conta. O aviso ocupa um lugar já reservado, para não empurrar o que vem abaixo. */
export function LanguageChoice({ access }: { access: AccessControl }) {
  const late = useStore(access.late);
  const t = words();
  return (
    <section className="language-choice" aria-labelledby="language">
      <h2 id="language">{t.title}</h2>
      <LanguageSwitch speak={access.speak} />
      <div className="either">
        <p className={late ? "hollow" : undefined}>{t.everywhere}</p>
        <p className="hollow">{t.late}</p>
        <p role="status">{late && t.late}</p>
      </div>
    </section>
  );
}

import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { NoteFilter } from "./api.js";
import { words } from "./diary-search.text.js";
import { focusWrong, readDay, useLocked } from "./form.js";
import { countPoints, excerpt } from "./note.js";
import { count } from "./numbers.js";
import { Icon } from "./parts.js";
import { readFilter, type WrongFilter, wordLimit } from "./reading.js";
import { nameDay } from "./time.js";

/** O que está escrito nos dois campos. Fica só na memória da aba. */
export type Typed = { word: string; day: string };
export const blank: Typed = { word: "", day: "" };

/** A pessoa mexeu nos campos e a lista ainda responde à busca de antes. */
export const isChanged = (typed: Typed, { word = "", day = "" }: NoteFilter) =>
  typed.word.trim() !== word || typed.day !== day;

/**
 * Campos da busca. Eles não têm `name`: assim o navegador não guarda nem sugere o que foi escrito,
 * e a palavra não teria como ir para o endereço.
 */
export function Search({ typed, change, search }: SearchProps) {
  const [wrong, setWrong] = useState<WrongFilter>({});
  const word = useRef<HTMLInputElement>(null);
  const day = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const locked = useLocked();

  function edit(field: keyof Typed, value: string) {
    change({ ...typed, [field]: value });
    setWrong({ ...wrong, [field]: undefined });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!word.current || !day.current) return;
    const filter = readFilter(word.current.value, readDay(day.current));
    if ("wrong" in filter) {
      flushSync(() => setWrong(filter.wrong));
      focusWrong(event.currentTarget);
      return;
    }
    setWrong({});
    // No toque, o teclado da tela cobriria os resultados. Fora do campo, ele se fecha.
    if (matchMedia("(pointer: coarse)").matches) button.current?.focus({ preventScroll: true });
    search(filter);
  }
  const t = words();

  return (
    <search className="search" aria-label={t.title}>
      <form autoComplete="off" noValidate onSubmit={submit}>
        <div className="field word">
          <label htmlFor="search-word">{t.word}</label>
          <div className="line">
            <Icon name="search" />
            <input
              ref={word}
              id="search-word"
              lang=""
              value={typed.word}
              readOnly={locked}
              onChange={({ target }) => edit("word", target.value)}
              enterKeyHint="search"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={Boolean(wrong.word)}
              aria-describedby={wrong.word && "search-word-error"}
            />
          </div>
        </div>
        {wrong.word && (
          <p id="search-word-error" className="error" role="alert">
            <Icon name="alert" />
            {wrong.word === "TOO_LONG"
              ? tooLong(countPoints(typed.word.trim()) - wordLimit)
              : t.symbol}
          </p>
        )}
        <div className="field date">
          <label htmlFor="search-day">{t.day}</label>
          <input
            ref={day}
            id="search-day"
            type="date"
            max="9999-12-31"
            value={typed.day}
            readOnly={locked}
            onChange={({ target }) => edit("day", target.value)}
            autoComplete="off"
            aria-invalid={Boolean(wrong.day)}
            aria-describedby={wrong.day && "search-day-error"}
          />
        </div>
        <button ref={button} type="submit" className="primary">
          {t.search}
        </button>
        {wrong.day && (
          <p id="search-day-error" className="error" role="alert">
            <Icon name="alert" />
            {t.badDay}
          </p>
        )}
      </form>
    </search>
  );
}
type SearchProps = {
  typed: Typed;
  change: (typed: Typed) => void;
  search: (filter: NoteFilter) => void;
};

const tooLong = (extra: number) => words().over(count(extra), extra === 1, count(wordLimit));

/** O que a lista mostra. Continua certo quando a pessoa muda os campos sem buscar. */
export function InForce({ filter: { word, day }, changed, children }: InForceProps) {
  const t = words();
  const asked = (word || day) && (
    <>
      {word && (
        <strong>
          “<bdi lang="">{excerpt(word, 40)}</bdi>”
        </strong>
      )}
      {word && day && " · "}
      {day && <strong>{nameDay(day)}</strong>}
    </>
  );
  return (
    <div className="in-force">
      <p>
        {asked ? (changed ? t.stillShows : t.filter)(asked) : changed ? t.stillRecent : t.recent}
      </p>
      {children}
    </div>
  );
}
type InForceProps = { filter: NoteFilter; changed: boolean; children: ReactNode };

/** A busca deu certo e não há o que mostrar. */
export const NotFound = ({ filter: { word, day }, children }: NotFoundProps) => (
  <div className="empty">
    <p className="strong">{words().none}</p>
    <p>{!word ? words().tryDay : day ? words().tryBoth : words().tryWord}</p>
    {children}
  </div>
);
type NotFoundProps = { filter: NoteFilter; children: ReactNode };

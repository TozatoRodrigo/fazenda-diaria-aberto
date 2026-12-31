import type { Work } from "./cipher.js";
import { Cited } from "./cited.js";
import { countNotes } from "./note.js";
import { count, listOf } from "./numbers.js";
import type { Entry } from "./queue.js";
import { nameDay } from "./time.js";
import type { NameOf } from "./trade.js";
import { words } from "./work-summary.text.js";
import { citedIn, seek } from "./works.js";

export const countWorks = (total: number) => words().works(count(total), total === 1);

const isSome = (part: string | 0): part is string => part !== 0;

/**
 * Conta cada tipo com o próprio nome: “1 anotação e 2 lançamentos”. Só o que este aplicativo não
 * sabe ler entra como registro.
 */
export function countKept(entries: Pick<Entry, "kind">[]) {
  const { length } = entries;
  const notes = entries.filter(({ kind }) => kind === "note").length;
  const works = entries.filter(({ kind }) => kind === "work").length;
  if (notes + works < length) return words().records(count(length), length === 1);
  return listOf([notes && countNotes(notes), works && countWorks(works)].filter(isSome));
}

/** Com `nameOf`, o lugar pode ser o que a tela diz enquanto não sabe o nome do lote. */
type SummaryProps = { work: Pick<Work, "day" | "operation" | "place">; nameOf?: NameOf };
/** Mesmo resumo na cópia local e no lançamento relido da fazenda. */
export function WorkSummary({ work, nameOf }: SummaryProps) {
  const { operation, day } = work;
  const summary = seek(operation)?.summary(operation, work.place);
  if (!summary) return <span>{words().unknown(nameDay(day))}</span>;
  const { title, detail, place } = summary;
  // Sem lote conhecido, o que aparece no lugar dele é frase da tela.
  const names = nameOf
    ? citedIn(operation, nameOf)
    : ["category" in operation ? operation.category : null, work.place];
  const whole = place === names.filter(Boolean).join(" → ");
  // “De Pasto 1, destino a conferir” é frase da tela, e fica inteira no idioma dela.
  const listed = "category" in operation || place === work.place;
  return (
    <span className="work-summary">
      <strong>{title}</strong>
      <span>
        {nameDay(day)}
        {detail && ` · ${detail}`}
      </span>
      {place && (
        <span className="literal" dir="auto" lang={whole ? "" : undefined}>
          {listed && !whole ? <Cited text={place} names={names} /> : place}
        </span>
      )}
    </span>
  );
}

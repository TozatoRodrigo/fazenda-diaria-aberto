import { Fragment } from "react";
import type { Note } from "./comparison-words.js";

type NotesProps = { className: string; notes: Note[] | undefined };

/** O que explica um valor, embaixo dele. O nome que alguém escreveu leva a marca de idioma. */
export function ValueNotes({ className, notes }: NotesProps) {
  if (!notes?.length) return null;
  return (
    <span className={className}>
      {notes.map(({ text, typed }, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: dois descontos podem ter o mesmo nome, e a ordem é a da oferta
        <Fragment key={index}>
          {index > 0 && ", "}
          {typed ? (
            <span dir="auto" lang="">
              {text}
            </span>
          ) : (
            text
          )}
        </Fragment>
      ))}
    </span>
  );
}

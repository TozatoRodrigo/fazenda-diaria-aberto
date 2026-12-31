import type { Work } from "./cipher.js";
import { createKey } from "./note.js";
import type { QueueControl, SaveProblem } from "./queue.js";
import type { WorkName } from "./route.js";
import { createStore } from "./store.js";

/** O que a pessoa pôs em cada campo, como digitou. O que a tela só sugere não entra aqui. */
export type Fields = Record<string, string>;

type Typed = {
  fields: Fields;
  /** O que a tela sugeria no começo deste rascunho. O dia não muda se a pessoa voltar depois. */
  suggested?: Fields | undefined;
};

/** Uma intenção de salvar. Chave e hora nascem no primeiro Salvar e valem até ir ao disco. */
type Intent = { key: string; occurredAt: string };

type Writing = Typed & {
  stage: "writing";
  intent: Intent | null;
  problem: SaveProblem | null;
};
export type WorkDraft =
  | Writing
  | (Typed & { stage: "saving"; intent: Intent })
  | { stage: "saved"; key: string; work: Work };

const blank: Writing = { stage: "writing", fields: {}, intent: null, problem: null };
const isBlank = (fields: Fields) => Object.values(fields).every((value) => !value.trim());

/** Há nos campos algo que só existe nesta aba. */
export const isPending = (draft: WorkDraft) => draft.stage !== "saved" && !isBlank(draft.fields);

/** O primeiro formulário com algo por salvar. */
export const pendingOf = (drafts: Partial<Record<WorkName, WorkDraft>>) =>
  (Object.keys(drafts) as WorkName[]).find((form) => {
    const draft = drafts[form];
    return draft && isPending(draft);
  }) ?? null;

export type WorkDrafts = ReturnType<typeof createWorkDrafts>;
export type WorkForm = ReturnType<WorkDrafts["of"]>;

/**
 * Campos dos lançamentos ainda não salvos, um rascunho por formulário. Ficam só na memória da aba e
 * resistem à troca de tela e ao bloqueio. Quando a pessoa sai ou outra entra, todos se apagam.
 */
export function createWorkDrafts(queue: Pick<QueueControl, "record">) {
  const drafts = createStore<Partial<Record<WorkName, WorkDraft>>>({});
  const read = (form: WorkName) => drafts.read()[form] ?? blank;
  const put = (form: WorkName, draft: WorkDraft) => drafts.put({ ...drafts.read(), [form]: draft });

  return {
    /** Todos, no formato que `useStore` lê. Quem mostra um só usa `of`. */
    read: drafts.read,
    subscribe: drafts.subscribe,
    clear: () => drafts.put({}),

    /** O rascunho de um formulário, no formato que `useStore` lê. */
    of: (form: WorkName) => ({
      read: () => read(form),
      subscribe: drafts.subscribe,
      /** Começa de novo, em branco. */
      clear: () => put(form, blank),
      /** Igual ao que a tela sugere, um campo ainda não tem nada da pessoa. */
      write(part: Fields, suggestion: Fields = {}) {
        const current = read(form);
        if (current.stage !== "writing") return;
        const suggested = current.suggested ?? suggestion;
        const all = Object.entries({ ...current.fields, ...part });
        const fields = Object.fromEntries(all.filter(([name, value]) => value !== suggested[name]));
        // Sem nada nos campos não há mais a tentativa anterior. O próximo fato leva outra chave.
        put(form, isBlank(fields) ? { ...blank, fields } : { ...current, fields, suggested });
      },
      /** `work` já conferido pela tela. A hora do fato é a do primeiro Salvar. */
      async save(work: Omit<Work, "occurredAt">) {
        const current = read(form);
        if (current.stage !== "writing") return;
        const { fields, suggested } = current;
        const intent = current.intent ?? { key: createKey(), occurredAt: new Date().toISOString() };
        const { key, occurredAt } = intent;
        const saving: WorkDraft = { stage: "saving", fields, suggested, intent };
        put(form, saving);
        const kept: Work = { ...work, occurredAt };
        const problem = await queue.record(key, kept);
        // Outra pessoa entrou ou a saída foi confirmada: este rascunho não existe mais.
        if (read(form) !== saving) return;
        put(
          form,
          problem
            ? { stage: "writing", fields, suggested, intent, problem }
            : { stage: "saved", key, work: kept },
        );
      },
    }),
  };
}

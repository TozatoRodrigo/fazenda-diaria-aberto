import { createKey, type TextProblem, textProblem } from "./note.js";
import type { QueueControl, SaveProblem } from "./queue.js";
import { createStore } from "./store.js";

type Keeper = Pick<QueueControl, "save">;

/** Uma intenção de salvar. Chave e hora nascem no primeiro Salvar e valem até o texto ir ao disco. */
type Intent = { key: string; occurredAt: string };

export type Draft =
  | {
      stage: "writing";
      text: string;
      intent: Intent | null;
      problem: TextProblem | SaveProblem | null;
    }
  | { stage: "saving"; text: string; intent: Intent }
  | { stage: "saved"; text: ""; key: string; occurredAt: string };

const blank: Draft = { stage: "writing", text: "", intent: null, problem: null };

export const inText = (problem: TextProblem | SaveProblem | null): problem is TextProblem =>
  problem === "BLANK" || problem === "TOO_LONG" || problem === "SYMBOL";

export type DraftControl = ReturnType<typeof createDraft>;

/** Texto ainda não salvo. Fica só na memória da aba e resiste à troca de tela e ao bloqueio. */
export function createDraft(queue: Keeper) {
  const draft = createStore<Draft>(blank);
  return {
    read: draft.read,
    subscribe: draft.subscribe,
    clear: () => draft.put(blank),
    write(text: string) {
      const current = draft.read();
      if (current.stage !== "writing") return;
      // Sem texto não há mais a tentativa anterior. O próximo fato leva a própria chave e hora.
      if (!text.trim()) {
        draft.put({ stage: "writing", text, intent: null, problem: null });
        return;
      }
      const { problem } = current;
      draft.put({ ...current, text, problem: inText(problem) ? null : problem });
    },
    async save() {
      const current = draft.read();
      if (current.stage !== "writing") return;
      const { text } = current;
      const wrong = textProblem(text);
      if (wrong) {
        draft.put({ ...current, problem: wrong });
        return;
      }
      const intent = current.intent ?? { key: createKey(), occurredAt: new Date().toISOString() };
      const saving: Draft = { stage: "saving", text, intent };
      draft.put(saving);
      const problem = await queue.save(intent.key, { text, occurredAt: intent.occurredAt });
      // Outra pessoa entrou ou a saída foi confirmada: este rascunho não existe mais.
      if (draft.read() !== saving) return;
      if (problem) draft.put({ stage: "writing", text, intent, problem });
      else draft.put({ stage: "saved", text: "", ...intent });
    },
  };
}

import type { components } from "../contrato/generated.js";
import {
  type Farm,
  isId,
  isInstant,
  isNote,
  isReceipt,
  isRecord,
  isText,
  isWhole,
  type Note,
  type Problem,
  problemOf,
  type Receipt,
  type Rule,
  refusalOf,
} from "./api.js";
import { createKey, type TextProblem, textProblem } from "./note.js";
import { words } from "./note-api.text.js";
import type { Reading } from "./reading.js";
import { createStore } from "./store.js";

// Histórico, correção e retirada de uma anotação. A tela só mostra e pede: quem decide é o servidor.

type Schemas = components["schemas"];
export type Revision = Schemas["NoteRevision"];
export type CorrectionReason = Schemas["NoteEdit"]["reason"];

export const nameReason = (reason: Schemas["Reason"]) => words().reasons[reason];

/**
 * Os motivos para corrigir, na ordem da tela. Privacidade fica de fora: corrigir guarda o texto de
 * antes no histórico, por isso a anotação se retira.
 */
export const corrections = [
  "wrong_text",
  "missing_data",
  "wrong_date",
  "wrong_quantity",
  "wrong_unit",
  "wrong_value",
  "wrong_destination",
  "duplicate",
  "mismatch",
  "other",
] as const satisfies CorrectionReason[];

// O que o servidor responde

const isPerson = (value: unknown): value is Revision["actor"] =>
  isRecord(value) && isId(value.id) && isText(value.alias);

const isRevision = (value: unknown): value is Revision =>
  isRecord(value) &&
  isWhole(value.version, 1) &&
  isPerson(value.actor) &&
  isInstant(value.changedAt) &&
  (value.reason === null ||
    (typeof value.reason === "string" && Object.hasOwn(words().reasons, value.reason))) &&
  isText(value.text);

const isDetail = (value: unknown): value is Schemas["NoteDetail"] =>
  isRecord(value) &&
  isNote(value.note) &&
  Array.isArray(value.history) &&
  value.history.every(isRevision) &&
  (value.nextCursor === null || isText(value.nextCursor));

type Server = Pick<Farm, "post">;

/** Uma parte do histórico, na ordem do servidor, e a anotação como está agora. */
export async function readHistory(farm: Server, id: string, limit: number, cursor?: string) {
  const { note, history, nextCursor } = await farm.post(
    `/api/notes/${id}/history`,
    { limit, ...(cursor && { cursor }) },
    (value): value is Schemas["NoteDetail"] => isDetail(value) && value.note.id === id,
  );
  return {
    note,
    items: history.map((revision) => ({ ...revision, id: String(revision.version) })),
    nextCursor,
  };
}

const receiptOf =
  (id: string) =>
  (value: unknown): value is Receipt =>
    isReceipt(value) && value.id === id;

export const withdrawNote = (
  farm: Server,
  { id, version }: Pick<Note, "id" | "version">,
  key: string,
) =>
  farm.post(
    `/api/notes/${id}/restrict`,
    { expectedVersion: version, reason: "privacy" } satisfies Schemas["Restriction"],
    receiptOf(id),
    key,
  );

/** O que está gravado já não é o que a pessoa leu, ou o envio anterior dela tinha chegado. */
export const isConflict = (refusal: Problem | Rule | null) =>
  refusal === "VERSION_CONFLICT" || refusal === "KEY_CONFLICT";

// A anotação aberta

/** Vale a resposta do último pedido. A de um anterior chega tarde e traria o texto de antes. */
export function createOpenNote(farm: Pick<Farm, "read">, id: string) {
  const open = createStore<Reading<Note>>({ state: "loading" });
  let last = 0;

  /** Devolve o que impediu a leitura, se algo impediu. */
  async function ask(): Promise<Problem | null> {
    last += 1;
    const mine = last;
    const answer = await farm.read(id).catch(problemOf);
    if (typeof answer !== "string") {
      if (mine === last) open.put({ state: "ready", value: answer });
      return null;
    }
    // Sem resposta, vale o que já estava na tela. Retirada ou sem acesso, o texto sai.
    const lost = answer === "NOT_FOUND" || answer === "FORBIDDEN";
    if (mine === last && (lost || open.read().state !== "ready"))
      open.put({ state: "failed", problem: answer });
    return answer;
  }

  return {
    read: open.read,
    subscribe: open.subscribe,
    async load() {
      open.put({ state: "loading" });
      await ask();
    },
    /** Relê sem tirar da tela o que já está nela. */
    refresh: ask,
    /** O servidor já disse como ela ficou. A versão que está na tela só dá lugar a outra mais nova. */
    put(note: Note) {
      const now = open.read();
      if (now.state !== "ready" || now.value.version >= note.version) return;
      last += 1;
      open.put({ state: "ready", value: note });
    },
    /** O servidor já disse que ela não existe mais para este acesso. */
    remove() {
      last += 1;
      open.put({ state: "failed", problem: "NOT_FOUND" });
    },
  };
}

export type OpenNote = ReturnType<typeof createOpenNote>;

// A correção que ainda não foi salva

export type Draft = {
  /** A anotação que a pessoa leu. Só muda quando ela relê, depois de um conflito. */
  note: Note;
  text: string;
  reason: CorrectionReason | "";
  /** A mesma até dar certo: repetir depois de uma resposta perdida não cria outra versão. */
  key: string;
  touched: boolean;
  busy: boolean;
  refusal: Problem | Rule | null;
};

/** `UNCHANGED`: o texto é igual ao que a pessoa leu, e gravar criaria uma versão sem mudança. */
export type WrongDraft = { text?: TextProblem | "UNCHANGED"; reason?: true };

/** O que falta para salvar. */
export function wrongIn(draft: Pick<Draft, "text" | "reason" | "note">): WrongDraft | null {
  const { text, reason, note } = draft;
  const problem = textProblem(text) ?? (text === note.text ? "UNCHANGED" : null);
  if (!problem && reason) return null;
  return { ...(problem && { text: problem }), ...(!reason && { reason: true }) };
}

export function createCorrections(farm: Server) {
  const drafts = createStore<ReadonlyMap<string, Draft>>(new Map());
  const find = (id: string) => drafts.read().get(id);
  function put(id: string, draft: Draft | null) {
    const next = new Map(drafts.read());
    if (draft) next.set(id, draft);
    else next.delete(id);
    drafts.put(next);
  }

  return {
    read: drafts.read,
    subscribe: drafts.subscribe,
    /** Começa pelo texto de agora. A correção que a pessoa já tinha começado continua. */
    start(note: Note) {
      if (find(note.id)?.touched) return;
      const fresh = { reason: "", touched: false, busy: false, refusal: null } as const;
      put(note.id, { ...fresh, note, text: note.text, key: createKey() });
    },
    write(id: string, change: Partial<Pick<Draft, "text" | "reason">>) {
      const draft = find(id);
      if (draft && !draft.busy) put(id, { ...draft, ...change, touched: true });
    },
    /** A pessoa releu. O que ela digitou continua, e agora vale sobre a versão que está na tela. */
    follow(note: Note) {
      const draft = find(note.id);
      if (draft && !draft.busy) put(note.id, { ...draft, note, key: createKey(), refusal: null });
    },
    drop(id: string) {
      if (find(id)) put(id, null);
    },
    /** Uma gravação por vez. Devolve a anotação corrigida, ou nada quando não deu certo. */
    async save(id: string): Promise<Note | null> {
      const draft = find(id);
      if (!draft?.reason || draft.busy) return null;
      const { note, text, reason, key } = draft;
      put(id, { ...draft, busy: true, refusal: null });
      const edit = { expectedVersion: note.version, text, reason } satisfies Schemas["NoteEdit"];
      const answer = await farm
        .post(`/api/notes/${id}/corrections`, edit, receiptOf(id), key)
        .catch(refusalOf);
      if (typeof answer !== "string") {
        put(id, null);
        return { ...note, version: answer.version, text };
      }
      const now = find(id);
      if (now) put(id, { ...now, busy: false, refusal: answer });
      return null;
    },
  };
}
export type Corrections = ReturnType<typeof createCorrections>;

const bySession = new WeakMap<object, Corrections>();

/**
 * As correções desta sessão, só na memória. Ir a outra tela e voltar não apaga o que a pessoa
 * digitou. Quando o acesso termina, elas somem com ele.
 */
export function correctionsOf(farm: Farm): Corrections {
  const mine = bySession.get(farm) ?? createCorrections(farm);
  bySession.set(farm, mine);
  return mine;
}

import type { components } from "../../contrato/generated.js";
import { type Ask, people, type Reply, refuse } from "./farm.js";

// Histórico, correção e retirada de uma anotação na API simulada, com as recusas do contrato.

type Schemas = components["schemas"];
type Note = Schemas["Note"];
type Edit = Schemas["NoteEdit"];
type Revision = Schemas["NoteRevision"];
type Actor = Schemas["Person"];

/** A hora do servidor em toda correção: 17h10 de 8 de junho na fazenda. */
export const correctedAt = "2026-06-08T20:10:00.000Z";

/** Os motivos de `NoteEdit`. Privacidade não está entre eles. */
const reasons: readonly unknown[] = [
  "wrong_unit",
  "wrong_quantity",
  "wrong_date",
  "wrong_destination",
  "wrong_value",
  "wrong_text",
  "missing_data",
  "duplicate",
  "mismatch",
  "other",
] satisfies Edit["reason"][];

const isVersion = (value: unknown) => Number.isInteger(value) && Number(value) >= 1;
const isEdit = ({ expectedVersion, text, reason }: Partial<Edit>) =>
  isVersion(expectedVersion) &&
  typeof text === "string" &&
  text.trim() !== "" &&
  [...text].length <= 8000 &&
  reasons.includes(reason);
const isRestriction = ({ expectedVersion, reason }: Partial<Schemas["Restriction"]>) =>
  isVersion(expectedVersion) && reason === "privacy";

/** `notes` é a lista viva do servidor. O que muda aqui muda também na busca e na leitura. */
export function createNotes(notes: Note[]) {
  /** O que veio depois do original, da mais antiga para a mais nova. */
  const corrections = new Map<string, Revision[]>();
  const originals = new Map<string, string>();
  const find = (id: string | undefined) => notes.find((note) => note.id === id);

  /** Todas as versões, da mais nova para a original. */
  function versions(id: string): Revision[] {
    const note = find(id);
    if (!note) return [];
    const original: Revision = {
      version: 1,
      actor: note.author,
      changedAt: note.receivedAt,
      reason: null,
      text: originals.get(id) ?? note.text,
    };
    return [original, ...(corrections.get(id) ?? [])].reverse();
  }

  /** Grava uma versão. Nos testes, é também a outra pessoa da gestão que corrige antes. */
  function correct(
    id: string,
    text: string,
    reason: Edit["reason"] = "wrong_text",
    actor: Actor = people.gestao.person,
  ) {
    const before = find(id);
    if (!before) throw new Error("Falta a anotação no servidor.");
    if (before.version === 1) originals.set(id, before.text);
    const note = { ...before, version: before.version + 1, text };
    notes[notes.indexOf(before)] = note;
    const revision = { version: note.version, actor, changedAt: correctedAt, reason, text };
    corrections.set(id, [...(corrections.get(id) ?? []), revision]);
    return note;
  }

  /** Tira a anotação e todo o texto dela, como a retirada por privacidade. */
  function withdraw(id: string) {
    const note = find(id);
    if (!note) throw new Error("Falta a anotação no servidor.");
    notes.splice(notes.indexOf(note), 1);
    corrections.delete(id);
    originals.delete(id);
    return note;
  }

  function history(note: Note, body: unknown, person: Actor): Reply {
    const { limit = 20, cursor } = body as { limit?: number; cursor?: string };
    const scope = `${person.id} ${note.id}`;
    const [position = "0", ...same] = cursor?.split(" ") ?? [];
    if (limit < 1 || limit > 50 || (cursor && same.join(" ") !== scope))
      return refuse(400, "INVALID_INPUT");
    const all = versions(note.id);
    const end = Number(position) + limit;
    const detail: Schemas["NoteDetail"] = {
      note,
      history: all.slice(Number(position), end),
      nextCursor: end < all.length ? `${end} ${scope}` : null,
    };
    return { status: 200, body: detail };
  }

  function answer({ path, body, role, person, once }: Ask): Reply | null {
    const [, id, task] =
      /^POST \/api\/notes\/([^/]+)\/(history|corrections|restrict)$/.exec(path) ?? [];
    if (!id) return null;
    if (task === "history") {
      const note = find(id);
      const mine = note && (role === "manager" || note.author.id === person.id);
      return mine ? history(note, body, person) : refuse(404, "NOT_FOUND");
    }
    const valid = task === "corrections" ? isEdit : isRestriction;
    if (!valid(body as object)) return refuse(400, "INVALID_INPUT");
    if (role !== "manager") return refuse(403, "FORBIDDEN");
    const written = once(() => {
      const note = find(id);
      if (!note) return refuse(404, "NOT_FOUND");
      const { expectedVersion, text, reason } = body as Edit;
      if (expectedVersion !== note.version) return refuse(409, "VERSION_CONFLICT");
      const { version } = task === "corrections" ? correct(id, text, reason, person) : withdraw(id);
      const receipt: Schemas["Receipt"] = { id, version, receivedAt: correctedAt };
      return { status: 201, body: receipt };
    });
    // A primeira vez e a repetição respondem 200. O 201 só serve para `once` guardar o recibo.
    return written.status === 201 ? { ...written, status: 200 } : written;
  }

  return { versions, correct, withdraw, answer };
}

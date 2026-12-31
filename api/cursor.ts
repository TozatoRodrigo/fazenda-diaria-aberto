import { invalidInput } from "./errors.js";
import { matches, type Sign } from "./secrets.js";
import type { Access } from "./sessions.js";

// O cursor traz só a posição do último item. A assinatura prende a consulta, a pessoa e os filtros,
// que não vão no cursor. Usado por outra pessoa ou com outro filtro, é entrada inválida.
export function cursorFor(sign: Sign, access: Access, query: string, ...filters: string[]) {
  const seal = (position: string) => sign(query, access.session.person.id, position, ...filters);
  return {
    write(...position: string[]) {
      const joined = position.join(" ");
      return `${Buffer.from(joined).toString("base64url")}.${seal(joined).toString("base64url")}`;
    },
    // Sem cursor, posição vazia: é a primeira página.
    read(cursor: string | undefined) {
      if (cursor === undefined) return [];
      const [encoded = "", signature = ""] = cursor.split(".");
      const position = Buffer.from(encoded, "base64url").toString();
      if (!matches(signature, seal(position))) throw invalidInput();
      return position.split(" ");
    },
  };
}

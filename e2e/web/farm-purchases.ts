import type { components } from "../../contrato/generated.js";
import { type Ask, id, type Reply, refuse } from "./farm.js";

// O uso de uma compra guardada no servidor de mentira, com as regras e a ordem de recusas da API da
// F12. A compra e as contas continuam em `farm-finance.ts`, que lê daqui o que já foi usado.

type Schemas = components["schemas"];
type Line = Schemas["BalanceLine"];
type Use = Omit<Schemas["PurchaseUse"], "expectedVersion">;
type Kept = Use & { order: number };

/** A história da F12 continua no dia seguinte ao da compra. */
const today = "2026-06-09";

const isCents = (value: number) => Number.isInteger(value) && value >= 1 && value <= 10_000_000_000;
const total = (parts: { amountCents: number }[]) =>
  parts.reduce((sum, { amountCents }) => sum + amountCents, 0);

/** O que o pedido já mostra errado sozinho, antes da chave e da compra. */
function addsUp({ amountCents, split: { criterion, parts } }: Use) {
  const places = new Set(parts.map(({ activity }) => activity));
  return (
    isCents(amountCents) &&
    parts.every((part) => isCents(part.amountCents)) &&
    total(parts) === amountCents &&
    places.size === parts.length &&
    criterion.trim() !== "" &&
    criterion.length <= 80
  );
}

export function createPurchases() {
  /** Os usos de cada compra, pelo lançamento dela. */
  const uses = new Map<string, Kept[]>();
  const usesOf = (entry: string) => uses.get(entry) ?? [];
  let made = 0;

  /** Como se outra pessoa tivesse usado a compra. */
  function use(entry: string, input: Use) {
    made += 1;
    uses.set(entry, [...usesOf(entry), { ...input, order: made }]);
  }

  return {
    usesOf,
    use,
    /** O que esta compra já perdeu. */
    usedOf: (entry: string) => total(usesOf(entry)),
    /** Cada parte de um uso é um custo, no dia do uso e com a categoria que a compra tem agora. */
    linesOf: (entry: string, category: string): Line[] =>
      usesOf(entry).flatMap(({ order, day, split }) =>
        split.parts.map((part, index) => ({
          id: id(9e11 + order * 10 + index),
          version: 1,
          originId: entry,
          day,
          kind: "use",
          category,
          ...part,
          dueOn: null,
          remainingCents: null,
        })),
      ),
    /** A compra já usada continua compra, cobre o que foi usado, vem antes dos usos e não é repetida. */
    blocks(entry: string, input: Schemas["Review"]) {
      const found = usesOf(entry);
      if (!found.length || input.decision !== "correct") return found.length > 0;
      const { expensePlan, day } = input;
      return (
        expensePlan?.treatment.type !== "purchase" ||
        expensePlan.amountCents < total(found) ||
        found.some((one) => one.day < day)
      );
    },
    answer({ path, body, role, once }: Ask, lines: () => Line[]): Reply | null {
      const [, about] = /^POST \/api\/purchases\/([^/]+)\/uses$/.exec(path) ?? [];
      if (!about) return null;
      if (role === "field") return refuse(403, "FORBIDDEN");
      const { expectedVersion, ...input } = body as Schemas["PurchaseUse"];
      if (!addsUp(input)) return refuse(400, "INVALID_INPUT");
      return once(() => {
        const purchase = lines().find(({ id, kind }) => id === about && kind === "purchase");
        if (!purchase) return refuse(404, "NOT_FOUND");
        const { originId, version, day, remainingCents } = purchase;
        if (expectedVersion !== version) return refuse(409, "VERSION_CONFLICT");
        if (input.day > today) return refuse(422, "FUTURE_DAY");
        if (input.amountCents > (remainingCents ?? 0) || input.day < day)
          return refuse(422, "INVALID_STATE");
        use(originId, input);
        const receipt: Schemas["Receipt"] = {
          id: about,
          version: version + 1,
          receivedAt: `${today}T19:35:00.000Z`,
        };
        return { status: 201, body: receipt };
      });
    },
  };
}

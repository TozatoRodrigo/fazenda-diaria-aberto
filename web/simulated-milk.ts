import type { Farm } from "./api.js";
import { type Collection, findCollection } from "./collections-api.js";
import { type Base, readQuotes } from "./comparisons-api.js";
import { readLot } from "./lots-api.js";
import { measure } from "./numbers.js";
import type { Simulated } from "./simulated.js";
import { words } from "./simulated-milk.text.js";

// O leite tem duas contas que nunca se somam: a do que está livre no tanque e a do que o laticínio
// aceitou de uma coleta, que já saiu do tanque.

/** O leite que ainda está no tanque. A pessoa diz quantos litros, até o que está livre. */
export const tank: Simulated = {
  fits: ({ definition }) => definition.unit === "litre",
  get quantity() {
    return words().quantity;
  },
  get reserved() {
    return words().reserved;
  },
  get free() {
    return words().free;
  },
  subject: ({ id, version }, litres) => ({
    product: "milk",
    source: "tank",
    lotId: id,
    lotVersion: version,
    litres,
  }),
  get reference() {
    return words().reference;
  },
  get estimate() {
    return words().estimate;
  },
};

/** O acerto de uma coleta. Quem sabe os litros aceitos é o servidor: a pergunta leva só a versão. */
export function settlementOf({ id, version, day, acceptedLitres, saleId }: Collection): Simulated {
  const tell = (litres: string) =>
    litres ? words().accepted(measure(litres, "litre")) : words().notAccepted;
  return {
    fits: tank.fits,
    // Lidas do tanque a cada vez: copiadas, ficariam no idioma de quando a coleta abriu.
    get quantity() {
      return tank.quantity;
    },
    get reserved() {
      return tank.reserved;
    },
    get free() {
      return tank.free;
    },
    get estimate() {
      return words().estimate;
    },
    subject: () => ({
      product: "milk",
      source: "accepted",
      collectionId: id,
      collectionVersion: version,
    }),
    get reference() {
      return words().settled;
    },
    given: {
      place: `#/coletas/${id}/simular`,
      day,
      sale: saleId,
      quantity: acceptedLitres ?? "",
      tell,
      get now() {
        return acceptedLitres ? words().now(measure(acceptedLitres, "litre")) : words().nowNone;
      },
      changed: (refusal) => {
        const t = words();
        if (refusal !== "VERSION_CONFLICT") return t.changed;
        return acceptedLitres === null ? t.pickupChanged : t.acceptedChanged;
      },
    },
  };
}

/** A coleta, o tanque de onde ela saiu e os preços do leite. Nulo é a coleta que não existe mais. */
export async function readSettled(
  farm: Pick<Farm, "get" | "post">,
  id: string,
): Promise<{ settled: { collection: Collection; base: Base } | null }> {
  const { collection } = await findCollection(farm, id);
  if (!collection) return { settled: null };
  const [lot, { items: quotes, cut }] = await Promise.all([
    readLot(farm, collection.lotId),
    readQuotes(farm, "milk"),
  ]);
  return { settled: { collection, base: { lot, others: [], quotes, cut } } };
}

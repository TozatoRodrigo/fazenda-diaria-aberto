import type { components } from "../../contrato/generated.js";
import { type Ask, type Farm, id, type Reply, refuse } from "./farm.js";
import type { createCollections } from "./farm-collections.js";
import { sum } from "./farm-lots.js";
import { type createQuotes, farmDay } from "./farm-quotes.js";

// O acerto da venda no servidor de mentira, com as regras e a ordem de recusas da API da F22. As
// parcelas a receber moram aqui, `farm-finance.ts` as lê, e a baixa delas fica em `farm-payments.ts`.

type Schemas = components["schemas"];
type Sale = Schemas["Sale"];
type Line = Schemas["BalanceLine"];
type Settlement = Schemas["Settlement"];

const categories = {
  coffee: "Acerto de café",
  beef: "Acerto de gado",
  milk: "Acerto de leite",
} as const;

/** O que o pedido já mostra errado sozinho, antes da chave e da venda. */
function addsUp({ amountCents, installments, referenceMonth, acceptedLitres }: Settlement) {
  const total = installments.reduce((all, due) => all + due.amountCents, 0);
  return (
    amountCents >= 1 &&
    installments.length <= 120 &&
    installments.every((due) => due.amountCents >= 1) &&
    total === amountCents &&
    (referenceMonth === undefined) === (acceptedLitres === undefined)
  );
}

export function createSettlements(
  sales: { items: Sale[] },
  collections: ReturnType<typeof createCollections>,
  quotes: ReturnType<typeof createQuotes>,
) {
  /** As parcelas de todos os acertos, como nasceram. */
  const lines: Line[] = [];
  let made = 0;
  const today = () => farmDay(quotes.now);

  function open(sale: Sale, settlement: Settlement) {
    made += 1;
    const settlementId = id(97e10 + made);
    const { product: activity } = sale.subject;
    for (const [order, { dueOn, amountCents }] of settlement.installments.entries())
      lines.push({
        id: id(96e10 + made * 1e3 + order),
        version: 1,
        originId: settlementId,
        day: settlement.day,
        kind: "receivable",
        amountCents,
        activity,
        category: categories[activity],
        dueOn,
        remainingCents: amountCents,
      });
    Object.assign(sale, {
      version: sale.version + 1,
      state: "settled",
      settlement,
      settlementId,
      settledCents: settlement.amountCents,
      settlementDeltaCents: settlement.amountCents - (sale.original.netCents ?? 0),
    } satisfies Partial<Sale>);
  }

  /** As coletas da venda: a do leite já aceito ou as que ela tirou do tanque. */
  const milkOf = ({ id, subject }: Sale) =>
    collections.items.filter(
      (one) => one.saleId === id || ("collectionId" in subject && subject.collectionId === one.id),
    );

  function wrongMilk(sale: Sale, { referenceMonth, acceptedLitres }: Settlement) {
    const milk = milkOf(sale);
    if (milk.some(({ status }) => status === "disputed")) return "INVALID_STATE";
    if (!referenceMonth || !acceptedLitres) return "INCOMPLETE_DATA";
    if (milk.some((one) => one.acceptedLitres === null)) return "INCOMPLETE_DATA";
    const total = milk.reduce((all, one) => sum(all, one.acceptedLitres ?? "0"), "0");
    const inMonth = milk.some(({ day }) => day.startsWith(referenceMonth));
    return total === acceptedLitres && inMonth ? null : "INVALID_STATE";
  }

  function settle(sale: Sale | undefined, settlement: Settlement): Reply {
    if (!sale) return refuse(404, "NOT_FOUND");
    if (sale.version !== settlement.expectedVersion) return refuse(409, "VERSION_CONFLICT");
    if (sale.settlement || sale.state === "cancelled" || sale.reservedRemaining !== "0")
      return refuse(422, "INVALID_STATE");
    const wrong =
      sale.subject.product === "milk"
        ? wrongMilk(sale, settlement)
        : settlement.referenceMonth && "INVALID_STATE";
    if (wrong) return refuse(422, wrong);
    // O dia de cada entrega é da F21. Aqui, a venda foi entregue no dia em que foi feita.
    const last = [sale.day, ...milkOf(sale).map(({ day }) => day)].sort().at(-1) ?? sale.day;
    if (settlement.day < last) return refuse(422, "INVALID_STATE");
    if (settlement.amountCents !== sale.original.netCents && !settlement.reason)
      return refuse(422, "INCOMPLETE_DATA");
    if (settlement.day > today()) return refuse(422, "FUTURE_DAY");
    open(sale, settlement);
    const receipt: Schemas["Receipt"] = {
      id: sale.id,
      version: sale.version,
      receivedAt: new Date(quotes.now).toISOString(),
    };
    return { status: 201, body: receipt };
  }

  return {
    lines,
    today,
    /** O que entrou de uma parcela aparece também na venda. */
    receive({ originId }: Line, amountCents: number) {
      const sale = sales.items.find(({ settlementId }) => settlementId === originId);
      if (!sale) throw new Error("Falta a venda deste acerto.");
      const receivedCents = sale.receivedCents + amountCents;
      const state = receivedCents === sale.settledCents ? "paid" : "part_paid";
      Object.assign(sale, { version: sale.version + 1, receivedCents, state });
    },
    /** Como se a gestão já tivesse conferido este acerto, em outra aba ou em outro dia. */
    keep(sale: Sale, settlement: Omit<Settlement, "expectedVersion">) {
      open(sale, { ...settlement, expectedVersion: sale.version });
    },
    answer({ path, body, role, once }: Ask): Reply | null {
      const [, about] = /^POST \/api\/sales\/([^/]+)\/settlements$/.exec(path) ?? [];
      if (!about) return null;
      if (role !== "manager") return refuse(403, "FORBIDDEN");
      const settlement = body as Settlement;
      if (!addsUp(settlement)) return refuse(400, "INVALID_INPUT");
      return once(() =>
        settle(
          sales.items.find((one) => one.id === about),
          settlement,
        ),
      );
    },
  };
}

/** As parcelas a receber como estão agora, na ordem em que nasceram. */
export const receivables = (farm: Farm) =>
  farm.finance.lines().filter(({ kind }) => kind === "receivable");
/** Como se alguém já tivesse registrado que este dinheiro entrou. */
export function receive(farm: Farm, order: number, day: string, amountCents: number) {
  const due = receivables(farm)[order];
  if (!due) throw new Error("Falta esta parcela a receber.");
  farm.finance.payments.pay(due.id, { day, amountCents });
  farm.settlements.receive(due, amountCents);
}

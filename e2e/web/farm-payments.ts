import type { components } from "../../contrato/generated.js";
import { type Ask, id, type Reply, refuse } from "./farm.js";
import type { createSettlements } from "./farm-settlements.js";

// A baixa de uma parcela no servidor de mentira, com as regras e a ordem de recusas da API da F13. O
// gasto e as contas continuam em `farm-finance.ts`, que lê daqui o que já foi pago. A parcela de um
// acerto de venda é da F22: a mesma baixa conta como recebida, no dia que a história dela tem.

type Schemas = components["schemas"];
type Line = Schemas["BalanceLine"];
type Payment = Omit<Schemas["Payment"], "expectedVersion">;
type Kept = Payment & { order: number };

/** A história da F13 termina no dia em que a ração é paga. */
const today = "2026-06-15";

const total = (parts: { amountCents: number }[]) =>
  parts.reduce((sum, { amountCents }) => sum + amountCents, 0);

/** Os três campos do contrato e mais nenhum. */
const isPayment = (body: unknown): body is Schemas["Payment"] => {
  const { expectedVersion, day, amountCents, ...extra } = body as Schemas["Payment"];
  return (
    !Object.keys(extra).length &&
    Number.isInteger(expectedVersion) &&
    /^\d{4}-\d\d-\d\d$/.test(day) &&
    Number.isSafeInteger(amountCents) &&
    amountCents >= 1
  );
};

export function createPayments(settlements: ReturnType<typeof createSettlements>) {
  /** As baixas de cada parcela. */
  const payments = new Map<string, Kept[]>();
  const paidIn = (installment: string) => payments.get(installment) ?? [];
  let made = 0;

  /** Como se outra pessoa tivesse registrado o pagamento. */
  function pay(installment: string, input: Payment) {
    made += 1;
    payments.set(installment, [...paidIn(installment), { ...input, order: made }]);
  }

  return {
    paidIn,
    pay,
    /** O que já saiu para esta parcela. */
    paidOf: (installment: string) => total(paidIn(installment)),
    /**
     * Cada baixa é uma saída no dia em que foi feita, ou uma entrada, se a parcela é a receber. O que
     * falta nela é o que a parcela deve hoje.
     */
    linesOf: (due: Line): Line[] =>
      paidIn(due.id).map(({ order, day, amountCents }) => ({
        ...due,
        id: id(95e10 + order),
        version: 1,
        originId: due.id,
        kind: due.kind === "receivable" ? "received" : "paid",
        day,
        amountCents,
      })),
    /** A parcela paga continua no gasto, cobre o que foi pago, e o gasto não muda de tipo nem sai. */
    blocks(now: Schemas["ExpensePlan"] | undefined, input: Schemas["Review"]) {
      const paid = now?.installments.filter(({ id = "" }) => paidIn(id).length) ?? [];
      if (!paid.length || input.decision !== "correct") return paid.length > 0;
      const { treatment, installments } = input.expensePlan ?? {};
      return (
        treatment?.type !== now?.treatment.type ||
        paid.some(({ id = "" }) => {
          const kept = installments?.find((one) => one.id === id);
          return !kept || kept.amountCents < total(paidIn(id));
        })
      );
    },
    answer({ path, body, role, once }: Ask, lines: () => Line[]): Reply | null {
      const [, about] = /^POST \/api\/installments\/([^/]+)\/payments$/.exec(path) ?? [];
      if (!about) return null;
      if (role === "field") return refuse(403, "FORBIDDEN");
      if (!isPayment(body)) return refuse(400, "INVALID_INPUT");
      const { expectedVersion, day, amountCents } = body;
      return once(() => {
        const due = lines().find(
          ({ id, kind }) => id === about && (kind === "payable" || kind === "receivable"),
        );
        if (!due) return refuse(404, "NOT_FOUND");
        if (expectedVersion !== due.version) return refuse(409, "VERSION_CONFLICT");
        const receiving = due.kind === "receivable";
        const now = receiving ? settlements.today() : today;
        if (day > now) return refuse(422, "FUTURE_DAY");
        if (amountCents > (due.remainingCents ?? 0)) return refuse(422, "INVALID_STATE");
        pay(about, { day, amountCents });
        if (receiving) settlements.receive(due, amountCents);
        const receipt: Schemas["Receipt"] = {
          id: about,
          version: due.version + 1,
          receivedAt: `${now}T19:35:00.000Z`,
        };
        return { status: 201, body: receipt };
      });
    },
  };
}

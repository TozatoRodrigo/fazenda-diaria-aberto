import type { components } from "../contrato/generated.js";

// As duas únicas contas da comparação que são da tela: a diferença entre duas ofertas e a soma de
// lotes pela referência. Só inteiros. Todo o resto vem pronto do servidor.

type Schemas = components["schemas"];
export type Estimate = Schemas["Estimate"];
export type Comparison = Schemas["ComparisonResult"];

/** “80,5” sacas são 80500 milésimos. O contrato manda no máximo três casas. */
function thousandths(quantity: string) {
  const [whole = "", part = ""] = quantity.split(".");
  return BigInt(whole + part.padEnd(3, "0"));
}

/** Ao centavo, com meio centavo para cima. */
function perUnit(cents: number, quantity: string) {
  const parts = thousandths(quantity);
  return Number((2000n * BigInt(cents) + parts) / (2n * parts));
}

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

/** O dia em que a oferta termina de ser paga. As parcelas podem vir em qualquer ordem. */
function lastDay({ expected }: Estimate) {
  const days = expected.map(({ dueOn }) => dayNumber(dueOn));
  return days.length > 0 ? Math.max(...days) : null;
}

export type Gap = {
  /** A oferta que deixa mais. Com líquidos iguais, a primeira. */
  lead: Estimate;
  cents: number;
  /** Nulo com líquidos iguais, ou se nada foi aceito. */
  perUnitCents: number | null;
  /** Quantos dias a mais `lead` leva. Negativo é antes. Nulo se uma delas não deixa nada a receber. */
  days: number | null;
  /** Alguma é paga em mais de uma vez, e os dias comparam a última parcela de cada uma. */
  parts: boolean;
};

/** Só entre duas contas completas da mesma resposta, feitas para a mesma quantidade. */
export function gapBetween(first: Estimate, second: Estimate, quantity: string): Gap | null {
  if (first.status !== "estimate" || second.status !== "estimate") return null;
  if (first.netCents === null || second.netCents === null) return null;
  const [lead, rest] = second.netCents > first.netCents ? [second, first] : [first, second];
  const cents = Math.abs(first.netCents - second.netCents);
  const [mine, other] = [lastDay(lead), lastDay(rest)];
  return {
    lead,
    cents,
    perUnitCents: cents && thousandths(quantity) ? perUnit(cents, quantity) : null,
    days: mine === null || other === null ? null : mine - other,
    parts: first.expected.length > 1 || second.expected.length > 1,
  };
}

export type Subtotal = { cents: number | null; calculated: number; of: number };

/**
 * Soma do bruto de referência, com cada lote uma vez. Oferta nunca entra. O lote sem conta fica de
 * fora e aparece na contagem. Nada se soma entre respostas que não são da mesma seleção: produtos ou
 * dias diferentes, ou o mesmo lote em duas versões ou quantidades.
 */
export function subtotalOf(answers: Comparison[]): Subtotal | null {
  const [first] = answers;
  const lots = new Map<string, Comparison>();
  for (const answer of answers) {
    const { subject, reference } = answer;
    if (!("lotId" in subject) || !reference) return null;
    const known = lots.get(subject.lotId);
    if (
      subject.product !== first?.subject.product ||
      reference.asOf !== first.reference?.asOf ||
      (known && JSON.stringify(known.subject) !== JSON.stringify(subject))
    )
      return null;
    lots.set(subject.lotId, answer);
  }
  const values = [...lots.values()].flatMap(({ coverage, reference }) =>
    coverage?.calculated && reference?.grossCents != null ? [reference.grossCents] : [],
  );
  if (lots.size === 0) return null;
  return {
    cents: values.length > 0 ? values.reduce((sum, value) => sum + value, 0) : null,
    calculated: values.length,
    of: lots.size,
  };
}

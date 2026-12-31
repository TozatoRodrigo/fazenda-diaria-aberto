import type { Problem, Rule } from "./api.js";
import { exceeds, factsOf, needsWeight, unitOf } from "./deliveries-api.js";
import { words } from "./delivery-check.text.js";
import { NumberField, Refused } from "./form.js";
import type { Say } from "./language.js";
import { Icon } from "./parts.js";
import type { Sale } from "./sales-api.js";

// O que a entrega pela venda e a aprovação de uma saída têm em comum: os extras de cada produto e a conferência.

type ExtraProps = {
  value: string;
  error: Say | undefined;
  write: (typed: string) => void;
};

/** Só o preço por arroba obriga a carcaça. Nos outros ela pode esperar o acerto. */
export const Weight = ({ sale, value, error, write }: ExtraProps & { sale: Sale }) => (
  <NumberField
    id="carcass"
    label={words().carcass}
    hint={needsWeight(sale) ? words().allHeads : words().allHeadsOrBlank}
    value={value}
    error={error ?? false}
    onType={(typed) => write(typed)}
  />
);

export const Accepted = ({ value, error, write }: ExtraProps) => (
  <NumberField
    id="accepted"
    label={words().accepted}
    hint={words().acceptedLater}
    value={value}
    error={error ?? false}
    onType={(typed) => write(typed)}
  />
);

export const arrive = (title: HTMLElement | null) => title?.focus();
export const reveal = (notice: HTMLElement | null) => notice?.scrollIntoView({ block: "nearest" });

type CheckProps = {
  sale: Sale;
  delivery: Parameters<typeof factsOf>[0];
  accepted: string | null;
  /** Esta entrega já tirou o físico do lote, em um registro conferido antes. */
  gone: boolean;
  /** O nível do título, conforme o que vem antes dele na tela. */
  heading: "h3" | "h4";
};
/** O que vai ser gravado, à vista uma última vez. */
export function Check({ sale, delivery, accepted, gone, heading: Title }: CheckProps) {
  const t = words();
  const { quantity, unit } = delivery;
  const facts = factsOf(delivery, accepted, sale.reservedRemaining);
  const disputed = unit === "litre" && accepted !== null && exceeds(quantity, accepted);
  const tank = unitOf(sale) === "litre";
  const leaving = gone
    ? tank
      ? t.goneFromTank
      : t.goneFromLot
    : tank
      ? t.leavesTank
      : t.leavesLot;
  return (
    <>
      <Title id="delivery-task" ref={arrive} tabIndex={-1}>
        {t.title}
      </Title>
      <dl className="lot-details">
        {facts.map((fact) => (
          <div key={facts.indexOf(fact)}>
            <dt>{fact[0]}</dt>
            <dd>{fact[1]}</dd>
          </div>
        ))}
      </dl>
      <p>
        {leaving}
        {disputed && ` ${t.disputed}`} {t.noReceipt}
      </p>
      <p className="delivery-final">
        <Icon name="alert" />
        <strong>{t.final}</strong>
      </p>
    </>
  );
}

export const Unsure = ({ refusal }: { refusal: Problem | Rule | null }) => (
  <div ref={reveal}>
    <Refused title={words().unsure} refusal={refusal ?? "NO_ANSWER"} texts={words().waiting} />
  </div>
);

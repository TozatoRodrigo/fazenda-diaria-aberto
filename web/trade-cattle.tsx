import {
  Day,
  Heads,
  Herds,
  herdFacts,
  herdFields,
  herdNames,
  isHerd,
  missingHerd,
  placeOfHerd,
  readHerd,
  tellHeads,
  tellLot,
  wrongHerd,
} from "./cattle-fields.js";
import { words as herds } from "./cattle-fields.text.js";
import type { Place } from "./cipher.js";
import { Choices, Leaving } from "./form.js";
import { Icon } from "./parts.js";
import { dayKey, nameDay } from "./time.js";
import type { FieldsProps, MoreProps, Of, Read, Trade } from "./trade.js";
import { words as common } from "./trade.text.js";
import { words } from "./trade-cattle.text.js";
import type { Fields } from "./work-draft.js";

type Moved = Of<"cattle_in" | "cattle_out">;
const moves = ["cattle_in", "cattle_out"] as const satisfies Moved["kind"][];
const isMove = (kind: unknown): kind is Moved["kind"] => moves.some((move) => move === kind);

/** Entrada e saída mudam o saldo para lados opostos, por isso a tela não sugere nenhuma. */
export function readCattle(fields: Fields, places: Place[] | null): Read<Moved> {
  const { errors, day, place, herd } = readHerd(fields, places, "move");
  const { kind } = fields;
  if (!isMove(kind)) return { errors: { kind: words().noMove, ...errors } };
  if (Object.keys(errors).length) return { errors };
  return { work: { day, place, operation: { kind, ...herd } } };
}

function CattleFields({ correcting, ...props }: FieldsProps) {
  const { fields, errors, write } = props;
  const t = words();
  return (
    <>
      {!correcting && (
        <Choices
          id="kind"
          label={t.what}
          options={moves.map((move) => [move, t.moves[move]] as const)}
          value={isMove(fields.kind) ? fields.kind : null}
          onPick={(kind) => write({ kind })}
          error={errors.kind ?? false}
        />
      )}
      <div className="work-quantity">
        <Heads {...props} correcting={correcting} label={t.howMany}>
          <span aria-hidden="true">{t.unit}</span>
        </Heads>
        <Leaving />
      </div>
      <Herds {...props} />
      <Day {...props} label={t.day} />
    </>
  );
}

/**
 * O servidor só baixa as cabeças para vender. Gado que entrou, ou que voltou porque a saída foi
 * corrigida, espera a gestão dizer quantas são.
 */
function ToSell({ entry: { operation }, lots: [lot] }: MoreProps) {
  if (!isMove(operation.kind) || lot?.definition.product !== "beef") return null;
  const { eligibleHeads } = lot.definition;
  const t = words();
  return (
    <section className="to-sell" aria-labelledby="to-sell">
      <h2 id="to-sell">{t.toSell}</h2>
      <p>
        {eligibleHeads === null ? t.unknownToSell : t.readyToSell(tellHeads(eligibleHeads))}{" "}
        {operation.kind === "cattle_in" ? t.entersLater : t.neverGrows}
      </p>
      <a className="link" href={`#/lotes/${lot.id}/venda`}>
        {t.setToSell}
        <Icon name="arrow" />
      </a>
    </section>
  );
}

/** Gado que entra em um lote ou sai dele, contado em cabeças inteiras. */
export const cattle: Trade<Moved> = {
  kinds: ["cattle_in", "cattle_out"],
  image: "/beef.svg",
  form: () => words().form,
  words: () => words().words,
  stock: true,

  suggest: () => ({ day: dayKey() }),
  Fields: CattleFields,
  read: readCattle,
  fieldsOf: (moved) => ({ kind: moved.kind, ...herdFields(moved) }),
  wrong(refusal, moved) {
    if (refusal === "INVALID_DESTINATION") return { lotId: herds().notCattleField };
    return refusal === "INCOMPLETE_DATA" ? wrongHerd(moved) : null;
  },

  is: isHerd,
  lots: ({ lotId }) => (lotId ? [lotId] : []),
  effects: ({ kind, lotId: lot, heads }) =>
    lot && heads
      ? [
          {
            lot,
            quantity: String(heads),
            unit: "head",
            direction: kind === "cattle_in" ? "in" : "out",
          },
        ]
      : [],
  summary: (moved, place) => ({
    title: words().titles[moved.kind](moved.heads ? tellHeads(moved.heads) : null),
    place: placeOfHerd(moved, place),
  }),
  facts: (moved, nameOf) => herdFacts(words().heads, moved, nameOf),
  tell: (moved, nameOf) => [
    words().names[moved.kind],
    moved.heads ? tellHeads(moved.heads) : herds().noCount,
    tellLot(moved, nameOf),
  ],
  missing: missingHerd,
  missingNames: herdNames,
  search: () => ({ activity: "beef", kind: "production" }),

  why(refusal, { kind }, opened) {
    const t = words();
    switch (refusal) {
      case "BEFORE_OPENING":
        return [t.counted[kind], t.countedText(opened && nameDay(opened))];
      case "INSUFFICIENT_STOCK":
        return t.short[kind];
      case "INVALID_DESTINATION":
        return [herds().notCattle, common().otherLot];
      default:
        return null;
    }
  },
  More: ToSell,
};

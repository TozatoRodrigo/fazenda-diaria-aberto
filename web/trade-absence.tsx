import { isDay } from "./api.js";
import { Day } from "./cattle-fields.js";
import { Choices, Leaving } from "./form.js";
import { type Activity, activities, fronts, isActivity, wrongDay } from "./lots-api.js";
import { Icon } from "./parts.js";
import { dayKey } from "./time.js";
import type { MoreProps, Of, Trade } from "./trade.js";
import { words as common } from "./trade.text.js";
import { words } from "./trade-absence.text.js";
import type { Fields } from "./work-draft.js";

type Absence = Of<"no_activity">;

/** Aprovar o registro não confere a atividade: isso é uma decisão do dia inteiro. */
const OpenDay = ({ entry }: MoreProps) => (
  <div>
    <p>{entry.state === "pending" ? words().openDayPending : words().openDay}</p>
    <a className="link" href={`#/dia/${entry.day}`}>
      {words().goToDay}
      <Icon name="arrow" />
    </a>
  </div>
);

/**
 * O dia sem movimento: a atividade e o dia, nada mais. A equipe não fica sabendo se há registro de
 * outra pessoa: o que a tela diz antes, depois de guardar e na devolução é sempre igual.
 */
export const absence: Trade<Absence> = {
  kinds: ["no_activity"],
  form: () => words().form,
  words: () => ({ ...words().words, lots: null }),
  stock: false,

  suggest: () => ({ day: dayKey() }),
  Fields: ({ fields, errors, write }) => (
    <>
      <div>
        <Choices<Activity>
          id="activity"
          label={words().activity}
          hint={words().when}
          options={fronts.map((one) => [one, activities()[one]])}
          value={isActivity(fields.activity) ? fields.activity : null}
          error={errors.activity ?? false}
          onPick={(activity) => write({ activity })}
        />
        <Leaving />
      </div>
      <Day label={words().form.caps} fields={fields} errors={errors} write={write} />
    </>
  ),
  read({ activity, day = "" }) {
    const errors: Fields = {};
    if (!isActivity(activity)) errors.activity = words().noActivity;
    const wrong = wrongDay(day, "idle", dayKey());
    if (wrong) errors.day = wrong();
    if (!isActivity(activity) || wrong || !isDay(day)) return { errors };
    return { work: { day, place: null, operation: { kind: "no_activity", activity } } };
  },
  fieldsOf: ({ activity }) => ({ activity }),

  is: ({ activity }) => isActivity(activity),
  lots: () => [],
  effects: () => [],
  summary: ({ activity }) => ({ title: words().form.caps, detail: activities()[activity] }),
  facts: ({ activity }) => [[words().activity, activity, activities()[activity]]],
  tell: ({ activity }) => [words().idle, activities()[activity]],
  missing: () => [],
  missingNames: () => ({}),
  search: ({ activity }) => ({ activity, kind: "no_activity" }),

  undo: () => ({ title: words().undo, name: common().linkOriginal }),
  why: (refusal, { activity }, _opened, { task }) =>
    refusal === "INVALID_STATE" && (task === "approve" || task === "correct")
      ? [common().refused, words().refused(activities()[activity])]
      : null,
  Notice: OpenDay,
  More: OpenDay,
};

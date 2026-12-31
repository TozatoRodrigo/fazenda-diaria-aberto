import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { Farm, Problem, Receipt, Rule } from "./api.js";
import {
  Choices,
  Field,
  type FieldProps,
  focusWrong,
  Leaving,
  NumberField,
  Refused,
  readDay,
  Select,
  SendForm,
  useOnWay,
  useSending,
} from "./form.js";
import type { FormControl } from "./forms.js";
import { count, listOf, money, written } from "./numbers.js";
import { Icon, Title, Waiting } from "./parts.js";
import { keepPlace } from "./place.js";
import { words } from "./quote-form.text.js";
import {
  type Draft,
  gapOf,
  type Kind,
  type Payment,
  percent,
  pricedBy,
  products,
  type QuoteInput,
  readDraft,
  type Status,
  saveQuote,
  sumShares,
  type Unit,
  unitOf,
  units,
} from "./quotes-api.js";
import { useStore } from "./store.js";

/** As respostas de um custo, na ordem em que aparecem para escolher. */
const statuses: readonly Status[] = ["unknown", "included", "none", "extra"];

// Formato errado ou regra da fazenda: para a pessoa é a mesma recusa, com o que ela escreveu à vista.
function textsFor(): Partial<Record<Problem | Rule, string>> {
  const { rejected, repeated } = words();
  return {
    INVALID_INPUT: rejected,
    REFUSED: rejected,
    INCOMPATIBLE_UNIT: rejected,
    INCOMPLETE_DATA: rejected,
    INVALID_STATE: rejected,
    EXPIRED_OFFER: rejected,
    FUTURE_DAY: rejected,
    KEY_CONFLICT: repeated,
  };
}

/** Número do próximo item de uma lista do formulário. Não se repete quando um deles sai. */
const nextId = (list: { id: number }[]) => Math.max(0, ...list.map(({ id }) => id)) + 1;

/**
 * Uma referência ou uma oferta nova. Fechado, o formulário some da tela e guarda a chave do envio:
 * voltar depois de uma resposta perdida não grava de novo.
 */
export function QuoteForm({ farm, kind, open, held, onSaved, onConflict }: Props) {
  const draft = useStore(held).fields;
  const { busy, refusal, send } = useSending(held);
  const form = useRef<HTMLFormElement>(null);
  const [tries, setTries] = useState(0);
  // O foco vai ao primeiro campo errado depois que os erros estão na tela.
  useEffect(() => {
    if (tries) focusWrong(form.current);
  }, [tries]);

  if (!open) return null;
  const t = words();
  const mine = t[kind];
  const read = readDraft(kind, draft);
  const wrong = tries ? read.wrong : [];
  const error = (id: string) => wrong.find((one) => one.id === id)?.text ?? false;
  // O que está sendo enviado não muda no caminho: a mudança sumiria quando a gravação desse certo.
  const change = (part: Partial<Draft>) => {
    if (!busy) held.write((before) => ({ ...before, ...part }));
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    const { input } = read;
    if (!input) {
      setTries(tries + 1);
      return;
    }
    void send(
      (key) => saveQuote(farm, input, key),
      (receipt) => {
        setTries(0);
        onSaved(input, receipt);
      },
    );
  }

  /** Campo de texto ligado ao rascunho pelo nome. */
  const text = (id: TextField, label: string, more: Partial<FieldProps> = {}) => (
    <Field
      {...more}
      id={id}
      label={label}
      error={error(id)}
      autoComplete="off"
      dir="auto"
      lang=""
      value={draft[id]}
      onChange={({ currentTarget }) => change({ [id]: currentTarget.value })}
    />
  );
  const day = (id: "quotedOn" | "validThrough", label: string, hint?: string) => (
    <Field
      {...(hint && { hint })}
      id={id}
      label={label}
      error={error(id)}
      type="date"
      value={shownDay(draft[id])}
      onChange={({ currentTarget }) => change({ [id]: readDay(currentTarget) })}
    />
  );
  const unit = unitOf(draft);
  const extras = { draft, change, error };

  return (
    <main className="content quote-form">
      <a className="link return" href="#/precos">
        <Icon name="back" />
        {t.back}
      </a>
      <Title>{mine.title}</Title>
      <p className="muted">{mine.about}</p>
      <SendForm busy={busy} noValidate onSubmit={submit} ref={form}>
        <div className="parts" ref={keepPlace}>
          <Part title={kind === "offer" ? t.price.ofOffer : t.price.title}>
            {kind === "offer" && text("buyer", t.price.buyer, { hint: t.price.buyerHint })}
            <Choices
              id="product"
              label={t.price.product}
              options={products()}
              value={draft.product}
              onPick={(product) => change({ product, unit: null })}
              error={error("product")}
            />
            {draft.product && units[draft.product].length > 1 && (
              <Choices
                id="unit"
                label={t.price.unit}
                options={units[draft.product].map((one): [Unit, string] => [one, pricedBy(one)])}
                value={unit}
                onPick={(picked) => change({ unit: picked })}
                error={error("unit")}
              />
            )}
            <NumberField
              id="price"
              label={unit ? t.price.per(pricedBy(unit)) : t.price.title}
              hint={t.price.hint}
              error={error("price")}
              value={draft.price}
              onType={(price) => change({ price })}
            />
            {text("category", t.price.category, { hint: t.price.categoryHint })}
          </Part>

          <Part title={t.dates.title}>
            {day("quotedOn", kind === "offer" ? t.dates.ofOffer : t.dates.ofPrice)}
            <Choices
              id="until"
              label={t.dates.until}
              options={[
                ["day", t.dates.day],
                ["none", t.dates.none],
              ]}
              value={draft.until}
              onPick={(until) => change({ until })}
            />
            {draft.until === "day" ? (
              day("validThrough", t.dates.last, t.dates.lastHint)
            ) : (
              <p className="callout">{t.dates.notToday}</p>
            )}
          </Part>

          {kind === "offer" && (
            <Part title={t.payments.title}>
              <Payments {...extras} />
            </Part>
          )}

          <Part title={t.origin.title}>
            {text("market", t.origin.market, { hint: t.origin.marketHint })}
            {text("source", t.origin.source, {
              hint: kind === "offer" ? t.origin.ofOffer : t.origin.ofPrice,
            })}
            {text("conditions", t.origin.conditions, { hint: t.origin.conditionsHint })}
            {text("quality", t.origin.quality, { hint: t.origin.qualityHint })}
          </Part>

          {kind === "offer" && (
            <Part title={t.extras.title} about={t.extras.about}>
              <Charge
                {...extras}
                name="freight"
                label={t.extras.freight}
                amount={t.extras.freightValue}
              />
              <Charge
                {...extras}
                name="commission"
                label={t.extras.commission}
                amount={t.extras.commissionValue}
              />
              <Charge
                {...extras}
                name="bonus"
                label={t.extras.bonus}
                amount={t.extras.bonusValue}
              />
              <Discounts {...extras} />
            </Part>
          )}
        </div>

        {wrong.length > 1 && (
          <p className="error" role="alert">
            <Icon name="alert" />
            {t.check(count(wrong.length), listOf(wrong.map(({ name }) => name)))}
          </p>
        )}
        {refusal && (
          <Refused
            title={
              refusal === "NO_ANSWER"
                ? t.unsure
                : refusal === "KEY_CONFLICT"
                  ? mine.arrived
                  : mine.refused
            }
            refusal={refusal}
            texts={textsFor()}
          >
            {refusal === "KEY_CONFLICT" && (
              <button type="button" onClick={onConflict}>
                {t.seeList}
              </button>
            )}
          </Refused>
        )}
        <Leaving />
        <div className="actions">
          <button type="submit" className="primary" aria-disabled={busy}>
            {busy ? t.saving : mine.save}
          </button>
        </div>
        <Waiting>{busy && t.saving}</Waiting>
      </SendForm>
    </main>
  );
}
type Props = {
  farm: Farm;
  kind: Kind;
  open: boolean;
  /** O escrito e a chave do envio, guardados no endereço deste formulário. */
  held: FormControl<Draft>;
  onSaved: (input: QuoteInput, receipt: Receipt) => void;
  /** Os dados mudaram depois de um envio que já tinha chegado. O próximo envio usa outra chave. */
  onConflict: () => void;
};
type TextField = "buyer" | "category" | "market" | "source" | "conditions" | "quality";
type Extras = {
  draft: Draft;
  change: (part: Partial<Draft>) => void;
  error: (id: string) => string | false;
};

/** O campo de data só aceita um dia que existe. O que a pessoa digitou continua no próprio campo. */
const shownDay = (day: string) => (day === "impossible" ? "" : day);

const Part = ({ title, about, children }: PartProps) => (
  <section>
    <div>
      <h2>{title}</h2>
      {about && <p className="muted">{about}</p>}
    </div>
    <div className="fields">{children}</div>
  </section>
);
type PartProps = { title: string; about?: string; children: ReactNode };

/** Quando paga e quanto em cada dia. O total acompanha o que a pessoa escreve. */
function Payments({ draft: { payments }, change, error }: Extras) {
  const add = useRef<HTMLButtonElement>(null);
  const sending = useOnWay();
  const sum = sumShares(payments);
  const t = words().payments;
  const put = (id: number, part: Partial<Payment>) =>
    change({ payments: payments.map((one) => (one.id === id ? { ...one, ...part } : one)) });
  function addOne() {
    if (sending) return;
    const id = nextId(payments);
    // A parcela nova já vem com o que falta.
    const share = sum < 10_000 ? written(String((10_000 - sum) / 100)) : "";
    change({ payments: [...payments, { id, dueOn: "", share }] });
    focusSoon(`due-${id}`);
  }
  return (
    <>
      {payments.map(({ id, dueOn, share }, index) => (
        <fieldset key={id} className="couple">
          <legend>{payments.length > 1 ? t.nth(count(index + 1)) : t.single}</legend>
          <Field
            id={`due-${id}`}
            label={t.day}
            error={error(`due-${id}`)}
            type="date"
            value={shownDay(dueOn)}
            onChange={({ currentTarget }) => put(id, { dueOn: readDay(currentTarget) })}
          />
          <NumberField
            id={`share-${id}`}
            label={t.share}
            error={error(`share-${id}`)}
            value={share}
            onType={(typed) => put(id, { share: typed })}
          />
          {payments.length > 1 && (
            <button
              type="button"
              className="quiet"
              aria-disabled={sending}
              onClick={() => {
                if (sending) return;
                change({ payments: payments.filter((one) => one.id !== id) });
                add.current?.focus();
              }}
            >
              <Icon name="close" />
              {t.drop(count(index + 1))}
            </button>
          )}
        </fieldset>
      ))}
      <div className="shares">
        <p role="status" className={sum === 10_000 ? "whole-sum" : "late"}>
          <strong>{t.total(percent(sum))}</strong> {gapOf(sum)}
        </p>
        {payments.length < 120 && (
          <button type="button" ref={add} aria-disabled={sending} onClick={addOne}>
            <Icon name="plus" />
            {t.more}
          </button>
        )}
      </div>
    </>
  );
}

/** Frete, comissão ou bônus. O valor só é pedido quando vem por fora do preço. */
function Charge({ draft, change, error, name, label, amount }: ChargeProps) {
  const { status, value } = draft[name];
  return (
    <div className="charge">
      <Select
        id={name}
        label={label}
        value={status}
        onChange={({ currentTarget }) =>
          change({ [name]: { status: statusOf(currentTarget.value), value } })
        }
      >
        <StatusOptions />
      </Select>
      {status === "extra" && (
        <NumberField
          id={`${name}-value`}
          label={amount}
          hint={name === "commission" ? words().extras.rate : words().extras.total}
          error={error(`${name}-value`)}
          value={value}
          onType={(typed) => change({ [name]: { status, value: typed } })}
        />
      )}
    </div>
  );
}
type ChargeProps = Extras & {
  name: "freight" | "commission" | "bonus";
  label: string;
  amount: string;
};

const StatusOptions = () =>
  statuses.map((status) => (
    <option key={status} value={status}>
      {words().charges[status]}
    </option>
  ));
const statusOf = (value: string): Status =>
  statuses.find((status) => status === value) ?? "unknown";

function Discounts({ draft: { discounts, discountList }, change, error }: Extras) {
  const t = words().extras;
  const add = useRef<HTMLButtonElement>(null);
  const sending = useOnWay();
  const put = (id: number, part: { label?: string; value?: string }) =>
    change({
      discountList: discountList.map((one) => (one.id === id ? { ...one, ...part } : one)),
    });
  function addOne() {
    if (sending) return;
    const id = nextId(discountList);
    change({ discountList: [...discountList, { id, label: "", value: "" }] });
    focusSoon(`label-${id}`);
  }
  return (
    <div className="charge">
      <Select
        id="discounts"
        label={t.discounts}
        value={discounts}
        onChange={({ currentTarget }) => change({ discounts: statusOf(currentTarget.value) })}
      >
        <StatusOptions />
      </Select>
      {discounts === "extra" && (
        <>
          {discountList.map(({ id, label, value }, index) => (
            <fieldset key={id} className="couple">
              <legend>{discountList.length > 1 ? t.nth(count(index + 1)) : t.discount}</legend>
              <Field
                id={`label-${id}`}
                label={t.what}
                error={error(`label-${id}`)}
                autoComplete="off"
                dir="auto"
                lang=""
                value={label}
                onChange={({ currentTarget }) => put(id, { label: currentTarget.value })}
              />
              <NumberField
                id={`discount-${id}`}
                label={t.value}
                error={error(`discount-${id}`)}
                value={value}
                onType={(typed) => put(id, { value: typed })}
              />
              {discountList.length > 1 && (
                <button
                  type="button"
                  className="quiet"
                  aria-disabled={sending}
                  onClick={() => {
                    if (sending) return;
                    change({ discountList: discountList.filter((one) => one.id !== id) });
                    add.current?.focus();
                  }}
                >
                  <Icon name="close" />
                  {t.drop(count(index + 1))}
                </button>
              )}
            </fieldset>
          ))}
          {discountList.length < 20 && (
            <button type="button" ref={add} aria-disabled={sending} onClick={addOne}>
              <Icon name="plus" />
              {t.more}
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** O campo só existe depois que a tela desenha a linha nova. */
const focusSoon = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus());

/** “Comprador A, R$ 840 por saca de 60 kg”, para a confirmação. */
export function nameOf({ price, ...input }: QuoteInput) {
  const t = words();
  const who = input.kind === "offer" ? t.ofBuyer(input.buyerAlias) : input.category;
  return t.named(who, money(price.unitPriceCents), pricedBy(price.unit));
}

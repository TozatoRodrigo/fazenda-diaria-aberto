import {
  type ComponentProps,
  createContext,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  useContext,
  useEffect,
  useState,
} from "react";
import { type Problem, type Rule, refusalOf, suspicionsOf } from "./api.js";
import { words } from "./form.text.js";
import { createForms, type FormControl } from "./forms.js";
import { language, type Say } from "./language.js";
import { asDraft, asTyped, exampleFor } from "./numbers.js";
import { Icon } from "./parts.js";
import { useStore } from "./store.js";

/**
 * A saída foi pedida e ainda não teve resposta. O que entrasse nos campos agora sumiria sem aviso,
 * por isso eles só mostram o que já têm. Se a saída não for confirmada, eles soltam. Quem usa um
 * campo que não está neste arquivo, como `textarea`, lê `useLocked`.
 */
export const Locked = createContext(false);
export const useLocked = () => useContext(Locked);

/**
 * O formulário está sendo enviado. O que entrasse agora não iria no pedido, por isso os campos ficam
 * travados, com a cara de travados, até a resposta. A lista e as escolhas não usam `disabled`, que
 * tiraria o foco de quem enviou por elas. Quem recusa a mudança é o próprio formulário. O botão que
 * mexe nos campos, como o de mais uma parcela, lê `useOnWay`.
 */
export const Sending = createContext(false);
export const useOnWay = () => useContext(Sending);

/** O formulário que trava os próprios campos durante o envio. */
export const SendForm = ({ busy, ...form }: { busy: boolean } & ComponentProps<"form">) => (
  <Sending value={busy}>
    <form {...form} />
  </Sending>
);

/** O motivo da trava, à vista de todos. Um por formulário, logo abaixo do campo ou antes do botão. */
export const Leaving = () => (
  <p className="leaving" role="status">
    {useLocked() && words().leaving}
  </p>
);

/** O erro que fica guardado é a função que o escreve: ele muda de idioma junto com a tela. */
type Told = { id: string; label: string; hint?: ReactNode; error?: string | false | Say };

const about = ({ id, hint, error }: Told) => ({
  "aria-invalid": Boolean(error),
  "aria-describedby":
    [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined,
});
const Hint = ({ id, hint }: Told) =>
  hint && (
    <p id={`${id}-hint`} className="hint">
      {hint}
    </p>
  );
const Wrong = ({ id, error }: Told) =>
  error && (
    <p id={`${id}-error`} className="error" role="alert">
      <Icon name="alert" />
      {typeof error === "function" ? error() : error}
    </p>
  );

/** Campo com nome, ajuda e erro. O erro fica logo abaixo e o leitor de tela o lê junto do campo. */
export function Field({ id, label, hint, error, children, ...input }: FieldProps) {
  const told: Told = { id, label, ...(hint && { hint }), ...(error && { error }) };
  const sending = useOnWay();
  const readOnly = useLocked() || sending || input.readOnly;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <Hint {...told} />
      <div className="line">
        <input {...input} readOnly={readOnly} id={id} name={id} {...about(told)} />
        {children}
      </div>
      <Wrong {...told} />
    </div>
  );
}
export type FieldProps = Told & {
  children?: ReactNode;
} & InputHTMLAttributes<HTMLInputElement>;

/**
 * Campo de quantidade ou dinheiro. Mostra e recebe a vírgula e o ponto do jeito do idioma, e quem o
 * usa só vê a escrita do rascunho. O número que tem duas leituras é recusado com um exemplo de cada.
 * Em inglês abre o teclado comum: o de números do iPhone pode trazer só a vírgula, e faltaria o ponto
 * para escrever 13.40.
 */
export function NumberField({ value, onType, whole, error, ...field }: NumberFieldProps) {
  const example = error ? exampleFor(value, whole) : null;
  const say = typeof error === "function" ? error : () => error || "";
  return (
    <Field
      inputMode={whole ? "numeric" : language.read() === "en" ? "text" : "decimal"}
      autoComplete="off"
      {...field}
      value={asTyped(value)}
      onChange={({ target }) => onType(asDraft(target.value))}
      error={example ? () => `${say()} ${example}` : (error ?? false)}
    />
  );
}
export type NumberFieldProps = Omit<
  FieldProps,
  "value" | "onChange" | "defaultValue" | "inputMode"
> & {
  value: string;
  /** Só número inteiro, como cabeças. */
  whole?: boolean;
  onType: (draft: string) => void;
};

/** Escolha em lista do próprio aparelho. `children` são os `option`. */
export function Select({ id, label, hint, error, children, ...select }: SelectProps) {
  const told: Told = { id, label, ...(hint && { hint }), ...(error && { error }) };
  const disabled = useLocked() || select.disabled;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <Hint {...told} />
      <div className="line">
        <select
          {...select}
          disabled={disabled}
          aria-disabled={useOnWay() || undefined}
          id={id}
          name={id}
          {...about(told)}
        >
          {children}
        </select>
        <Icon name="down" />
      </div>
      <Wrong {...told} />
    </div>
  );
}
type SelectProps = Told & SelectHTMLAttributes<HTMLSelectElement>;

/** Uma escolha entre poucas, todas à vista. */
export function Choices<T extends string>({ options, value, onPick, ...told }: ChoicesProps<T>) {
  const { id, label } = told;
  return (
    <fieldset
      className="field choices"
      disabled={useLocked()}
      aria-disabled={useOnWay() || undefined}
      {...about(told)}
    >
      <legend>{label}</legend>
      <Hint {...told} />
      <div>
        {options.map(([option, name]) => (
          <label key={option}>
            <input
              type="radio"
              id={`${id}-${option}`}
              name={id}
              value={option}
              checked={option === value}
              onChange={() => onPick(option)}
            />
            {name}
          </label>
        ))}
      </div>
      <Wrong {...told} />
    </fieldset>
  );
}
type ChoicesProps<T extends string> = Told & {
  options: readonly (readonly [option: T, name: string])[];
  value: T | null;
  onPick: (option: T) => void;
};

/** Dia escolhido em um campo de data. O navegador esvazia o dia que não existe, como 31 de junho. */
export const readDay = (field: HTMLInputElement) =>
  field.validity.badInput ? "impossible" : field.value;

/** Leva o foco ao primeiro campo com erro. Chame depois que a tela mostrar os erros. */
export const focusWrong = (form: HTMLElement | null) =>
  form
    ?.querySelector<HTMLElement>(
      ":is(input, select, textarea)[aria-invalid=true], fieldset[aria-invalid=true] input",
    )
    ?.focus();

/**
 * Gravação de um formulário. Uma por vez. A chave é a mesma até dar certo, então repetir depois de
 * uma resposta perdida não grava de novo. A pessoa que mudou os campos nesse meio-tempo recebe
 * KEY_CONFLICT quando a primeira já tinha chegado.
 *
 * Com `form`, os campos e a chave esperam a pessoa que foi a outra tela e voltou. Sem ele, a chave
 * vale enquanto a tela estiver aberta.
 */
export function useSending(form?: Sent) {
  const [own] = useState(() => createForms().form("", {}));
  const sent = form ?? own;
  const { busy, refusal, suspicions } = useStore(sent);
  useEffect(() => sent.leave, [sent]);
  async function send<T>(ask: (key: string) => Promise<T>, done: (answer: T) => void) {
    const key = sent.start();
    if (!key) return;
    const answer = await ask(key).then(
      (value) => ({ value }),
      (error: unknown) => ({ refusal: refusalOf(error), suspicions: suspicionsOf(error) }),
    );
    if ("refusal" in answer) sent.settle(key, answer.refusal, answer.suspicions);
    else sent.settle(key, null);
    if ("value" in answer) done(answer.value);
  }
  return {
    busy,
    refusal,
    send,
    suspicions: refusal === "DUPLICATE_SUSPECTED" ? suspicions : undefined,
  };
}
type Sent = Omit<FormControl<object>, "write">;

/**
 * A gravação não deu certo. Os campos continuam como estavam. `texts` troca o motivo de uma
 * tela. A recusa que ninguém explica veio do sistema, então repetir igual não resolve.
 */
export function Refused({ title, refusal, texts, children }: RefusedProps) {
  const t = words();
  const reasons: Partial<Record<Problem | Rule, string>> = t.reasons;
  return (
    <div className="notice wait">
      <span className="badge">
        <Icon name={refusal === "FORBIDDEN" ? "lock" : "alert"} />
      </span>
      <div role="alert">
        <p className="strong">{title}</p>
        <p>{texts?.[refusal] ?? reasons[refusal] ?? t.unexplained}</p>
      </div>
      {children}
    </div>
  );
}
type RefusedProps = {
  title: string;
  refusal: Problem | Rule;
  texts?: Partial<Record<Problem | Rule, string>>;
  children?: ReactNode;
};

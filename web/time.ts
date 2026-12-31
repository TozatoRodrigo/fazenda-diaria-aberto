import type { Session } from "./api.js";
import { type Language, language } from "./language.js";
import { words } from "./time.text.js";

// Hora da fazenda, qualquer que seja o fuso do aparelho.
export const timeZone: Session["timeZone"] = "America/Sao_Paulo";

/** Um formato por idioma, feito uma vez só. */
export const perLanguage = <T>(make: (locale: string) => T) => {
  const made = {
    "pt-BR": make("pt-BR"),
    en: make("en-US"),
    es: make("es"),
  } satisfies Record<Language, T>;
  return () => made[language.read()];
};

const calendar = perLanguage(
  (locale) =>
    new Intl.DateTimeFormat(locale, { timeZone, day: "numeric", month: "long", year: "numeric" }),
);
const watch = new Intl.DateTimeFormat("pt-BR", {
  timeZone,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function split(format: Intl.DateTimeFormat, instant: string | number) {
  const parts = format.formatToParts(new Date(instant));
  return (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
}

/** “8 de junho”, “June 8”. O ano só aparece quando não é o atual. */
export function dayOf(instant: string | number, today = Date.now()): string {
  const part = split(calendar(), instant);
  const year = part("year");
  return year === split(calendar(), today)("year")
    ? words().day(part("day"), part("month"))
    : words().fullDay(part("day"), part("month"), year);
}

/** “16h35”, “4:35 PM” ou “16:35”. */
export function hourOf(instant: string | number): string {
  const part = split(watch, instant);
  return words().hour(Number(part("hour")), part("minute"));
}

/** A hora no meio da frase: “às 16h35”, “at 4:35 PM”, “a las 16:35”. */
export const atHour = (instant: string | number) => words().at(hourOf(instant));

const key = new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" });

/** Dia da fazenda em um instante, como o contrato e o campo de data escrevem: “2026-06-08”. */
export const dayKey = (instant: string | number = Date.now()) => key.format(new Date(instant));

/** “8 de junho” para um dia sem hora do contrato. */
export const nameDay = (day: string, today = Date.now()) => dayOf(`${day}T12:00:00-03:00`, today);

/** “junho de 2026” para um mês do contrato. */
export function nameMonth(month: string): string {
  const part = split(calendar(), `${month}-15T12:00:00-03:00`);
  return words().month(part("month"), part("year"));
}

/** O dia e a hora no meio da frase: “em 8 de junho, às 16h35”. */
export const onDay = (instant: string | number) => words().on(dayOf(instant), hourOf(instant));

/** O dia e a hora sozinhos: “8 de junho às 16h35”. */
export const dayAtHour = (instant: string | number) => `${dayOf(instant)} ${atHour(instant)}`;

const brief = new Intl.DateTimeFormat("en-US", { timeZone, day: "numeric", month: "short" });
/** O dia curto, sem o ano: “08/06”. Em inglês “08/06” seria 6 de agosto, então ele diz “Jun 8”. */
export function briefDay(instant: string | number): string {
  const [, month, day] = dayKey(instant).split("-");
  return language.read() === "en" ? brief.format(new Date(instant)) : `${day}/${month}`;
}

const weekdays = perLanguage(
  (locale) => new Intl.DateTimeFormat(locale, { timeZone, weekday: "long" }),
);
/** “Quarta-feira” para um dia sem hora do contrato. */
export function nameWeekday(day: string): string {
  const name = weekdays().format(new Date(`${day}T12:00:00-03:00`));
  return name.charAt(0).toUpperCase() + name.slice(1);
}

type Trip = { occurredAt: string; receivedAt: string };

/** “às 16h42”. O dia só aparece quando não é o mesmo em que foi anotado: “em 9 de junho, às 00h03”. */
export function arrivalOf({ occurredAt, receivedAt }: Trip): string {
  const day = dayOf(receivedAt);
  return day === dayOf(occurredAt) ? atHour(receivedAt) : words().on(day, hourOf(receivedAt));
}

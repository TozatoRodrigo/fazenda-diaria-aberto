import type { ReactNode } from "react";
import type { Problem } from "./api.js";
import { words } from "./consulted.text.js";
import { hourOf } from "./time.js";

// De quando são os dados da tela. A releitura que falha é dita nesta linha, sem aviso novo: o que está
// embaixo dela não desce.

/** Com o dado na tela, mas sem resposta nova para o que a pessoa pediu. */
export const former = (at: string | number | null) => words().former(at ? hourOf(at) : "");

export function reasonOf(problem: Problem) {
  const reasons: Partial<Record<Problem, string>> = words().reasons;
  return reasons[problem] ?? words().noAnswer;
}
/** Para as linhas longe do botão. A hora errada no aparelho não se resolve com ele. */
export const wayOut = (problem: Problem) =>
  problem === "REFUSED" ? reasonOf(problem) : `${reasonOf(problem)} ${words().refresh}`;

/** Uma hora com todos os algarismos, para medir a linha mais comprida: “22h00”, “10:00 PM”. */
export const longestHour = () => hourOf("2026-06-09T01:00:00.000Z");
/** As respostas mais compridas, com uma hora qualquer. */
const longest = (tell: (problem: Problem) => string) =>
  `${words().former(longestHour())}. ${tell("UNAVAILABLE")}`;
export const longestReason = () => longest(reasonOf);
export const longestWayOut = () => longest(wayOut);

type ConsultedProps = {
  /** Os textos mais compridos que esta linha pode ter. Ela já nasce com a altura do maior deles. */
  longest: string;
  other?: string;
  children: ReactNode;
};
export const Consulted = ({ longest, other, children }: ConsultedProps) => (
  <p role="status" className="consulted" data-longest={longest} data-other={other}>
    <span>{children}</span>
  </p>
);

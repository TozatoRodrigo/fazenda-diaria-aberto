import { useEffect, useRef } from "react";
import type { Problem, Session } from "./api.js";
import { language } from "./language.js";
import { words } from "./parts.text.js";

const lines = {
  alert: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5v5M12 16.2h.01",
  arrow: "M4 12h16m-6.5-6.5L20 12l-6.5 6.5",
  back: "M20 12H4m6.5-6.5L4 12l6.5 6.5",
  book: "M12 7C10 5.4 7 5 3 5v13c4 0 7 .4 9 2 2-1.6 5-2 9-2V5c-4 0-7 .4-9 2zm0 0v13",
  calendar:
    "M5 5.5h14a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1zM4 10.5h16M8 3v4M16 3v4",
  chart: "M4 5v15M4 7.5h15M4 12.5h10M4 17.5h6",
  check: "m5 12.5 4.5 4.5L19 7.5",
  clipboard:
    "M9 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-3M9 3.5h6v3H9zM8.5 11.5h7M8.5 15.5h5",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.5 2",
  close: "M6 6l12 12M18 6 6 18",
  down: "m5 9 7 7 7-7",
  drop: "M12 3.5c3.6 4.4 5.5 7.4 5.5 10a5.5 5.5 0 0 1-11 0c0-2.6 1.9-5.6 5.5-10z",
  external:
    "M13.5 4.5h6v6M19.5 4.5l-8.5 8.5M18 14v5a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1h5",
  home: "M3.5 11.5 12 4l8.5 7.5M6 9.5V20h12V9.5M10 20v-5.5h4V20",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.5M12 7.8h.01",
  leave: "M10 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M10 12h10m-4-4 4 4-4 4",
  lock: "M6 10.5h12a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8.5a1 1 0 0 1 1-1zM8 10.5V7a4 4 0 0 1 8 0v3.5M12 14.5v2.5",
  lot: "M12 3.5 20 7.5v9l-8 4-8-4v-9zM4 7.5l8 4 8-4M12 11.5v9",
  next: "m9 5 7 7-7 7",
  offline:
    "m4 4 16 16M2.5 9.5A15 15 0 0 1 7 6.7M11 5.6a15 15 0 0 1 10.5 3.9M6 13a10 10 0 0 1 4.5-2.5M15 11a10 10 0 0 1 3 2M9.5 16.5a4 4 0 0 1 4-.8M12 20h.01",
  person: "M12 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c0-4 3-6 7.5-6s7.5 2 7.5 6z",
  plus: "M12 5v14M5 12h14",
  price: "M3.5 11.5v-7a1 1 0 0 1 1-1h7l9 9-8 8zM7.8 7.8h.01",
  refresh: "M19.5 10A8 8 0 0 0 5 8l-1 2M4 5v5h5M4.5 14A8 8 0 0 0 19 16l1-2M20 19v-5h-5",
  sale: "M6 3.5h12v17l-3-2-3 2-3-2-3 2zM9.5 8.5h5M9.5 12.5h5",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 20.5 20.5",
  table: "M4 5h16v14H4zM4 10h16M4 14.5h16M10 10v9",
  upload: "M12 15.5V4m-4.5 4.5L12 4l4.5 4.5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4",
  weather:
    "M8 6.5V4.5M3.9 8.2 2.6 6.9M12.1 8.2l1.3-1.3M4.7 14.3a4 4 0 1 1 6.9-3.9M9.5 20h8a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.7 1A3 3 0 0 0 9.5 20z",
  wind: "M3 9h11.5a2.75 2.75 0 1 0-2.7-3.3M3 13h15.5a2.75 2.75 0 1 1-2.7 3.3M3 17h7.5a2 2 0 1 1-1.9 2.6",
  write:
    "M11 4.5H6a2 2 0 0 0-2 2V18a2 2 0 0 0 2 2h11.5a2 2 0 0 0 2-2v-5M9 15l1-3.5 7.8-7.8a1.8 1.8 0 0 1 2.5 2.5L12.5 14z",
} as const;

export function Icon({ name }: { name: keyof typeof lines }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={lines[name]} />
    </svg>
  );
}

/** Página de outro serviço. Abre em outra aba e não conta de onde a pessoa veio. */
export const External = ({ to, children }: { to: string; children: string }) => (
  <a className="link" href={to} target="_blank" rel="noreferrer" referrerPolicy="no-referrer">
    {children}
    <Icon name="external" />
    <span className="unseen"> {words().otherTab}</span>
  </a>
);

export const roleName = (role: Session["role"]) => words().roles[role];

let firstScreen = true;

/**
 * Título da tela. Recebe o foco quando a tela muda, menos na primeira que abre. A troca de idioma não
 * muda de tela: o foco e a posição ficam onde a pessoa estava.
 */
export function Title({ children }: { children: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  const spoken = language.read();
  const before = useRef(spoken);
  useEffect(() => {
    document.title = `${children} · Fazenda Diária`;
    const translated = before.current !== spoken;
    before.current = spoken;
    if (!firstScreen && !translated) {
      scrollTo(0, 0);
      title.current?.focus({ preventScroll: true });
    }
    firstScreen = false;
  }, [children, spoken]);
  return (
    <h1 ref={title} tabIndex={-1}>
      {children}
    </h1>
  );
}

/** O botão some enquanto a tela trabalha. O título evita que o foco se perca. */
export const focusTitle = () => document.querySelector("h1")?.focus({ preventScroll: true });

/** Diz ao leitor de tela a espera que os outros veem no botão. */
export const Waiting = ({ children }: { children: string | false }) => (
  <p className="unseen" role="status">
    {children}
  </p>
);

/** Falha de leitura, com o motivo. A nova tentativa fica no aviso ou em um botão logo abaixo dele. */
export function Failure({ title, problem, retry }: FailureProps) {
  const denied = problem === "FORBIDDEN";
  const t = words();
  const explanations: Partial<Record<Problem, string>> = t.explanations;
  return (
    <div className={denied ? "notice" : "notice wait"}>
      <span className="badge">
        <Icon name={denied ? "lock" : "offline"} />
      </span>
      <div role="alert">
        <p className="strong">{denied ? t.denied : title}</p>
        <p>{explanations[problem] ?? t.noAnswer}</p>
      </div>
      {retry && (
        <button
          type="button"
          onClick={() => {
            focusTitle();
            retry();
          }}
        >
          {t.retry}
        </button>
      )}
    </div>
  );
}
type FailureProps = { title: string; problem: Problem; retry?: () => void };

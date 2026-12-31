import type { Farm, Note } from "./api.js";
import { DayGlance } from "./days.js";
import type { DraftControl } from "./draft.js";
import { countNotes, excerpt } from "./note.js";
import { Failure, Icon, roleName, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import type { Owner, QueueControl } from "./queue.js";
import { createReading, useReading } from "./reading.js";
import { countGone, Ready } from "./records.js";
import { workPlace } from "./route.js";
import { sendable } from "./sendable.js";
import { words } from "./start.text.js";
import { useStore } from "./store.js";
import { arrivalOf, dayAtHour, dayOf } from "./time.js";
import { refreshToday, Today, TodaySide } from "./today.js";
import { WeatherGlance } from "./weather.js";
import { isPending, type WorkDrafts } from "./work-draft.js";
import { countKept } from "./work-summary.js";
import { offered, tellOffers } from "./works.js";

/** Começo da equipe em Anotar e da gestão em Hoje. */
export function Start({ owner, farm, draft, works, queue, today }: StartProps) {
  const { role } = owner;
  const kept = useStore(queue);
  const late = sendable(kept);
  const { lost } = kept;
  const pending = useStore(draft).text.trim() !== "";
  const drafts = useStore(works);
  const t = words();
  return (
    <main ref={keepPlace} className="start">
      {!today && <img className="landscape" src="/landscape.svg" alt="" />}
      <div className="content">
        <div className="when">
          <p className="caps">{roleName(role)}</p>
          <p>{dayOf(Date.now())}</p>
        </div>
        <Title>{today ? t.today : t.title}</Title>
        {today && farm && <WeatherGlance farm={farm} />}
        <div className="pair">
          <div className="first">
            <a className="choice" href="#/anotar/livre">
              <img src="/notepad.svg" alt="" />
              <span>
                <strong>{t.note}</strong>
                {pending ? t.goOn : t.write}
              </span>
              <Icon name="next" />
            </a>
            {!today && (
              <ul className="rows">
                {offered().map((area) => {
                  const { id, name, image, icon, forms } = area;
                  // O que ficou por salvar vem primeiro, também quando não é o primeiro formulário.
                  const begun = forms.find(({ form }) => {
                    const draft = drafts[form];
                    return draft && isPending(draft);
                  });
                  const to = (begun ?? forms[0])?.form;
                  return (
                    <li key={id}>
                      <a href={to && workPlace[to]}>
                        {image ? <img src={image} alt="" /> : icon && <Icon name={icon} />}
                        <span>
                          <strong>{name}</strong>
                          {begun ? begun.trade.form().pending : tellOffers(area)}
                        </span>
                        <Icon name="next" />
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
            {lost.length > 0 && (
              <a className="link late" href="#/registros">
                <Icon name="alert" />
                {countGone(lost)}
              </a>
            )}
            {late.length > 0 ? (
              <a className="link late" href="#/registros">
                <Icon name="clock" />
                {t.left(countKept(late))}
              </a>
            ) : (
              <Ready vault={kept.vault} />
            )}
            {today && farm && (
              <>
                <DayGlance farm={farm} also={() => refreshToday(farm)} />
                <Today farm={farm} arrived={kept.received.length}>
                  <Lists />
                </Today>
              </>
            )}
            {today && !farm && <Lists />}
            {!today && farm && (
              <a className="link" href="#/tempo">
                <Icon name="weather" />
                {t.weather}
              </a>
            )}
          </div>
          {/* A anotação que acaba de chegar entra na conta. */}
          {farm &&
            (today ? (
              <TodaySide farm={farm} arrived={kept.received.length}>
                {(newest) => <Latest farm={farm} {...newest} />}
              </TodaySide>
            ) : (
              <Latest key={kept.received.length} farm={farm} />
            ))}
        </div>
      </div>
    </main>
  );
}
type StartProps = {
  owner: Owner;
  farm: Farm | null;
  draft: DraftControl;
  works: WorkDrafts;
  queue: QueueControl;
  today: boolean;
};

const lists = [
  { to: "#/pendencias", icon: "check", name: "reviews" },
  { to: "#/lancamentos", icon: "clipboard", name: "entries" },
  { to: "#/lotes", icon: "lot", name: "lots" },
  { to: "#/coletas", icon: "drop", name: "collections" },
  { to: "#/vendas", icon: "sale", name: "sales" },
  { to: "#/gastos", icon: "chart", name: "finance" },
  { to: "#/precos", icon: "price", name: "quotes" },
] as const;

/** Os caminhos da gestão, depois do resumo. */
const Lists = () => (
  <ul className="rows">
    {lists.map(({ to, icon, name }) => (
      <li key={to}>
        <a href={to}>
          <Icon name={icon} />
          <span>
            <strong>{words().lists[name].name}</strong>
            {words().lists[name].what}
          </span>
          <Icon name="next" />
        </a>
      </li>
    ))}
  </ul>
);

/**
 * Quantas anotações este acesso alcança e a mais recente. Se falhar, escrever continua possível.
 * `newest` é a que chegou por último, quando o painel da gestão já respondeu. Enquanto falta o que
 * fica em cima, `waiting` segura a resposta: o atalho só aparece no lugar em que vai ficar.
 */
function Latest({ farm, newest, waiting = false }: LatestProps) {
  const control = useReading(() => createReading(() => farm.search(1)));
  const answer = useStore(control);
  const reading = waiting ? ({ state: "loading" } as const) : answer;
  const manager = farm.session.role === "manager";
  const page = reading.state === "ready" ? reading.value : null;
  const note = page && (newest === undefined ? page.items[0] : newest);
  const t = words();
  return (
    <section className="latest" aria-labelledby="latest">
      <div className="row">
        <h2 id="latest">{manager ? t.diary.manager : t.diary.field}</h2>
        <p role="status">
          {page ? countNotes(page.total) : reading.state === "loading" && t.loading}
        </p>
      </div>
      {reading.state === "failed" && (
        <Failure title={t.failed} problem={reading.problem} retry={control.load} />
      )}
      {page && !note && <p>{manager ? t.none : t.first}</p>}
      {note && <Preview note={note} />}
      {note && newest && <p className="muted">{t.arrived(arrivalOf(note))}</p>}
      {page && (
        <a className="link" href={note ? `#/diario/${note.id}` : "#/diario"}>
          {note ? t.open : t.see}
          <Icon name="arrow" />
        </a>
      )}
    </section>
  );
}

type LatestProps = { farm: Farm; newest?: Note | null | undefined; waiting?: boolean };

const Preview = ({ note }: { note: Note }) => (
  <div>
    <p className="muted">
      {note.author.alias} · {dayAtHour(note.occurredAt)}
    </p>
    <p className="literal" dir="auto" lang="">
      {excerpt(note.text)}
    </p>
  </div>
);

import { type ReactNode, useEffect, useState } from "react";
import type { Farm } from "./api.js";
import { former } from "./consulted.js";
import { decimal } from "./numbers.js";
import { External, Failure, Icon, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import { useReading } from "./reading.js";
import { useStore } from "./store.js";
import { atHour, briefDay, dayKey, hourOf, nameDay, nameWeekday } from "./time.js";
import { words } from "./weather.text.js";
import {
  byDay,
  createForecast,
  type Forecast,
  type Interval,
  license,
  type Outlook,
  readOutlook,
} from "./weather-api.js";

const incaper = "https://meteorologia.incaper.es.gov.br/monitoramento-ecoporanga";
const inmet = "https://avisos.inmet.gov.br/";

/** “08h” na hora cheia e “08h07” nas outras. Em inglês e espanhol, a hora sai inteira: “08:00”. */
const clock = (instant: string | number) => hourOf(instant).replace(/h00$/, "h");

/** “08/06 às 08h”. A hora não vai sozinha para a linha de baixo. */
const moment = (instant: string | number) =>
  `${briefDay(instant)} ${atHour(instant)
    .replace(/h00$/, "h")
    .replace(/ (?=[^ ]+$)/, "\u00a0")}`;

const millimetres = (rain: number) =>
  rain > 0 && rain < 0.1 ? words().lessThan : `${decimal(rain)}\u00a0mm`;

/**
 * Previsão com a hora em que a tela a lê. Os blocos que passam somem sozinhos, sem pedido novo.
 * Outro pedido só sai ao voltar para a tela com a validade vencida ou ao tocar em Atualizar.
 */
function useForecast(farm: Farm) {
  const control = useReading(() => createForecast(farm));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const look = () => setNow(Date.now());
    const back = () => {
      if (document.visibilityState !== "visible") return;
      look();
      void control.refresh();
    };
    const timer = setInterval(look, 60_000);
    document.addEventListener("visibilitychange", back);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [control]);
  return { view: useStore(control), now, load: control.load };
}

/** Previsão da região, medição do Incaper e avisos do INMET, cada um com a sua origem. */
export function Weather({ farm }: { farm: Farm }) {
  const { view, now, load } = useForecast(farm);
  const forecast = view.state === "ready" ? view.forecast : null;
  const outlook = view.state === "ready" ? readOutlook(view.forecast, now, !!view.failed) : null;
  const manager = farm.session.role === "manager";
  const t = words();
  return (
    <main className="weather content">
      <a className="link return" href={manager ? "#/hoje" : "#/anotar"}>
        <Icon name="back" />
        {manager ? t.toToday : t.toAdd}
      </a>
      <header>
        <Title>{t.title}</Title>
        <p role="status">
          {view.state === "loading" && t.loading}
          {view.state === "ready" &&
            (view.busy ? t.refreshing : t.lastChecked(told(view.forecast.checkedAt)))}
        </p>
        {view.state === "ready" && (
          <button type="button" className="quiet" aria-disabled={view.busy} onClick={load}>
            <Icon name="refresh" />
            {t.refresh}
          </button>
        )}
      </header>
      {view.state !== "loading" && (
        <div className={outlook?.coming.length ? "region" : "region bare"} ref={keepPlace}>
          {view.state === "failed" && (
            <Failure title={t.openFailed} problem={view.problem} retry={load} />
          )}
          {view.state === "ready" && view.failed && (
            <Failure title={former(view.readAt)} problem={view.failed} retry={load} />
          )}
          {forecast && outlook && <NextDay forecast={forecast} outlook={outlook} />}
          {outlook && outlook.coming.length > 0 && <Days intervals={outlook.coming} now={now} />}
          <div className="origins">
            <section aria-labelledby="measured">
              <h2 id="measured">{t.measured.title}</h2>
              <p>{t.measured.text}</p>
              <External to={incaper}>{t.measured.link}</External>
            </section>
            <section aria-labelledby="warnings">
              <h2 id="warnings">{t.warnings.title}</h2>
              <p>{t.warnings.text}</p>
              <External to={inmet}>{t.warnings.link}</External>
            </section>
            {forecast && <Source forecast={forecast} />}
          </div>
        </div>
      )}
    </main>
  );
}

const told = (instant: string | null) => (instant ? moment(instant) : words().noData);

const SampleTag = () => (
  <span className="sample">
    <Icon name="info" />
    {words().simulated}
  </span>
);

/** A origem da previsão simulada chega em português. A tela a diz no idioma de quem lê. */
const origin = (forecast: Forecast) => (forecast.sample ? words().source.simulated : forecast);

/** Chuva das próximas 24 horas, com a janela a que ela se refere e o que falta saber. */
function NextDay({ forecast, outlook }: { forecast: Forecast; outlook: Outlook }) {
  const { coming, outdated, partial, window, ended, rain } = outlook;
  const none = coming.length === 0;
  const t = words();
  return (
    <section className="next-day" aria-labelledby="next-day">
      <h2 id="next-day">{t.next}</h2>
      {none ? (
        <p className="unknown">{t.none}</p>
      ) : rain !== null && window ? (
        <>
          <p className="total">{t.total(millimetres(rain))}</p>
          <p>{t.window(moment(window.start), moment(window.end))}</p>
        </>
      ) : (
        <p className="unknown">{t.unknown}</p>
      )}
      {forecast.sample && <SampleTag />}
      {none && <p>{t.noneText}</p>}
      {!none && ended && window && <p>{t.ended(moment(window.end))}</p>}
      {!none && partial && <Doubt title={t.partial}>{t.partialText}</Doubt>}
      {!none && outdated && (
        <Doubt title={t.outdated}>
          {t.outdatedText(origin(forecast).source, told(forecast.checkedAt))}
        </Doubt>
      )}
    </section>
  );
}

const Doubt = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="step late">
    <Icon name="alert" />
    <div>
      <p className="strong">{title}</p>
      <p>{children}</p>
    </div>
  </div>
);

/** “Hoje, 8 de junho”, “Amanhã, 9 de junho”, “Quarta-feira, 10 de junho”. */
function dayTitle(day: string, now: number) {
  const named = nameDay(day, now);
  if (day === dayKey(now)) return words().today(named);
  if (day === dayKey(now + 24 * 60 * 60_000)) return words().tomorrow(named);
  return `${nameWeekday(day)}, ${named}`;
}

function Days({ intervals, now }: { intervals: Interval[]; now: number }) {
  // Chuva forte ocupa a barra inteira. Até 10 mm, a barra é a mesma em qualquer dia.
  const most = Math.max(10, ...intervals.map(({ rainMm }) => rainMm ?? 0));
  const chance = intervals.some(({ rainChancePct }) => rainChancePct !== null);
  return (
    <section className="days" aria-labelledby="days">
      <h2 id="days">{words().days}</h2>
      {!chance && <p className="muted">{words().noChance}</p>}
      {byDay(intervals, now).map(([day, blocks]) => (
        <div key={day}>
          <h3 className="day">{dayTitle(day, now)}</h3>
          <ul>
            {blocks.map((block) => (
              <Block key={block.start} block={block} most={most} chance={chance} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function Block({ block, most, chance }: { block: Interval; most: number; chance: boolean }) {
  const { start, end, rainMm, rainChancePct, temperatureC, windMps } = block;
  const t = words();
  return (
    <li>
      <strong>{t.span(clock(start), clock(end))}</strong>
      <span className="scale" aria-hidden="true">
        {rainMm !== null && <span style={{ width: `${(100 * rainMm) / most}%` }} />}
      </span>
      <span className="rain">
        {rainMm === null ? t.block.noRain : t.block.rain(millimetres(rainMm))}
      </span>
      <span className="air">
        <span>
          {temperatureC === null ? t.block.noTemperature : `${decimal(temperatureC)}\u00a0°C`}
        </span>
        <span>
          {windMps === null ? t.block.noWind : t.block.wind(`${decimal(windMps)}\u00a0m/s`)}
        </span>
        {chance && (
          <span>
            {rainChancePct === null ? t.block.noChance : t.block.chance(`${rainChancePct}%`)}
          </span>
        )}
      </span>
    </li>
  );
}

/** De onde vem, até quando vale e o que mudou em relação à fonte. */
const Source = ({ forecast }: { forecast: Forecast }) => (
  <section className="source" aria-labelledby="source">
    <h2 id="source">{words().source.title}</h2>
    {forecast.sample && <p>{words().source.invented}</p>}
    <dl>
      <div>
        <dt>{words().source.name}</dt>
        <dd>{origin(forecast).source}</dd>
      </div>
      <div>
        <dt>{words().source.credit}</dt>
        <dd>{origin(forecast).credit}</dd>
      </div>
      <div>
        <dt>{words().source.license}</dt>
        <dd>
          {forecast.licenseUrl === license ? (
            <>
              <External to={license}>CC BY 4.0</External>
              {forecast.sample && <p>{words().source.realOnly}</p>}
            </>
          ) : (
            words().noData
          )}
        </dd>
      </div>
      <div>
        <dt>{words().source.issued}</dt>
        <dd>{told(forecast.issuedAt)}</dd>
      </div>
      <div>
        <dt>{words().source.checked}</dt>
        <dd>{told(forecast.checkedAt)}</dd>
      </div>
      <div>
        <dt>{words().source.expires}</dt>
        <dd>{told(forecast.expiresAt)}</dd>
      </div>
    </dl>
    <p>{words().source.converted}</p>
  </section>
);

/** Faixa das próximas 24 horas em Hoje. Guarda o próprio lugar: nada desce quando ela chega. */
export function WeatherGlance({ farm }: { farm: Farm }) {
  const { view, now } = useForecast(farm);
  const failed = view.state === "failed";
  const t = words();
  return (
    <a className={failed ? "glance plain" : "glance"} href="#/tempo">
      <Icon name="weather" />
      <span className="lines">
        {view.state === "loading" && <Lines label={t.next} headline={t.glance.loading} />}
        {failed && <span>{t.glance.failed}</span>}
        {view.state === "ready" && (
          <Lines
            {...glance(readOutlook(view.forecast, now, !!view.failed))}
            note={view.forecast.sample && t.simulated}
          />
        )}
        <span className="reserved" aria-hidden="true">
          <Lines
            label={t.next}
            headline={t.rain("6\u00a0mm")}
            detail={t.windowInside(
              moment("2026-06-08T08:00:00-03:00"),
              moment("2026-06-09T08:00:00-03:00"),
            )}
            note={t.simulated}
          />
        </span>
      </span>
      <Icon name="next" />
    </a>
  );
}

function glance({ coming, outdated, partial, window, ended, rain }: Outlook): LinesProps {
  const t = words();
  if (!coming.length) return { label: t.next, headline: t.none, detail: t.glance.seeWarnings };
  const label = outdated ? t.outdated : t.next;
  if (rain !== null && window)
    return {
      label,
      late: outdated,
      headline: t.rain(millimetres(rain)),
      detail: t.windowInside(moment(window.start), moment(window.end)),
    };
  return {
    label,
    late: outdated,
    headline: t.unknown,
    detail: ended && window ? t.endedInside(moment(window.end)) : partial ? t.partial : false,
  };
}

const Lines = ({ label, headline, detail, note, late = false }: LinesProps) => (
  <span className="brief">
    <span>
      <span className={late ? "late" : undefined}>{label}</span>
      <strong>{headline}</strong>
    </span>
    <span>
      {detail && <span>{detail}</span>}
      {note && <span className="strongly">{note}</span>}
    </span>
  </span>
);
type LinesProps = {
  label: string;
  headline: string;
  detail?: string | false;
  note?: string | false;
  late?: boolean;
};

import { useEffect, useState } from "react";
import { Account } from "./account.js";
import type { Farm, Problem } from "./api.js";
import { words } from "./app.text.js";
import { Collections } from "./collections.js";
import { Day } from "./days.js";
import { Diary } from "./diary.js";
import { disk } from "./disk.js";
import type { DraftControl } from "./draft.js";
import { Entries } from "./entries.js";
import { Finance } from "./finance.js";
import { Locked } from "./form.js";
import { useForms } from "./forms.js";
import { language } from "./language.js";
import { LanguageSwitch } from "./language-switch.js";
import { Lots } from "./lots.js";
import { NewPhrase } from "./new-phrase.js";
import { NoSignal } from "./no-signal.js";
import { count } from "./numbers.js";
import { focusTitle, Icon, Title } from "./parts.js";
import type { Owner, QueueControl } from "./queue.js";
import { Quotes } from "./quotes.js";
import { Records } from "./records.js";
import { Reviews } from "./review.js";
import { type Route, useRoute } from "./route.js";
import { Sales } from "./sales.js";
import { simulationPlace } from "./sales-api.js";
import type { Access, AccessControl } from "./session.js";
import { SignIn } from "./sign-in.js";
import { useSignal } from "./signal.js";
import { Start } from "./start.js";
import { useStore } from "./store.js";
import { OpenOffline } from "./unlock.js";
import { Weather } from "./weather.js";
import type { WorkDrafts } from "./work-draft.js";
import { WorkForm } from "./work-form.js";
import { tradeFor } from "./works.js";
import { Write } from "./write.js";

type Controls = {
  access: AccessControl;
  draft: DraftControl;
  works: WorkDrafts;
  queue: QueueControl;
};

export function App({ access, draft, works, queue }: Controls) {
  // Todas as telas leem o idioma ao se desenhar. Quem redesenha é a raiz.
  useStore(language);
  const current = useStore(access);
  const { phrase } = useStore(queue);
  const controls = { access, draft, works, queue };
  if (current.state === "open" && !phrase) {
    const { owner, farm } = current;
    // A chave descarta a tela inteira quando muda a pessoa.
    return <Inside key={owner.person.id} owner={owner} farm={farm} {...controls} />;
  }
  return (
    <>
      <header className="bar closed">
        <Brand />
        <LanguageSwitch speak={access.speak} />
      </header>
      {current.state === "open" ? (
        <NewPhrase
          alias={current.owner.person.alias}
          queue={queue}
          expired={() => access.askPassword("phrase")}
        />
      ) : current.state === "checking" ? (
        <Checking />
      ) : (
        <Closed current={current} {...controls} />
      )}
    </>
  );
}

const Checking = () => (
  <main className="content">
    <div role="status">
      <h1 className="strong">{words().checking}</h1>
    </div>
  </main>
);

const Brand = () => (
  <span className="brand">
    <img src="/icon.svg" alt="" />
    <span>Fazenda Diária</span>
  </span>
);

type ClosedProps = Controls & { current: Extract<Access, { state: "unreachable" | "closed" }> };

/** Ninguém está com a tela aberta. Sem resposta do sistema, a frase vem antes da senha. */
function Closed({ current, access, draft, works, queue }: ClosedProps) {
  const [prepared, setPrepared] = useState<boolean | null>(null);
  useEffect(() => {
    disk.isPrepared().then(setPrepared, () => setPrepared(false));
  }, []);
  const unreachable = current.state === "unreachable";
  const [offline, setOffline] = useState(unreachable || !navigator.onLine);
  const reason = unreachable ? "none" : current.reason;
  if (prepared === null && offline) return <Checking />;
  if (prepared && offline)
    return (
      <OpenOffline
        reason={reason}
        open={access.open}
        back={
          unreachable
            ? { label: words().withSignal, go: access.check }
            : { label: words().withPassword, go: () => setOffline(false) }
        }
      />
    );
  if (unreachable) return <Unreachable problem={current.problem} retry={access.check} />;
  return (
    <SignIn
      reason={reason}
      pending={current.pending}
      enter={access.enter}
      leaving={access.leaving}
      draft={draft}
      works={works}
      queue={queue}
      offline={prepared ? () => setOffline(true) : null}
    />
  );
}

function Unreachable({ problem, retry }: { problem: Problem; retry: () => void }) {
  const down = problem === "UNAVAILABLE";
  const t = words();
  return (
    <main className="content">
      <div className="notice wait">
        <span className="badge">
          <Icon name="offline" />
        </span>
        <div>
          <Title>{down ? t.down : t.unprepared}</Title>
          <p role="alert">{down ? t.downHelp : t.unpreparedHelp}</p>
        </div>
        <button type="button" className="primary" onClick={retry}>
          {t.retry}
        </button>
      </div>
    </main>
  );
}

type InsideProps = Controls & { owner: Owner; farm: Farm | null };

function Inside(props: InsideProps) {
  const { person, role } = props.owner;
  const { trouble } = useStore(props.queue);
  const leaving = useStore(props.access.leaving) !== null;
  const signal = useSignal() && trouble !== "signal";
  const manager = role === "manager";
  const found = useRoute();
  // O formulário que ainda não existe é um endereço desconhecido, como outro qualquer.
  const unknown = found.screen === "work" && !tradeFor(found.form);
  const route: Route =
    found.screen === "home" || unknown ? { screen: manager ? "today" : "start" } : found;
  const writing = ["start", "write", "work"].includes(route.screen);
  // A lista da equipe fica em Meus registros. A da gestão tem todos os autores e tela própria.
  const reading = ["records", "entries", "reviews"].includes(route.screen);
  // A busca só espera quem ficou sem acesso com o Diário aberto. Ir a outra tela a encerra.
  const { endSearch } = useForms();
  const searching = route.screen === "diary" || !props.farm;
  useEffect(() => {
    if (!searching) endSearch();
  }, [searching, endSearch]);
  const t = words();
  const today = manager && (
    <a href="#/hoje" aria-current={route.screen === "today" && "page"}>
      <Icon name="home" />
      {t.today}
    </a>
  );
  // Com o Hoje da gestão não cabe o nome inteiro.
  const records = (
    <a href="#/registros" aria-current={reading && "page"}>
      <Icon name="clipboard" />
      {manager ? t.records : t.myRecords}
    </a>
  );
  const diary = (
    <a href="#/diario" aria-current={route.screen === "diary" && "page"}>
      <Icon name="book" />
      {t.diary}
    </a>
  );
  // No celular se chega a estas pelo Hoje. No menu elas aparecem quando há largura para todos.
  const more = manager && (
    <>
      <a className="roomy" href="#/lotes" aria-current={route.screen === "lots" && "page"}>
        <Icon name="lot" />
        {t.lots}
      </a>
      <a className="roomy" href="#/precos" aria-current={route.screen === "quotes" && "page"}>
        <Icon name="price" />
        {t.quotes}
      </a>
      <a
        className="roomy sales-link"
        href="#/vendas"
        aria-current={route.screen === "sales" && "page"}
      >
        <Icon name="sale" />
        {t.sales}
      </a>
    </>
  );
  const back = backFrom(route, manager);
  return (
    <>
      <header
        className={`bar${back ? " inner" : ""}${signal ? "" : " offline"}${manager ? " full" : ""}`}
      >
        <Brand />
        {back && (
          <p className="back">
            <a href={back.to} aria-label={back.hint}>
              <Icon name="back" />
            </a>
            {back.here}
          </p>
        )}
        <nav className="menu" aria-label={t.main}>
          {today}
          {records}
          {diary}
          {more}
          <a className="add" href="#/anotar" aria-current={writing && "page"}>
            <Icon name="plus" />
            {t.add}
          </a>
        </nav>
        {!signal && (
          <p className="signal">
            <Icon name="offline" />
            {t.offline}
          </p>
        )}
        <a
          className="me"
          href="#/conta"
          aria-current={route.screen === "account" && "page"}
          aria-label={t.account(person.alias)}
        >
          <Icon name="person" />
          <span className="alias">{person.alias}</span>
        </a>
      </header>
      <Withdrawn queue={props.queue} />
      <Locked value={leaving}>
        <Screen route={route} {...props} />
      </Locked>
      {!back && (
        <nav className="tabs" aria-label={t.main}>
          {today}
          <a href="#/anotar" aria-current={writing && "page"}>
            <Icon name="write" />
            {t.add}
          </a>
          {records}
          {diary}
        </nav>
      )}
    </>
  );
}

/** A gestão retirou o que esta pessoa anotou. Não diz qual, nem quando, nem leva a ela. */
function Withdrawn({ queue }: Pick<Controls, "queue">) {
  const { length } = useStore(queue).withdrawn;
  const t = words();
  return (
    <div className="withdrawn" role="status">
      {length > 0 && (
        <div className="notice wait">
          <span className="badge">
            <Icon name="info" />
          </span>
          <p className="strong">{t.withdrawn(count(length), length === 1)}</p>
          <button
            type="button"
            onClick={() => {
              queue.dismiss();
              focusTitle();
            }}
          >
            {t.dismiss}
          </button>
        </div>
      )}
    </div>
  );
}

/** Para onde a seta do celular leva e o nome da tela ao lado dela. As telas das abas não têm seta. */
function backFrom(route: Route, manager: boolean) {
  const t = words();
  const { back, here } = t;
  const first = manager ? { to: "#/hoje", hint: back.today } : { to: "#/anotar", hint: back.add };
  switch (route.screen) {
    case "write":
      return { to: "#/anotar", hint: back.add, here: here.note };
    case "diary":
      return route.note && { to: "#/diario", hint: back.diary, here: t.diary };
    case "work":
      return {
        to: "#/anotar",
        hint: back.add,
        here: tradeFor(route.form)?.form().here ?? t.add,
      };
    case "entries":
      if (route.entry && manager)
        return { to: "#/lancamentos", hint: back.entries, here: here.entry };
      if (route.entry) return { to: "#/registros", hint: back.records, here: here.entry };
      return manager && { ...first, here: here.entries };
    case "reviews": {
      const { task, entry } = route.at;
      if (task === "list") return { ...first, here: here.reviews };
      if (task === "read") return { to: "#/pendencias", hint: back.reviews, here: here.review };
      const to = `#/pendencias/${entry}`;
      return { to, hint: back.record, here: here.balance };
    }
    case "weather":
      return { ...first, here: here.weather };
    case "lots": {
      // Para a equipe a tela só avisa que é da gestão. A seta não leva a outra igual.
      if (!manager) return { ...first, here: t.lots };
      const { task, lot } = route.at;
      if (task === "list") return { ...first, here: t.lots };
      if (task === "sale") return { to: `#/lotes/${lot}`, hint: back.lot, here: here.forSale };
      if (task === "simulate")
        return { to: `#/lotes/${lot}`, hint: back.lot, here: here.simulateSale };
      if (task === "balance") return { to: `#/lotes/${lot}`, hint: back.lot, here: here.balance };
      if (task === "move") return { to: `#/lotes/${lot}`, hint: back.lot, here: here.move };
      if (task === "data") return { to: `#/lotes/${lot}`, hint: back.lot, here: here.lotData };
      return {
        to: "#/lotes",
        hint: back.lots,
        here: task === "new" ? here.newLot : here.lot,
      };
    }
    case "finance":
      return manager && route.entry
        ? {
            to: "#/gastos",
            hint: back.finance,
            here: route.installment ? here.payment : route.use ? here.purchase : here.review,
          }
        : { ...first, here: here.finance };
    case "quotes":
      if (!manager || route.at === "list") return { ...first, here: t.quotes };
      return {
        to: "#/precos",
        hint: back.quotes,
        here: route.at === "offer" ? here.offer : here.reference,
      };
    case "collections":
      if (!manager || !route.collection) return { ...first, here: here.collections };
      if (route.simulate) {
        const to = `#/coletas/${route.collection}`;
        return { to, hint: back.collection, here: here.simulateSettlement };
      }
      return { to: "#/coletas", hint: back.collections, here: here.collection };
    case "sales": {
      const { task, id } = route.at;
      if (!manager || task === "list") return { ...first, here: t.sales };
      if (task === "read") return { to: "#/vendas", hint: back.sales, here: here.sale };
      if (task === "settle" || task === "receive")
        return {
          to: `#/vendas/${id}`,
          hint: back.sale,
          here: task === "settle" ? here.settlement : here.receipt,
        };
      return {
        to: simulationPlace(id),
        hint: back.simulation,
        here: here.confirmSale,
      };
    }
    case "day":
      return { ...first, here: here.day };
    default:
      return null;
  }
}

function Screen({ route, ...props }: InsideProps & { route: Route }) {
  const { owner, farm, access, queue } = props;
  // O que veio do servidor vale só para a sessão que pediu.
  const session = farm?.session.csrf ?? "offline";
  const manager = owner.role === "manager";
  switch (route.screen) {
    case "write":
      return <Write {...props} />;
    case "records":
      return <Records queue={queue} access={access} farm={farm} />;
    case "work": {
      const trade = tradeFor(route.form);
      return (
        trade && (
          <WorkForm
            // Cada formulário começa do zero: o foco e os avisos de um não passam para o outro.
            key={route.form}
            name={route.form}
            trade={trade}
            form={props.works.of(route.form)}
            queue={queue}
            access={access}
          />
        )
      );
    }
    case "entries":
      if (!manager && !route.entry) return <Records queue={queue} access={access} farm={farm} />;
      return farm ? (
        <Entries key={session} farm={farm} queue={queue} entry={route.entry} />
      ) : (
        <NoSignal access={access} screen="entries" />
      );
    case "reviews":
      if (!manager) return <ManagerOnly />;
      return farm ? (
        <Reviews key={session} farm={farm} at={route.at} />
      ) : (
        <NoSignal access={access} screen="reviews" />
      );
    case "diary":
      return farm ? (
        <Diary key={session} farm={farm} note={route.note} />
      ) : (
        <NoSignal access={access} screen="diary" />
      );
    case "account":
      return <Account key={session} {...props} />;
    case "weather":
      return farm ? (
        <Weather key={session} farm={farm} />
      ) : (
        <NoSignal access={access} screen="weather" />
      );
    case "today":
      if (!manager) return <ManagerOnly />;
      return <Start key={`hoje ${session}`} {...props} today />;
    case "lots":
      if (!manager) return <ManagerOnly />;
      return farm ? (
        <Lots key={session} farm={farm} at={route.at} />
      ) : (
        <NoSignal access={access} screen="lots" />
      );
    case "finance":
      if (!manager) return <ManagerOnly />;
      return farm ? (
        <Finance
          key={session}
          farm={farm}
          entry={route.entry}
          use={route.use === true}
          installment={route.installment ?? null}
          filter={route.filter ?? null}
        />
      ) : (
        <NoSignal access={access} screen="finance" />
      );
    case "quotes":
      if (!manager) return <ManagerOnly />;
      return farm ? (
        <Quotes key={session} farm={farm} at={route.at} />
      ) : (
        <NoSignal access={access} screen="quotes" />
      );
    case "collections":
      if (!manager) return <ManagerOnly />;
      return farm ? (
        <Collections
          key={session}
          farm={farm}
          id={route.collection}
          simulate={route.simulate === true}
        />
      ) : (
        <NoSignal access={access} screen="collections" />
      );
    case "sales":
      if (!manager) return <ManagerOnly />;
      return farm ? (
        <Sales key={session} farm={farm} at={route.at} />
      ) : (
        <NoSignal access={access} screen="sales" />
      );
    case "day":
      if (!manager) return <ManagerOnly />;
      return farm ? (
        <Day key={session} farm={farm} day={route.day} />
      ) : (
        <NoSignal access={access} screen="day" />
      );
    default:
      return <Start key={`anotar ${session}`} {...props} today={false} />;
  }
}

/** Nenhum pedido sai desta tela. O servidor também recusa, mas aqui nem se pergunta. */
const ManagerOnly = () => (
  <main className="content">
    <div className="notice">
      <span className="badge">
        <Icon name="lock" />
      </span>
      <div>
        <Title>{words().managerOnly}</Title>
        <p>{words().managerOnlyHelp}</p>
      </div>
      <a className="button primary" href="#/anotar">
        {words().goAdd}
      </a>
    </div>
  </main>
);

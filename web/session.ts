import {
  type Answer,
  type Credentials,
  connect,
  currentSession,
  type Farm,
  type Problem,
  problemOf,
  type Session,
  signIn,
  signOut,
} from "./api.js";
import { type Denial, tryPhrase } from "./attempts.js";
import { type OpenVault, plain } from "./cipher.js";
import { elapsed, type Moment, now } from "./clock.js";
import type { Language } from "./language.js";
import type { LanguageControl } from "./language-choice.js";
import type { Owner, QueueControl } from "./queue.js";
import { type Kept, keptIn } from "./sendable.js";
import { createStore } from "./store.js";

/**
 * Por que está fechado: ninguém entrou, a tela ficou parada, a pessoa saiu, o servidor recusou ou
 * a pessoa vai criar outra frase, que sempre pede a senha.
 */
export type Reason = "none" | "idle" | "left" | "refused" | "phrase";

export type Access =
  | { state: "checking" }
  | { state: "unreachable"; problem: Problem }
  /** `pending`: o que ainda havia por enviar quando o servidor recusou o acesso. */
  | { state: "closed"; reason: Reason; pending: Kept | null }
  /** Sem `farm`, a pessoa abriu com a frase ou perdeu o sinal: só há o que está no aparelho. */
  | { state: "open"; owner: Owner; farm: Farm | null };

const closed = (reason: Reason, pending: Kept | null = null) =>
  ({ state: "closed", reason, pending }) as const;

/** Prazo do acesso, contado no aparelho desde a saída do pedido que o renovou. */
type Deadline = { since: Moment; span: number };

/** Recados entre abas. Nunca levam texto de anotação nem código de sessão. */
type News =
  | { type: "renewed"; person: string; at: number; span: number }
  | { type: "opened"; person: string }
  | { type: "closed"; reason: Reason };

/** Intervalo mínimo entre renovações pedidas por toque ou tecla. */
const renewEvery = 5 * 60_000;

/** Sem sessão aceita, o prazo conta só o uso da tela. */
const idleSpan = 15 * 60_000;

/** Marca de quem saiu sem sinal. A próxima consulta encerra a sessão no servidor antes de tudo. */
const leftMark = "fazenda-diaria:sair";

/** O temporizador para enquanto o aparelho dorme. Conferir a cada 10 s bloqueia logo ao acordar. */
const glance = 10_000;

/** O cabeçalho Date não traz milissegundos. Um segundo a menos impede bloquear depois do servidor. */
export const spanOf = ({ value, servedAt }: Answer<Session>) =>
  Date.parse(value.expiresAt) - servedAt - 1000;

const timeLeft = ({ since, span }: Deadline) => span - elapsed(since);

export type AccessControl = ReturnType<typeof createAccess>;

async function askSession(): Promise<Answer<Session>> {
  const answer = await currentSession();
  if (!localStorage.getItem(leftMark)) return answer;
  await signOut(answer.value);
  // A sessão acabou de terminar. A mesma pergunta agora responde que ninguém entrou.
  return currentSession();
}

/**
 * Acesso desta aba. `forget` apaga o texto que só existe na memória. Ele espera por quem escreveu e
 * só se apaga quando essa pessoa sai aqui ou quando outra entra, nesta aba ou em outra.
 */
export function createAccess(queue: QueueControl, speech: LanguageControl, forget: () => void) {
  const access = createStore<Access>({ state: "checking" });
  const channel = new BroadcastChannel("fazenda-diaria");
  const tell = (news: News) => channel.postMessage(news);
  let scope = new AbortController();
  let deadline: Deadline = { since: now(), span: 0 };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asked = now();
  let touched = now();
  /** A última conferência não teve resposta. */
  let unheard = false;
  let lastPerson: string | null = null;
  /**
   * A saída pedida aqui e ainda sem resposta. Quem pediu já mandou apagar o texto, por isso saber
   * que essa sessão terminou basta. A ordem acaba quando a saída falha ou quando alguém entra.
   */
  const leaving = createStore<{ csrf: string } | null>(null);

  /** O que ainda estava a caminho perde a validade. */
  function restart() {
    scope.abort();
    scope = new AbortController();
    return scope.signal;
  }

  /** Tira a pessoa da tela. */
  function hide(next: Exclude<Access, { state: "open" }>) {
    clearTimeout(timer);
    restart();
    queue.close();
    speech.leave();
    access.put(next);
  }

  /** A pessoa saiu nesta aba, já avisada de que o texto se apaga. */
  function erase() {
    leaving.put(null);
    hide(closed("left"));
    forget();
  }

  /** As outras abas só fecham. */
  function exit() {
    erase();
    tell({ type: "closed", reason: "left" });
  }

  function passTo(person: string) {
    if (lastPerson !== null && lastPerson !== person) forget();
    lastPerson = person;
  }

  function deny() {
    if (leaving.read()) {
      exit();
      return;
    }
    // Fechar esvazia a fila desta aba. A tela de entrada só sabe se falta uma anotação ou mais.
    hide(closed("refused", keptIn(queue.read())));
    tell({ type: "closed", reason: "refused" });
  }

  /** Com a tela já escondida, o servidor respondeu que ninguém está com o acesso. */
  function close(reason: Reason, pending: Kept | null = null) {
    if (leaving.read()) erase();
    else hide(closed(reason, pending));
  }

  function schedule(next: Deadline) {
    deadline = next;
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        if (timeLeft(deadline) > 0) schedule(deadline);
        else expire();
      },
      Math.min(timeLeft(deadline), glance),
    );
  }

  /** Quem está usando a tela sem sinal continua com o que guardou aqui. Parada, ela fecha. */
  function expire() {
    const current = access.read();
    const kept = { since: touched, span: idleSpan };
    if (current.state === "open" && current.farm && unheard && timeLeft(kept) > 0) {
      if (queue.read().vault === "open") {
        restart();
        schedule(kept);
        show(current.owner, null);
        return;
      }
    }
    hide(closed("idle"));
  }

  /** Mostra a tela de uma pessoa. */
  function show(owner: Owner, farm: Farm | null, vaults: OpenVault[] = []) {
    passTo(owner.person.id);
    queue.open({ owner, farm, confirm }, vaults);
    access.put({ state: "open", owner, farm });
  }

  /** Respostas e recados chegam fora de ordem. Só vale o prazo que vence depois do atual. */
  function extend(next: Deadline) {
    const later = timeLeft(next) > timeLeft(deadline);
    if (later) schedule(next);
    return later;
  }

  /** `used` diz se foi a pessoa que pediu. O envio automático não mantém aberta a tela parada. */
  function adopt(answer: Answer<Session>, used = true) {
    const session = answer.value;
    const { person, role } = session;
    const current = access.read();
    const span = spanOf(answer);
    unheard = false;
    // Quem está com o acesso entrou depois da saída pedida aqui.
    if (leaving.read()?.csrf !== session.csrf) leaving.put(null);
    if (used || current.state !== "open") {
      schedule({ since: answer.sentAt, span });
      tell({ type: "renewed", person: person.id, at: answer.sentAt.wall, span });
    }
    if (
      current.state === "open" &&
      current.farm?.session.csrf === session.csrf &&
      current.farm.session.role === role
    )
      return;
    const signal = restart();
    const accepted = (since: Moment) => {
      const { span } = deadline;
      if (extend({ since, span })) {
        tell({ type: "renewed", person: person.id, at: since.wall, span });
      }
    };
    const refused = (problem: Problem) => {
      if (problem === "UNAUTHENTICATED") deny();
      // Outra aba pode ter aberto nova sessão da mesma pessoa. A consulta traz o código dela.
      else if (problem === "FORBIDDEN") void renew();
    };
    // A renovação de quem já está com o acesso não muda o idioma. A que abre a tela decide antes.
    const steady =
      current.state === "open" && current.farm && current.owner.person.id === person.id;
    if (!steady) speech.enter(person.id, session.language);
    const farm = connect(session, signal, accepted, refused);
    show({ person, role }, farm);
    void speech.send(person.id, farm.speak);
  }

  async function ask(onProblem: (problem: Problem) => void) {
    asked = now();
    const { signal } = scope;
    const answer = await askSession().catch(problemOf);
    if (signal.aborted) return;
    if (typeof answer !== "string") adopt(answer);
    else {
      unheard = answer !== "UNAUTHENTICATED";
      onProblem(answer);
    }
  }

  /** Só pergunta de quem é o acesso, sem conteúdo, antes de cada rodada de envio. */
  async function confirm(): Promise<Farm | "signin" | "signal"> {
    const { signal } = scope;
    const answer = await askSession().catch(problemOf);
    const current = access.read();
    if (signal.aborted || current.state !== "open") return "signal";
    if (typeof answer === "string") {
      unheard = answer !== "UNAUTHENTICATED";
      if (unheard) return "signal";
      if (current.farm || leaving.read()) deny();
      return "signin";
    }
    // A sessão pode ser de outra pessoa. Quem abriu com a frase continua só com o que é seu.
    const same = answer.value.person.id === current.owner.person.id;
    if (!same && !current.farm) return "signin";
    adopt(answer, false);
    const { farm } = access.read() as { farm: Farm };
    return same ? farm : "signin";
  }

  /** Esconde tudo e pergunta ao servidor de quem é o acesso. */
  function check(reason: Reason = "none") {
    const pending = reason === "refused" ? keptIn(queue.read()) : null;
    hide({ state: "checking" });
    return ask((problem) => {
      if (problem === "UNAUTHENTICATED") close(reason, pending);
      else hide({ state: "unreachable", problem });
    });
  }

  /** Renova sem esconder a tela. Só a recusa do servidor encerra o acesso. */
  async function renew() {
    const current = access.read();
    if (current.state === "open" && !current.farm) await confirm();
    else
      await ask((problem) => {
        if (problem === "UNAUTHENTICATED") deny();
      });
  }

  /** Toque, tecla ou volta à aba. Nunca um temporizador, para a tela parada vencer. */
  function touch() {
    const current = access.read();
    if (current.state !== "open") return;
    if (timeLeft(deadline) <= 0) {
      expire();
      return;
    }
    touched = now();
    if (current.farm) {
      if (Math.min(elapsed(asked), elapsed(deadline.since)) >= renewEvery) void renew();
    } else if (elapsed(deadline.since) >= glance) {
      schedule({ since: touched, span: idleSpan });
      const { id: person } = current.owner.person;
      tell({ type: "renewed", person, at: touched.wall, span: idleSpan });
    }
  }

  /** O sinal ou a pessoa voltou: confere o acesso e envia o que falta. */
  function resume() {
    const current = access.read();
    if (current.state === "unreachable") {
      void ask((problem) => {
        if (problem === "UNAUTHENTICATED") close("none");
      });
    } else if (current.state === "open") {
      const { farm } = current;
      if (farm) void speech.send(farm.session.person.id, farm.speak);
      if (farm || queue.read().entries.some(({ own }) => own)) void queue.resume();
      else void confirm();
    }
  }

  channel.onmessage = ({ data: news }: MessageEvent<News>) => {
    const current = access.read();
    const person = current.state === "open" ? current.owner.person.id : null;
    if (news.type === "renewed") {
      const steady = performance.now() - (Date.now() - news.at);
      if (news.person === person) extend({ since: { wall: news.at, steady }, span: news.span });
    } else if (news.type === "opened") {
      leaving.put(null);
      speech.passBy();
      passTo(news.person);
      void (news.person === person ? renew() : check());
    } else if (leaving.read()) {
      erase();
    } else if (current.state !== "closed") {
      void check(news.reason);
    }
  };

  addEventListener("pointerdown", touch);
  addEventListener("keydown", touch);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    touch();
    resume();
  });
  addEventListener("online", resume);
  // O cofre que nasce ou some muda o que fica do idioma neste aparelho.
  let vault = queue.read().vault;
  queue.subscribe(() => {
    if (queue.read().vault === vault) return;
    vault = queue.read().vault;
    if (vault === "open" || vault === "missing") void speech.tidy();
  });
  // O navegador pode guardar a página inteira para o botão Voltar. Ela é guardada vazia.
  addEventListener("pagehide", ({ persisted }) => {
    if (persisted) hide({ state: "checking" });
  });
  addEventListener("pageshow", ({ persisted }) => {
    if (persisted) void check();
  });
  void check();

  return {
    read: access.read,
    subscribe: access.subscribe,
    leaving: { read: leaving.read, subscribe: leaving.subscribe },
    check: () => check(),
    /** Pergunta de novo, para quem abriu com a frase. */
    reconnect: confirm,
    async enter(credentials: Credentials, wantsPhrase: boolean) {
      const before = lastPerson;
      const answer = await signIn(credentials);
      leaving.put(null);
      localStorage.removeItem(leftMark);
      const { id: person } = answer.value.person;
      tell({ type: "opened", person });
      const phrase = await queue.phraseFor(answer.value, wantsPhrase && before === person);
      adopt(answer);
      if (phrase) queue.expectPhrase(credentials.password, phrase);
    },
    /** Abre só o que esta pessoa guardou neste aparelho, sem falar com o servidor. */
    async open(alias: string, phrase: string): Promise<Denial | null> {
      const { signal } = scope;
      const name = plain(alias);
      const vaults = await tryPhrase(
        phrase,
        () => true,
        ({ profile }) => plain(profile.alias) === name,
      );
      if (typeof vaults === "string") return vaults;
      const [newest] = vaults.toSorted((a, b) => b.profile.since - a.profile.since);
      // Enquanto a frase era conferida, a sessão pode ter aberto a tela.
      if (!newest || access.read().state === "open") return null;
      // Ou a tela fechou de novo, e nada abriu. Quem digitou a frase precisa saber.
      if (signal.aborted) throw new Error("A tela mudou durante a conferência.");
      const { person, profile } = newest;
      const owner = { person: { id: person, alias: profile.alias }, role: profile.role };
      touched = now();
      leaving.put(null);
      restart();
      schedule({ since: touched, span: idleSpan });
      tell({ type: "opened", person });
      speech.enterAlone(person);
      show(
        owner,
        null,
        vaults.filter((vault) => vault.person === person),
      );
      return null;
    },
    /** Troca o idioma na hora. Com alguém na tela, a escolha é dela e vai para a conta. */
    speak(next: Language) {
      const current = access.read();
      if (current.state !== "open") {
        speech.switchHere(next);
        return;
      }
      speech.choose(next);
      const { farm } = current;
      if (farm) void speech.send(farm.session.person.id, farm.speak);
    },
    /** A escolha de idioma ainda não chegou à conta. */
    late: speech.late,
    /** Volta a pedir a senha, sem encerrar a sessão no servidor. */
    askPassword: (reason: "none" | "phrase") => hide(closed(reason)),
    async leave(farm: Farm) {
      const order = { csrf: farm.session.csrf };
      leaving.put(order);
      try {
        await farm.leave();
      } catch (error) {
        if (leaving.read() === order) leaving.put(null);
        throw error;
      }
      // Vale mesmo com a tela já fechada, mas não toca em quem entrou enquanto a resposta vinha.
      if (leaving.read()?.csrf === order.csrf) exit();
    },
    /** Sai sem sinal: fecha todas as abas já e deixa o servidor avisado para quando ele voltar. */
    leaveHere() {
      localStorage.setItem(leftMark, "1");
      exit();
    },
  };
}

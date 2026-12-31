import {
  type Farm,
  isId,
  isRecord,
  type Problem,
  problemOf,
  type Rule,
  refusalOf,
  type Session,
} from "./api.js";
import { type Denial, tryPhrase } from "./attempts.js";
import {
  canCipher,
  createRival,
  createVault,
  isRival,
  isSame,
  isWork,
  type Kind,
  kindOf,
  type NoteText,
  type OpenVault,
  openItem,
  openPlaces,
  openVault,
  type Place,
  type Rival,
  rewrap,
  type Status,
  type StoredItem,
  type StoredVault,
  sealNote,
  sealPlaces,
  sealWork,
  vaultFormat,
  type Work,
} from "./cipher.js";
import { disk, isFull, onDiskClosed } from "./disk.js";
import { forgetApp, installApp } from "./offline.js";
import { createStore } from "./store.js";

export type Owner = Pick<Session, "person" | "role">;

/** Anotação ou lançamento que ainda está neste aparelho. */
export type Entry = {
  key: string;
  device: string;
  /** Nulo para o formato de um aplicativo mais novo. */
  kind: Kind | null;
  /** unknown: formato de um aplicativo mais novo. unreadable: alguém mexeu no que está no disco. */
  status: Status | "unknown" | "unreadable";
  content: NoteText | Work | null;
  /** Por que o servidor recusou este lançamento. Só enquanto o aplicativo está aberto. */
  reason: Problem | Rule | null;
  /** Falso para o que ficou de um acesso anterior deste aparelho. Só se lê, não se envia. */
  own: boolean;
};

/** Recibo desta visita. Sem `id`, quem recebeu a resposta foi outra aba. */
export type Received = {
  key: string;
  occurredAt: string;
  id: string | null;
  receivedAt: string | null;
  /** O lançamento que chegou. Nulo para a anotação, que se lê no Diário. */
  work: Work | null;
};

/** O que o navegador apagou sem recibo. Só existe na memória desta aba. */
export type Lost = { key: string; content: NoteText | Work };

export type Queue = {
  /**
   * missing: falta criar a frase. locked: a sessão não abre, só a frase. failed: o navegador não
   * oferece o que a guarda precisa. newer: a guarda é de um aplicativo mais novo.
   */
  vault: "opening" | "missing" | "locked" | "failed" | "newer" | "open";
  entries: Entry[];
  received: Received[];
  lost: Lost[];
  /** Chaves das anotações que a gestão retirou, enquanto a pessoa não dispensa o aviso. */
  withdrawn: string[];
  /** Destinos para escolher no lançamento, também sem sinal. Nulo: não há lista neste aparelho. */
  places: Place[] | null;
  /** Cofres desta pessoa, com anotações, de um acesso anterior do aparelho e ainda fechados. */
  older: number;
  /** Há guarda desta pessoa que só um aplicativo mais novo abre. A frase não ajudaria. */
  newer: boolean;
  sending: boolean;
  /** Um pedido saiu desta aba e ainda não teve resposta: o que ele leva pode ter chegado. */
  unanswered: boolean;
  /** Por que nada saiu. signin: falta entrar de novo. signal: o sistema não respondeu. */
  trouble: "signin" | "signal" | null;
  /** A última tentativa foi pedida em Enviar agora. */
  asked: boolean;
  /** O navegador prometeu não apagar o que está guardado. */
  lasting: boolean;
  /** A pessoa acabou de entrar com a senha nesta aba e pode criar ou trocar a frase. */
  phrase: "create" | "change" | null;
};

/** Por que a anotação não foi guardada. O texto continua no formulário. */
export type SaveProblem = "NOT_READY" | "NO_SPACE" | "NOT_KEPT";
export type PhraseRefusal = "SAME" | "EXPIRED" | "NO_SPACE" | "FAILED";

type Visit = {
  owner: Owner;
  farm: Farm | null;
  /** Pergunta ao servidor de quem é o acesso. Só envia com a sessão da mesma pessoa. */
  confirm: () => Promise<Farm | "signin" | "signal">;
};
type Desk = Visit & {
  vaults: OpenVault[];
  /** Tudo o que está no disco. A tela não mostra como pendente o que já tem recibo. */
  entries: Entry[];
  /** Situações que o disco ainda não guardou. Reler o disco não as desfaz. */
  marks: Map<string, Status>;
  /** Pedidos que saíram e ainda não tiveram resposta. */
  out: Set<string>;
  /** Motivos das recusas desta visita. Nunca vão ao disco. */
  reasons: Map<string, Problem | Rule>;
  /** A lista que o servidor deu nesta visita, e o acesso que a está pedindo agora. */
  places: Place[] | null;
  asking: Farm | null;
  /** Falta a lista desta abertura. Só uma resposta aceita encerra. */
  owed: boolean;
};

const blank: Queue = {
  vault: "opening",
  entries: [],
  received: [],
  lost: [],
  withdrawn: [],
  places: null,
  older: 0,
  newer: false,
  sending: false,
  unanswered: false,
  trouble: null,
  asked: false,
  lasting: true,
  phrase: null,
};

/**
 * O servidor respondeu que não aceita este conteúdo, e repetir sozinho não adianta. Um 404 diz isso
 * só do lançamento, que pode citar um destino. Na anotação é o endereço fora do ar.
 */
const refusals: Record<Kind, Problem[]> = {
  note: ["INVALID_INPUT", "KEY_CONFLICT", "REFUSED"],
  work: ["INVALID_INPUT", "KEY_CONFLICT", "REFUSED", "NOT_FOUND"],
};

const saveProblem = (error: unknown): SaveProblem => (isFull(error) ? "NO_SPACE" : "NOT_KEPT");

export type QueueControl = ReturnType<typeof createQueue>;

/** Fila da pessoa que está nesta aba. As chaves ficam só aqui e somem em `close`. */
export function createQueue() {
  const queue = createStore<Queue>(blank);
  const change = (part: Partial<Queue>) => queue.put({ ...queue.read(), ...part });
  // O recado não leva conteúdo: cada aba relê o disco com a própria chave.
  const channel = new BroadcastChannel("fazenda-diaria:fila");
  const tell = () => channel.postMessage(null);
  /** Retiradas que esta aba conhece, só pela chave. O que elas diziam não volta à tela. */
  const removed = new Set<string>();
  /** As que já tiveram aviso. */
  const told = new Set<string>();
  let desk: Desk | null = null;
  let rival: Promise<Rival> | null = null;
  let sames = 0;
  let turn: Promise<void> = Promise.resolve();
  let wanted: { manual: boolean } | null = null;
  let running: Promise<void> | null = null;
  /** A rodada está perguntando de quem é o acesso. */
  let confirming = false;
  /** Anotações da última rodada. */
  let taken = new Set<string>();

  /** O cofre que recebe anotações: o deste aparelho ou, sem sessão, o mais novo dos abertos. */
  const penOf = ({ farm, vaults }: Desk) =>
    farm
      ? vaults.find(({ device }) => device === farm.session.deviceId)
      : vaults.toSorted((a, b) => b.profile.since - a.profile.since)[0];

  const isHere = (vault: StoredVault, { owner, farm }: Desk) =>
    vault.person === owner.person.id && vault.device === farm?.session.deviceId;

  /** Uma aba por vez troca o cofre deste aparelho, sempre a partir do que está no disco agora. */
  const alone = <T>(mine: Desk, work: (here: StoredVault | undefined) => Promise<T>) =>
    navigator.locks.request("fazenda-diaria:cofre", async () =>
      work((await disk.vaults()).find((vault) => isHere(vault, mine))),
    );

  /** Lê ou grava uma vez por vez, para a leitura mais nova ficar por último. */
  function inTurn<T>(work: () => Promise<T>) {
    const done = turn.then(work);
    turn = done.then(
      () => {},
      () => {},
    );
    return done;
  }

  /** Avisa uma vez de cada retirada, sem dizer qual anotação foi. */
  function warn(keys: string[]) {
    const fresh = keys.filter((key) => !told.has(key));
    if (!desk || !fresh.length) return;
    for (const key of fresh) told.add(key);
    change({ withdrawn: [...queue.read().withdrawn, ...fresh] });
  }

  /** Tira da tela e da memória a anotação retirada, também das que já pareciam recebidas ou perdidas. */
  function withdraw(key: string) {
    removed.add(key);
    const { entries, received, lost } = queue.read();
    const known = [...entries, ...received, ...lost].some((other) => other.key === key);
    const others = <T extends { key: string }>(list: T[]) =>
      list.filter((other) => other.key !== key);
    change({ entries: others(entries), received: others(received), lost: others(lost) });
    if (known) warn([key]);
  }

  /** Relê o disco. */
  const load = () =>
    inTurn(() =>
      reload().catch(() => {
        if (desk) change({ vault: "failed" });
      }),
    );

  async function reload() {
    const mine = desk;
    if (!mine) return;
    if (!canCipher() || !navigator.locks) throw new Error("Sem preparo.");
    const installing = installApp();
    const { vaults, items } = await disk.read(mine.owner.person.id);
    // O navegador pode ter apagado a guarda, e outra aba pode ter preparado outra no lugar.
    const wiped = mine.vaults.filter((vault) => !vaults.some((stored) => isSame(stored, vault)));
    const open = mine.vaults.filter((vault) => !wiped.includes(vault));
    const closed = (stored: StoredVault) => !open.some((vault) => isSame(stored, vault));
    const here = vaults.find((vault) => isHere(vault, mine));
    const newer = here !== undefined && here.format !== vaultFormat;
    const session = mine.farm?.session.lock;
    const added =
      here && !newer && closed(here) && session ? await openVault(here, { session }) : null;
    if (added) open.push(added);
    const pen = penOf({ ...mine, vaults: open });
    const entries = await Promise.all(
      open.flatMap((vault) =>
        items
          .filter(({ device }) => device === vault.device)
          .map((item) => {
            const status = mine.marks.get(item.key) ?? item.status;
            if (status !== "refused") mine.reasons.delete(item.key);
            const reason = mine.reasons.get(item.key) ?? null;
            return read(vault, { ...item, status }, { reason, own: vault === pen });
          }),
      ),
    );
    const older = vaults.filter(
      (vault) =>
        vault !== here && closed(vault) && items.some(({ device }) => device === vault.device),
    );
    const kept = pen && vaults.find((stored) => isSame(stored, pen))?.places;
    const places = mine.places ?? (kept ? await openPlaces(pen, kept) : null);
    if (desk !== mine) return;
    // A frase pode ter aberto outro cofre durante a leitura.
    mine.vaults = mine.vaults.filter((vault) => !wiped.includes(vault));
    if (added) mine.vaults.push(added);
    mine.entries = entries.sort(newestFirst);
    const before = queue.read();
    const gone = before.entries.flatMap(({ key, device, content }) =>
      content && ![...entries, ...before.received].some((other) => other.key === key)
        ? [{ key, content, wiped: wiped.some((vault) => vault.device === device) }]
        : [],
    );
    change({
      // Sem a guarda, a tela para de dizer que está pronta antes mesmo de o preparo ser conferido.
      vault: !pen && before.vault === "open" ? "opening" : before.vault,
      // O recibo e a retirada vencem a pendência, mesmo que o disco ainda não a tenha apagado.
      entries: entries.filter(
        ({ key }) => !removed.has(key) && !before.received.some((other) => other.key === key),
      ),
      // Com o cofre no lugar, só um recibo tira uma anotação do disco. Se foi outra aba, a hora da
      // chegada está no Diário.
      received: [
        ...gone
          .filter(({ wiped }) => !wiped)
          .map(({ key, content }) => ({
            key,
            occurredAt: content.occurredAt,
            id: null,
            receivedAt: null,
            work: isWork(content) ? content : null,
          })),
        ...before.received,
      ],
      // Se o cofre sumiu junto, ninguém confirmou nada.
      lost: [
        ...gone.filter(({ wiped }) => wiped).map(({ key, content }) => ({ key, content })),
        ...before.lost,
      ],
      places,
      older: older.filter((vault) => vault.format === vaultFormat).length,
      newer: newer || older.some((vault) => vault.format !== vaultFormat),
    });
    warn(entries.flatMap(({ key }) => (removed.has(key) ? [key] : [])));
    const ready = await installing;
    const lasting = (await navigator.storage?.persisted?.()) ?? false;
    if (desk !== mine) return;
    const state = pen ? "open" : here ? "locked" : "missing";
    change({ vault: newer ? "newer" : ready ? state : "failed", lasting });
    // O disco pode ter voltado sozinho, depois de a abertura desistir de pedir a lista.
    if (added) void missing();
  }

  async function read(
    vault: OpenVault,
    item: StoredItem,
    known: Pick<Entry, "reason" | "own">,
  ): Promise<Entry> {
    const { key, device } = item;
    const kind = kindOf(item);
    const content = await openItem(vault, item);
    const status = content ? item.status : kind ? "unreadable" : "unknown";
    return { key, device, kind, status, content, ...known };
  }

  /** Cifra e grava com o cofre desta aba, se ele ainda é o que está no disco. */
  async function keep(key: string, content: NoteText | Work): Promise<SaveProblem | null> {
    const mine = desk;
    const pen = mine && penOf(mine);
    if (!pen || queue.read().vault !== "open") return "NOT_READY";
    try {
      const item = await (isWork(content)
        ? sealWork(pen, key, content)
        : sealNote(pen, key, content));
      if (!(await disk.addItem(item, pen))) return "NOT_READY";
    } catch (error) {
      return saveProblem(error);
    }
    // Se a guarda sumir antes da próxima leitura, a tela ainda sabe o que se perdeu.
    const entry: Entry = {
      key,
      device: pen.device,
      kind: isWork(content) ? "work" : "note",
      status: "waiting",
      content,
      reason: null,
      own: true,
    };
    if (desk === mine) change({ entries: [entry, ...queue.read().entries] });
    return null;
  }

  /** Uma rodada por vez nesta aba e no aparelho. Pedidos no meio dela viram uma só rodada depois. */
  function send(manual = false) {
    if (!desk) return Promise.resolve();
    wanted = { manual: manual || wanted?.manual === true };
    running ??= (async () => {
      while (wanted)
        await navigator.locks.request("fazenda-diaria:envio", round).catch(() => {
          wanted = null;
        });
      running = null;
      if (desk) change({ sending: false });
    })();
    return running;
  }

  /** Tira o pedido de envio que espera. Sem pedido, devolve `null`. */
  function take() {
    const manual = wanted?.manual ?? null;
    wanted = null;
    return manual;
  }

  /** O que esta rodada pode enviar, da mais antiga para a mais nova. */
  function due(mine: Desk, manual: boolean) {
    if (!penOf(mine)) return [];
    return mine.entries
      .filter(
        ({ own, status }) =>
          own &&
          (status === "waiting" || status === "unconfirmed" || (manual && status === "refused")),
      )
      .reverse();
  }

  async function round() {
    await load();
    const mine = desk;
    const asked = take() === true;
    if (!mine) return;
    if (!due(mine, asked).length) {
      change({ trouble: null });
      return;
    }
    change({ sending: true, trouble: null, asked });
    confirming = true;
    const farm = await mine.confirm().finally(() => {
      confirming = false;
    });
    // A sessão pode ter aberto outro cofre.
    await load();
    // Se a pessoa mudou, o pedido que ficou é de quem entrou.
    if (desk !== mine) return;
    // Se deu certo, a leitura de agora atende também o que foi pedido durante a pergunta. Se não, o
    // sinal pode ter voltado nesse meio, e a pergunta se repete.
    const again = take();
    const manual = asked || again === true;
    if (typeof farm === "string") {
      if (again === null) change({ trouble: farm });
      else wanted = { manual };
      return;
    }
    if (penOf(mine)?.device !== farm.session.deviceId) return;
    const left = due(mine, manual);
    taken = new Set(left.map(({ key }) => key));
    const work = async () => {
      for (let entry = left.shift(); entry; entry = left.shift()) {
        const stop = await deliver(mine, farm, entry);
        if (stop) left.length = 0;
        tell();
        await load();
      }
    };
    await Promise.all([work(), work()]);
  }

  /** Guarda a situação. Se o disco não aceitar, ela vale enquanto a tela estiver aberta. */
  async function mark({ marks }: Desk, key: string, status: Status) {
    marks.set(key, status);
    await disk.mark(key, status).then(
      () => marks.delete(key),
      () => {},
    );
  }

  /** Guarda que o pedido saiu, ou que teve resposta. De quem já não está nesta aba, nada muda. */
  function count(mine: Desk, key: string, out: boolean) {
    if (out) mine.out.add(key);
    else mine.out.delete(key);
    if (desk === mine) change({ unanswered: mine.out.size > 0 });
  }

  /** Envia um item. Verdadeiro quando a rodada precisa parar. */
  async function deliver(mine: Desk, farm: Farm, { key, status, content }: Entry) {
    if (!content || status === "unknown" || status === "unreadable") return false;
    // Sair, trocar de pessoa ou perder o prazo encerra a rodada, mesmo que a pessoa volte depois.
    const over = () => desk !== mine || mine.farm !== farm;
    if (over()) return true;
    // Se tudo parar no meio, o disco já diz que não se sabe se chegou.
    await mark(mine, key, "unconfirmed");
    // Nenhuma espera pode ficar entre esta conferência e o pedido.
    if (over()) return true;
    const work = isWork(content) ? content : null;
    count(mine, key, true);
    const answer = await (isWork(content)
      ? farm.record(key, content)
      : farm.save(key, content)
    ).catch((error: unknown) => ({ problem: problemOf(error), reason: refusalOf(error) }));
    count(mine, key, false);
    const problem = "problem" in answer ? answer.problem : null;
    const ended = problem === "UNAUTHENTICATED" || problem === "FORBIDDEN";
    // A resposta diz que esta não chegou: ela volta à situação de antes.
    if (ended) await mark(mine, key, status);
    // Recibo que chega depois não apaga nada. A próxima rodada repete a mesma chave.
    if (ended || over()) return true;
    if (!("problem" in answer)) {
      const { id, receivedAt } = answer;
      const { occurredAt } = content;
      const { entries, received, lost } = queue.read();
      const others = <T extends { key: string }>(list: T[]) =>
        list.filter((other) => other.key !== key);
      change({
        entries: others(entries),
        received: [{ key, occurredAt, id, receivedAt, work }, ...others(received)],
        lost: others(lost),
      });
      // Se o disco não apagar agora, a próxima rodada repete a chave, recebe o recibo e tenta de novo.
      await disk.removeItem(key).catch(() => {});
    } else if (!work && answer.reason === "RECORD_WITHDRAWN") {
      // As outras abas sabem antes de o disco apagar. Senão, o que sumiu pareceria recebido.
      channel.postMessage({ retirada: key });
      withdraw(key);
      // Se a tela não a conhecia mais, o aviso ainda é devido a quem a enviou.
      warn([key]);
      // Se o disco não apagar agora, ela segue fora da tela, e a próxima rodada repete a chave.
      await disk.removeItem(key).catch(() => {});
    } else if (refusals[work ? "work" : "note"].includes(answer.problem)) {
      if (work) mine.reasons.set(key, answer.reason);
      await mark(mine, key, "refused");
    }
    return false;
  }

  /**
   * Pede a lista de destinos e guarda a última que chegou inteira, para quando faltar sinal. Se
   * falhar, vale a que já havia, e nada mais muda: o cofre, as pendências e os envios seguem.
   */
  async function refreshPlaces() {
    const mine = desk;
    const farm = mine?.farm;
    if (!mine || !farm || !penOf(mine) || mine.asking === farm) return;
    const over = () => desk !== mine || mine.farm !== farm;
    mine.asking = farm;
    const places = await farm.places().catch(() => null);
    if (mine.asking === farm) mine.asking = null;
    // Depois de sair, trocar de pessoa ou perder o prazo, a resposta não vale mais.
    if (!places || over()) return;
    mine.places = places;
    mine.owed = false;
    change({ places });
    await alone(mine, async (here) => {
      const pen = penOf(mine);
      if (!here || !pen || !isSame(here, pen)) return;
      const kept = here.places && (await openPlaces(pen, here.places));
      if (JSON.stringify(kept) === JSON.stringify(places)) return;
      const sealed = await sealPlaces(pen, places);
      // Nenhuma espera pode ficar entre esta conferência e a gravação.
      if (!over()) await disk.putPlaces(pen, sealed);
    }).catch(() => {});
  }

  /** Pede de novo só se a lista desta abertura ainda não chegou. */
  const missing = async () => (desk?.owed ? refreshPlaces() : undefined);

  /** Guarda no aparelho. Só termina bem quando o disco confirma, e aí tenta enviar. */
  async function store(key: string, content: NoteText | Work): Promise<SaveProblem | null> {
    const problem = await inTurn(() => keep(key, content));
    if (problem === "NOT_READY") {
      const known = queue.read().vault !== "open";
      const loaded = load();
      // A guarda sumiu agora. A tela só responde depois de saber o que falta.
      if (!known) await loaded;
    }
    if (problem) return problem;
    tell();
    await load();
    // Uma rodada que estava começando pode já ter levado este item.
    if (!taken.has(key)) void send();
    return null;
  }

  /**
   * Tira as chaves e os textos da memória desta aba. O que está no disco fica. Só a anotação que
   * sumiu do disco espera, fora da tela, como o rascunho: não há outra cópia.
   */
  function close() {
    desk = null;
    rival = null;
    queue.put({ ...blank, lost: queue.read().lost });
  }

  channel.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (isRecord(data) && isId(data.retirada)) withdraw(data.retirada);
    void load();
  };
  onDiskClosed(() => {
    forgetApp();
    void load();
  });

  return {
    read: queue.read,
    subscribe: queue.subscribe,
    send,

    /** Passa a cuidar da fila de quem abriu. A mesma pessoa mantém o que já estava aberto. */
    open(next: Visit, vaults: OpenVault[] = []) {
      const same = desk?.owner.person.id === next.owner.person.id;
      // Quem abriu foi a própria rodada: ela relê o disco e segue.
      const ongoing = same && confirming;
      if (same) Object.assign(desk ?? {}, next);
      else {
        close();
        desk = {
          ...next,
          vaults,
          entries: [],
          marks: new Map(),
          out: new Set(),
          reasons: new Map(),
          places: null,
          asking: null,
          owed: true,
        };
      }
      void load().then(() => {
        if (ongoing) {
          void missing();
          return;
        }
        void send();
        void refreshPlaces();
      });
    },

    close,

    /** A pessoa saiu ou outra entrou: o que esperava por ela se apaga. */
    forget: () => change({ lost: [] }),

    /** A pessoa leu o aviso de retirada. */
    dismiss: () => change({ withdrawn: [] }),

    /** O que quem entrou com a senha precisa fazer com a frase antes de seguir. */
    async phraseFor({ person, deviceId }: Session, wantsChange: boolean): Promise<Queue["phrase"]> {
      if (!canCipher()) return null;
      const vaults = await disk.vaults().catch(() => null);
      if (!vaults) return null;
      const known = vaults.find((vault) => vault.person === person.id && vault.device === deviceId);
      if (!known) return "create";
      return wantsChange && known.format === vaultFormat ? "change" : null;
    },

    /** Da senha fica só uma chave derivada, para recusar a frase igual. Some ao terminar. */
    expectPhrase(password: string, phrase: "create" | "change") {
      sames = 0;
      rival = createRival(password);
      change({ phrase });
    },

    forgetPhrase() {
      rival = null;
      change({ phrase: null });
    },

    /** Cria o cofre, ou troca a frase do que já existe. */
    async setPhrase(phrase: string): Promise<PhraseRefusal | null> {
      const mine = desk;
      const session = mine?.farm?.session;
      if (!mine || !session?.lock || !rival) return "EXPIRED";
      const { lock, deviceId: device, person, role } = session;
      const same = await isRival(await rival, phrase);
      if (desk !== mine) return null;
      if (same) {
        sames += 1;
        if (sames < 5) return "SAME";
        rival = null;
        return "EXPIRED";
      }
      if (!(await installApp())) return "FAILED";
      try {
        const done = await alone(mine, async (here) => {
          if (here) {
            if (here.format !== vaultFormat) return false;
            const next = await rewrap(here, { session: lock }, { phrase });
            return next !== null && disk.putVault(next);
          }
          const profile = { alias: person.alias, role, since: Date.now() };
          const place = { person: person.id, device };
          await disk.addVault(await createVault(place, profile, phrase, lock));
          return true;
        });
        if (!done) return "FAILED";
      } catch (error) {
        return saveProblem(error) === "NO_SPACE" ? "NO_SPACE" : "FAILED";
      }
      await navigator.storage?.persist?.();
      // Quem entrou depois pode estar criando a própria frase.
      if (desk !== mine) return null;
      rival = null;
      change({ phrase: null });
      tell();
      await load();
      void refreshPlaces();
      return null;
    },

    /** Abre com a frase o que a sessão desta pessoa não abriu. */
    async unlock(phrase: string): Promise<Denial | null> {
      const mine = desk;
      if (!mine) return null;
      const closed = (vault: StoredVault) =>
        vault.person === mine.owner.person.id && !mine.vaults.some((open) => isSame(vault, open));
      const vaults = await tryPhrase(phrase, closed);
      if (typeof vaults === "string") return vaults;
      if (desk !== mine) return null;
      mine.vaults.push(...vaults);
      const session = mine.farm?.session.lock;
      if (session) {
        // Se não gravar, o cofre continua aberto aqui, e a próxima visita pede a frase de novo.
        await alone(mine, async (here) => {
          if (!here || !vaults.some((vault) => isSame(here, vault))) return;
          const next = await rewrap(here, { phrase }, { session });
          if (next) await disk.putVault(next);
        }).catch(() => {});
      }
      await load();
      void send();
      void refreshPlaces();
      return null;
    },

    save: (key: string, note: NoteText) => store(key, note),
    record: (key: string, work: Work) => store(key, work),
    refreshPlaces,

    /** O sinal ou a pessoa voltou: envia o que falta e pede a lista que a abertura não trouxe. */
    resume: () => send().then(missing),

    /** Confere de novo o preparo do aparelho, a pedido da pessoa. */
    reload: () => load().then(missing),
  };
}

const newestFirst = (a: Entry, b: Entry) =>
  (b.content?.occurredAt ?? "").localeCompare(a.content?.occurredAt ?? "");

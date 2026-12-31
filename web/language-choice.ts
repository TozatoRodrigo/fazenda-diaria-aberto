import { isRecord } from "./api.js";
import { isLanguage, type Language, language } from "./language.js";
import { createStore } from "./store.js";

/**
 * A escolha de idioma neste aparelho e na conta. Aqui fica só o último idioma visto e, por pessoa, a
 * escolha e se a conta já a tem. Nunca um nome: quem olha a tela de entrada não descobre quem usa o
 * aparelho. O que é de cada pessoa só se lê depois que a sessão ou a frase diz quem ela é.
 */
const place = "fazenda-diaria:idioma";

type Choice = { language: Language; sent: boolean };
type Kept = { last: Language | null; people: Record<string, Choice> };

/** O que estiver fora da forma é ignorado: aviso de outra aba e texto do aparelho não são confiáveis. */
export function readKept(written: string | null): Kept {
  let value: unknown = null;
  try {
    value = JSON.parse(written ?? "null");
  } catch {
    // Um texto quebrado vale como nada guardado.
  }
  const { last, people } = isRecord(value) ? value : {};
  return {
    last: isLanguage(last) ? last : null,
    people: Object.fromEntries(
      Object.entries(isRecord(people) ? people : {}).flatMap(([id, one]) =>
        isRecord(one) && isLanguage(one.language) && typeof one.sent === "boolean"
          ? [[id, { language: one.language, sent: one.sent }]]
          : [],
      ),
    ),
  };
}

/** O primeiro idioma do navegador que a tela tem. A região não conta: “es-MX” é espanhol. */
export function preferred(wanted: readonly string[]): Language {
  for (const tag of wanted) {
    const [base] = tag.toLowerCase().split("-");
    if (base === "pt") return "pt-BR";
    if (base === "en" || base === "es") return base;
  }
  return "pt-BR";
}

/** Guarda a escolha na conta de quem está com o acesso. */
type Send = (language: Language) => Promise<unknown>;

export type LanguageControl = ReturnType<typeof createLanguage>;

/** `vaults` diz de quem são os cofres deste aparelho. */
export function createLanguage(vaults: () => Promise<{ person: string }[]>) {
  /** O aparelho sem espaço ou sem permissão: a escolha dura enquanto a aba estiver aberta. */
  let unwritten: Kept | null = null;
  /** De quem é a tela aberta agora, e o idioma que a conta tem. */
  let person: string | null = null;
  let account: Language | null = null;
  /** Troca feita na tela fechada: de quem entrar primeiro nesta aba, ou de quem abriu com a frase. */
  let switchedFor: string | null = null;
  let sending = 0;
  /** A conta ainda não guardou a escolha, e nenhum pedido está a caminho. */
  const late = createStore(false);

  function recall(): Kept {
    if (unwritten) return unwritten;
    try {
      return readKept(localStorage.getItem(place));
    } catch {
      return readKept(null);
    }
  }

  const mine = () => (person === null ? undefined : recall().people[person]);

  function tell() {
    const next = sending === 0 && mine()?.sent === false;
    if (next !== late.read()) late.put(next);
  }

  function keep(change: Partial<Kept>) {
    const next = { ...recall(), ...change };
    try {
      localStorage.setItem(place, JSON.stringify(next));
      unwritten = null;
    } catch {
      unwritten = next;
    }
  }

  const keepOf = (id: string, choice: Choice) =>
    keep({ people: { ...recall().people, [id]: choice } });

  function keepMine(choice: Choice) {
    if (person !== null) keepOf(person, choice);
  }

  function show(next: Language) {
    keep({ last: next });
    language.put(next);
  }

  /**
   * Quem abre com a frase precisa do idioma aqui. Quem não tem cofre não deixa rastro: a escolha que
   * a conta já guardou sai do aparelho.
   */
  async function tidy() {
    const owners = await vaults().then(
      (all) => new Set(all.map((vault) => vault.person)),
      () => null,
    );
    if (!owners) return;
    if (person !== null && account && !mine() && owners.has(person))
      keepMine({ language: account, sent: true });
    const people = Object.entries(recall().people);
    const kept = people.filter(([id, { sent }]) => !sent || owners.has(id));
    if (kept.length < people.length) keep({ people: Object.fromEntries(kept) });
  }

  return {
    late: { read: late.read, subscribe: late.subscribe },

    /** Antes do primeiro desenho, sem rede: o último visto aqui, o do navegador ou o português. */
    start() {
      language.put(recall().last ?? preferred(navigator.languages));
      addEventListener("storage", ({ key, newValue }) => {
        if (key !== place) return;
        unwritten = null;
        const { last, people } = readKept(newValue);
        // Com a tela aberta só vale a escolha da mesma pessoa. A tela fechada segue o último visto.
        const next = person === null ? last : people[person]?.language;
        if (next) language.put(next);
        tell();
      });
    },

    /** Troca na tela de entrada ou fechada. Ainda não se sabe de quem é. */
    switchHere(next: Language) {
      if (next === language.read()) return;
      switchedFor = "next";
      show(next);
    },

    /** Alguém entrou por outra aba. A troca feita aqui não é de quem entrou lá. */
    passBy() {
      if (switchedFor === "next") switchedFor = null;
    },

    /** Troca feita por quem está com a tela aberta. */
    choose(next: Language) {
      // Tocar de novo no idioma que já é o dela não muda nada na conta.
      if (next === language.read() && next === (mine()?.language ?? account)) return;
      keepMine({ language: next, sent: false });
      show(next);
      tell();
    },

    /** Uma sessão se abriu: decide o idioma antes de a tela aparecer. */
    enter(id: string, held: Language | null) {
      const switched = switchedFor === "next" || switchedFor === id;
      switchedFor = null;
      person = id;
      account = held;
      const own = mine();
      // A escolha pode ter chegado à conta sem que a resposta voltasse.
      if (own?.sent === false && own.language !== held) show(own.language);
      else if (held) {
        if (own) keepMine({ language: held, sent: true });
        show(held);
      } else if (switched) keepMine({ language: language.read(), sent: false });
      tell();
      void tidy();
    },

    /** A frase abriu a tela, sem falar com o servidor. */
    enterAlone(id: string) {
      person = id;
      account = null;
      const own = mine();
      if (own) show(own.language);
      switchedFor = switchedFor === "next" && !own ? id : null;
      tell();
    },

    /** Ninguém está com a tela aberta. O idioma dela fica. */
    leave() {
      person = null;
      account = null;
      tell();
    },

    /** O cofre da pessoa nasceu ou sumiu deste aparelho. */
    tidy,

    /** Manda à conta a escolha que falta, uma de cada vez. A última que a pessoa fez é a que fica. */
    async send(id: string, send: Send) {
      const round = async () => {
        while (person === id) {
          const own = mine();
          if (own?.sent !== false) return;
          await send(own.language);
          // Ela pode ter saído no meio do caminho: a marca é de quem escolheu, e a conta em uso não muda.
          if (recall().people[id]?.language === own.language) keepOf(id, { ...own, sent: true });
          if (person === id) account = own.language;
        }
      };
      if (person !== id || mine()?.sent !== false) return;
      sending += 1;
      tell();
      // Duas abas mandariam ao mesmo tempo, e a escolha mais velha poderia chegar por último.
      const locks: LockManager | undefined = globalThis.navigator?.locks;
      await (locks ? locks.request(place, round) : round()).catch(() => {});
      sending -= 1;
      tell();
      void tidy();
    },
  };
}

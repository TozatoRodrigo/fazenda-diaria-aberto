import type { ReactNode } from "react";
import type { components } from "../contrato/generated.js";
import type { Farm, Problem, Rule } from "./api.js";
import type { Place, Work } from "./cipher.js";
import type { RecordEntry } from "./entries-api.js";
import type { Lot } from "./lots-api.js";
import type { AnyUnit } from "./numbers.js";
import type { Task } from "./review-api.js";
import type { TaskProps } from "./review-forms.js";
import type { Fields } from "./work-draft.js";

// O que muda de um tipo de lançamento para outro: campos, resumo, efeito no estoque e palavras. As
// telas de anotar, listar e conferir são uma só e perguntam aqui. A lista dos tipos está em `works.ts`.

type Schemas = components["schemas"];
export type Operation = Schemas["Operation"];
export type Kind = Operation["kind"];
/** O corpo de um ou mais tipos: `Of<"milk_production">`. */
export type Of<K extends Kind, O = Operation> = O extends { kind: infer Q }
  ? K extends Q
    ? O
    : never
  : never;

export type NameOf = (lot: string) => string;
/** O nome do dado, o valor para comparar e o valor para ler. */
export type Fact = readonly [name: string, value: string | null, text: string];
/** O que o registro conferido põe ou tira de um lote. Quem lança é o servidor. */
export type Effect = { lot: string; quantity: string; unit: AnyUnit; direction: "in" | "out" };
export type Read<O extends Operation> =
  { work: Omit<Work, "occurredAt" | "operation"> & { operation: O } } | { errors: Fields };
/** Título e texto de um aviso. */
export type Told = readonly [title: string, text: string];
/** O pedido recusado: a decisão, como o registro estava e o lote cuja contagem já o inclui. */
export type Asked = { task: Task; state: RecordEntry["state"]; counted: string | null };

export type FieldsProps = {
  fields: Fields;
  errors: Fields;
  /** Nulo: este aparelho ainda não tem a lista de lotes. */
  places: Place[] | null;
  write: (part: Fields) => void;
  /** Na correção o tipo do registro não muda: a escolha dele não aparece. */
  correcting: boolean;
};

export type MoreProps = {
  farm: Farm;
  entry: RecordEntry;
  nameOf: NameOf;
  /** Os lotes do registro já lidos. Vazio enquanto não chegam. */
  lots: Lot[];
  /** O servidor mudou algo do registro. Quem mostra relê. */
  onChanged: () => void;
  /** Este registro não muda mais. A decisão sai da tela, e quem chama explica por quê. */
  hold: () => void;
};

/** Um formulário de lançamento e os tipos que ele grava. */
export interface Trade<O extends Operation = Operation> {
  kinds: readonly O["kind"][];
  /** O desenho ao lado do título. */
  image?: string;
  /** Função, como tudo aqui que se lê: responde no idioma em que a pessoa está. */
  form(): {
    /** Nome curto, acima do título e no caminho entre os formulários da mesma área. */
    caps: string;
    title: string;
    /** O que se anota aqui, para a linha de Anotar: “ordenha”. */
    offers: readonly string[];
    /** Quando há algo por salvar: “Continue a ordenha que ainda não foi salva”. */
    pending: string;
    /** Enquanto grava no aparelho: “Salvando a ordenha…”. */
    saving: string;
    /** O botão depois de salvar: “Anotar outra”. */
    another: string;
    /** O nome da tela ao lado da seta do celular: “Anotar leite”. */
    here: string;
  };
  words(): Words;
  /** Conferir depende do saldo informado do lote. A tela mostra o saldo e o cobra quando falta. */
  stock: boolean;

  // Os campos

  /** O que a tela já traz preenchido. Igual ao sugerido, o campo não conta como escrito. */
  suggest(): Fields;
  /** O que mais muda junto com um campo. */
  tidy?(part: Fields): Fields;
  /** Os campos, com o `<Leaving />` do formulário logo depois do primeiro bloco. */
  Fields(props: FieldsProps): ReactNode;
  read(fields: Fields, places: Place[] | null): Read<O>;
  /** O registro do jeito que os campos mostram, sem o dia. */
  fieldsOf(operation: O): Fields;
  /** O aviso que sai quando a pessoa mexe em um campo, se tiver outro nome. */
  errorOf?: Readonly<Record<string, string>>;
  /** Recusa que é de um campo, com o texto dele. As outras vão para o aviso. */
  wrong?(refusal: Problem | Rule, operation: O): Fields | null;

  // O registro

  is(value: Record<string, unknown>): boolean;
  /** Os lotes citados que já têm nome escolhido, na ordem em que o registro os usa. */
  lots(operation: O): string[];
  effects(operation: O): Effect[];
  /** Resumo em três linhas. `place` é o nome dos lotes, ou nulo quando não se sabe. */
  summary(operation: O, place: string | null): { title: string; detail?: string; place?: string };
  /** O que se compara de uma versão para outra, sem o dia. */
  facts(operation: O, nameOf: NameOf): Fact[];
  /** O registro em uma linha, em partes e sem o dia. */
  tell(operation: O, nameOf: NameOf): string[];
  /** O que falta para conferir, com o nome em `missingNames`. O saldo do lote não entra aqui. */
  missing(operation: O): string[];
  missingNames(): Readonly<Record<string, string>>;
  /** Onde o servidor acha os parecidos do mesmo dia. */
  search(operation: O): Pick<Schemas["EntrySearch"], "activity" | "kind">;

  // A conferência

  /** O conferido que ligar ao original desfaz, quando não é saída nem entrada de lote. */
  undo?(operation: O): { title: string; name: string } | null;
  /** Recusa explicada do jeito deste tipo. `opened` é o dia da contagem que já inclui o registro. */
  why?(refusal: Problem | Rule, operation: O, opened: string | null, asked: Asked): Told | null;
  /** No lugar do Aprovar direto e da correção da gestão, quando a decisão leva mais dados. */
  Approve?(props: TaskProps): ReactNode;
  Correct?(props: TaskProps): ReactNode;
  /** Só para a gestão: antes da decisão, no pendente, e abaixo dela, no conferido. */
  Notice?(props: MoreProps): ReactNode;
  More?(props: MoreProps): ReactNode;
}

export type Words = {
  /** Como o lote se chama aqui: “tanque”. */
  lot: string;
  /** A lista que os campos da correção esperam: “tanques”. Nulo: eles não precisam dela. */
  lots: string | null;
  /** O que o registro não conferido deixa de fazer: “nada soma no tanque”. */
  nothing: string;
  /** O mesmo para o repetido, que tem sujeito: “não soma no tanque”. */
  never: string;
  approved: string;
  /** No lugar do motivo, para quem anotou, quando o motivo contaria o que outra pessoa registrou. */
  returned?: string;
  /** A gestão corrige o que já valia: “O tanque passa a contar só o valor corrigido.” */
  corrected: string;
  /** Já há um parecido no dia. `ask` vem antes de decidir e `refused` depois da recusa. */
  suspected: { title: string; ask: string; refused: string; distinct: string };
  /** Os dois nunca valem juntos, nem confirmando. */
  neverBoth?: Told;
  original: { about: string; waits: string; none: string };
};

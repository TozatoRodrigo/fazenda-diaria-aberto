import type { components } from "../../contrato/generated.js";

// O que é só do leite na comparação de mentira: as duas bases da API da F19. O que está livre no
// tanque a pessoa escreve. O que o laticínio aceitou quem sabe é a coleta.

type Schemas = components["schemas"];
export type Milk = Extract<Schemas["Subject"], { product: "milk" }>;

const fields = {
  tank: ["lotId", "lotVersion", "litres"],
  accepted: ["collectionId", "collectionVersion"],
};

/** Campo que não é da base pedida é recusado, como `litres` no acerto e rendimento em qualquer leite. */
export function isMilk(subject: Milk, asked: object): boolean {
  const { product: _, source, ...rest } = subject;
  const own = fields[source] ?? [];
  const sent = Object.keys(rest);
  return (
    sent.length === own.length &&
    own.every((field) => sent.includes(field)) &&
    (subject.source === "accepted" || Number(subject.litres) > 0) &&
    !JSON.stringify(asked).includes("ieldBps")
  );
}

/** Os litros em discussão são aviso, nunca entram na conta. Sem aceite, não há o que dizer deles. */
export const disputeOf = (collection: Schemas["Collection"] | undefined) =>
  collection && collection.disputedLitres !== null
    ? { disputedLitres: collection.disputedLitres }
    : {};

/** O mês do acerto é o da coleta, não o da consulta nem o do pagamento. */
export const monthOf = (collection: Schemas["Collection"] | undefined) =>
  collection ? { referenceMonth: collection.day.slice(0, 7) } : {};

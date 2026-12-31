import type { components } from "../contrato/generated.js";
import { type CattleKind, cattleEffect, cattleSchemas } from "./cattle.js";
import { milli, positiveQuantity } from "./stock.js";
import type { Effect } from "./stock-effects.js";
import { activity, center, cents, nullable, text } from "./validation.js";

// O que muda de um tipo de registro para outro: formato, destino, efeito no estoque e suspeita de repetido.
// Cada fatia acrescenta aqui os seus tipos. Até lá são recusados com 400.
type Schemas = components["schemas"];
type WithdrawalKind = "milk_use" | "milk_discard" | "milk_collection";
type CoffeeKind = "coffee_harvest" | "coffee_processing";
export type Operation = Extract<
  Schemas["Operation"],
  { kind: "milk_production" | WithdrawalKind | CoffeeKind | CattleKind | "expense" | "no_activity" }
>;
export type Fact = { day: string; operation: Operation };

const measurement = {
  oneOf: [
    {
      type: "object",
      additionalProperties: false,
      required: ["mode"],
      properties: { mode: { type: "string", enum: ["day"] } },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["mode", "shift"],
      properties: {
        mode: { type: "string", enum: ["shift"] },
        shift: { type: "string", enum: ["morning", "afternoon", "night"] },
      },
    },
  ],
};
// O formato sozinho aceita o prefixo "urn:uuid:".
const lotId = nullable({ type: "string", format: "uuid", maxLength: 36 });
// Um lote e uma quantidade.
const single = (kinds: Operation["kind"][], unit: string, extra: Record<string, object> = {}) => ({
  type: "object",
  additionalProperties: false,
  required: ["kind", "lotId", "quantity", "unit", ...Object.keys(extra)],
  properties: {
    kind: { type: "string", enum: kinds },
    lotId,
    quantity: nullable(positiveQuantity),
    unit: { type: "string", enum: [unit] },
    ...extra,
  },
});
const coffeeProcessing = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "lotId", "consumedKg", "outputLotId", "bags", "unit"],
  properties: {
    kind: { type: "string", enum: ["coffee_processing"] },
    lotId,
    consumedKg: nullable(positiveQuantity),
    outputLotId: lotId,
    bags: nullable(positiveQuantity),
    unit: { type: "string", enum: ["bag60kg"] },
  },
};
// Preço e destino podem faltar. O plano é só da gestão: aqui é campo a mais.
export const expenseOperation = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "category", "amountCents", "activity"],
  properties: {
    kind: { type: "string", enum: ["expense"] },
    category: text(80),
    amountCents: nullable(cents),
    activity: nullable(center),
    lotId: { type: "string", format: "uuid", maxLength: 36 },
  },
};
// A ausência só diz a atividade: lote ou quantidade zero são campo a mais.
const noActivity = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "activity"],
  properties: { kind: { type: "string", enum: ["no_activity"] }, activity },
};
// Tudo o que não leva plano de gasto.
// Aceite e venda não são da equipe: como campo a mais, a retirada que os traz é recusada.
export const productionOperation = {
  oneOf: [
    single(["milk_production"], "litre", { measurement }),
    single(["milk_use", "milk_discard", "milk_collection"], "litre"),
    single(["coffee_harvest"], "kgHarvest"),
    coffeeProcessing,
    ...cattleSchemas(lotId),
    noActivity,
  ],
};
export const operationSchema = { oneOf: [...productionOperation.oneOf, expenseOperation] };

// Os lotes citados e a atividade que cada um precisa ter. Nulo é o que a pessoa ainda não sabe.
// "unit" separa as duas etapas do café, a única atividade com mais de uma unidade.
type Destination = { lotId: string | null; activity: string | null; unit?: Schemas["StockUnit"] };
export function destinations(operation: Operation): Destination[] {
  switch (operation.kind) {
    case "milk_production":
    case "milk_use":
    case "milk_discard":
    case "milk_collection":
      return [{ lotId: operation.lotId, activity: "milk" }];
    case "coffee_harvest":
      return [{ lotId: operation.lotId, activity: "coffee", unit: "kgHarvest" }];
    case "coffee_processing":
      return [
        { lotId: operation.lotId, activity: "coffee", unit: "kgHarvest" },
        { lotId: operation.outputLotId, activity: "coffee", unit: "bag60kg" },
      ];
    case "cattle_in":
    case "cattle_out":
    case "weighing":
      return [{ lotId: operation.lotId, activity: "beef" }];
    case "expense":
      return [{ lotId: operation.lotId ?? null, activity: operation.activity }];
    case "no_activity":
      return [];
  }
}

const withdrawals: Record<WithdrawalKind, "consumption" | "loss" | "exit"> = {
  milk_use: "consumption",
  milk_discard: "loss",
  milk_collection: "exit",
};

// O que o registro conferido lança. Desfazer é o mesmo efeito no sentido contrário, em "lockStock".
export function effectsOf({ day, operation }: Fact): Effect[] {
  switch (operation.kind) {
    case "milk_production":
    case "coffee_harvest": {
      const { lotId, quantity } = operation;
      return [{ kind: "production", direction: "in", day, lotId, quantity }];
    }
    case "coffee_processing": {
      const { lotId, consumedKg, outputLotId, bags } = operation;
      const step = { kind: "processing", day } as const;
      return [
        { ...step, direction: "out", lotId, quantity: consumedKg, otherLotId: outputLotId },
        { ...step, direction: "in", lotId: outputLotId, quantity: bags, otherLotId: lotId },
      ];
    }
    case "milk_use":
    case "milk_discard":
    case "milk_collection": {
      const { kind, lotId, quantity } = operation;
      return [{ kind: withdrawals[kind], direction: "out", day, lotId, quantity }];
    }
    case "cattle_in":
    case "cattle_out":
    case "weighing":
      return [cattleEffect(day, operation)];
    case "expense":
    case "no_activity":
      return [];
  }
}

// Teto do que entrou, não conversão: 60 kg por saca. O rendimento é o que a pessoa mediu.
export const exceedsInput = (operation: Operation) =>
  operation.kind === "coffee_processing" &&
  operation.bags !== null &&
  operation.consumedKg !== null &&
  milli(operation.bags) * 60n > milli(operation.consumedKg);

// A regra que diz se duas categorias de gasto são a mesma: não contam maiúsculas, espaços a mais nem a
// forma do acento. Vale para o aviso de repetido e para somar e filtrar os gastos.
export const categoryKey = (value: string) =>
  `lower(btrim(regexp_replace(normalize(${value}, NFC) COLLATE pg_c_utf8, '\\s+', ' ', 'g')))`;

// Outro registro ("o") que pode ser o mesmo fato que "e": mesmo tipo e mesmo dia. A autoria não entra.
// Ordenha: mesmo tanque ou um sem tanque, e mesma medida ou um deles Total do dia, qualquer quantidade.
// Retirada e café: mesmos lotes e quantidades, em número, porque "500" e "500.0" são iguais. Várias cargas
// no dia são normais, e o que falta só se compara quando a gestão completa.
// Entrada e saída de gado: mesmo lote e número de cabeças. Pesagem não muda cabeças e não avisa.
// Gasto: mesma categoria, pela regra acima, e mesmo valor ou um deles sem valor.
// Compara o que as pessoas escreveram, não o plano.
export const equivalent = `o.id <> e.id AND o.day = e.day AND o.state IN ('pending', 'reviewed')
  AND o.kind = e.kind AND CASE
    WHEN e.kind = 'milk_production' THEN (o.lot_id = e.lot_id OR o.lot_id IS NULL OR e.lot_id IS NULL)
      AND (o.operation->'measurement' = e.operation->'measurement'
        OR 'day' IN (o.operation #>> '{measurement,mode}', e.operation #>> '{measurement,mode}'))
    WHEN e.kind IN ('milk_use', 'milk_discard', 'milk_collection', 'coffee_harvest')
      THEN o.lot_id = e.lot_id
      AND (o.operation->>'quantity')::numeric = (e.operation->>'quantity')::numeric
    WHEN e.kind IN ('cattle_in', 'cattle_out') THEN o.lot_id = e.lot_id
      AND (o.operation->>'heads')::numeric = (e.operation->>'heads')::numeric
    WHEN e.kind = 'coffee_processing' THEN o.lot_id = e.lot_id
      AND (o.operation->>'outputLotId')::uuid = (e.operation->>'outputLotId')::uuid
      AND (o.operation->>'consumedKg')::numeric = (e.operation->>'consumedKg')::numeric
      AND (o.operation->>'bags')::numeric = (e.operation->>'bags')::numeric
    WHEN e.kind = 'expense'
      THEN ${categoryKey("o.operation->>'category'")} = ${categoryKey("e.operation->>'category'")}
      AND ((o.operation->>'amountCents')::numeric = (e.operation->>'amountCents')::numeric)
        IS NOT FALSE
  END`;

// Entregas que podem ser a saída de gado "e": mesmo lote, dia e número de cabeças, e ainda sem apontamento.
export const unlinkedDeliveries = `SELECT d.id, d.sale_id AS "saleId", d.created_at AS "receivedAt"
  FROM deliveries d JOIN sales s ON s.id = d.sale_id
  WHERE e.kind = 'cattle_out' AND d.entry_id IS NULL AND d.day = e.day AND s.lot_id = e.lot_id
    AND d.quantity = (e.operation->>'heads')::numeric
  ORDER BY d.created_at, d.id LIMIT 10`;

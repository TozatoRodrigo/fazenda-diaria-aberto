import type { ReactNode } from "react";
import type { Problem, Rule } from "./api.js";
import { texts } from "./language.js";
import type { Told } from "./trade.js";

export const words = texts(
  {
    title: "Coletas de leite",
    refresh: "Atualizar",
    loading: "Buscando as coletas…",
    busy: "Buscando…",
    listed: (total: string, one: boolean) => `${total} ${one ? "coleta" : "coletas"}`,
    /** Ainda há outra parte da lista por buscar. */
    showing: (total: string, one: boolean) => `Mostrando ${total} ${one ? "coleta" : "coletas"}`,
    unlisted: "Não foi possível abrir as coletas",
    none: "Nenhuma coleta conferida ainda",
    noneWhy: "Anote a coleta e confira o registro. Depois disso, o aceite do laticínio entra aqui.",
    record: "Anotar a coleta",
    toPending: "Ver as pendências",
    acceptedLitres: (litres: string) => `${litres} aceitos`,

    one: "Coleta",
    backToList: "Voltar às coletas",
    ofDay: (day: string) => `Coleta de ${day}`,
    opening: "Abrindo a coleta…",
    unreadAfter: "A decisão foi guardada. Falta só mostrar como a coleta ficou.",
    unopened: "Não foi possível abrir a coleta",
    acceptance: "Aceite do laticínio",
    closed:
      "Esta coleta está resolvida e não muda mais. A decisão não mexeu no saldo do tanque nem lançou recebimento.",
    missing: [
      "Esta coleta não está disponível",
      "Ela não existe, ou a retirada dela foi ligada a outra.",
    ] satisfies Told,
    toList: "Ver as coletas",
    resolved: "Coleta resolvida",
    disputed: "Diferença em discussão",
    resolvedWith: (litres: string) => `${litres} aceitos.`,
    disputedWith: (litres: string) =>
      `${litres} aceitos. Os litros ainda podem mudar até você resolver.`,

    parts: { taken: "Retirado", accepted: "Aceito", disputed: "Em discussão" },
    simulate: "Simular acerto",
    toRecord: "Ver registro da retirada",
    readingTank: "Buscando o saldo do tanque…",
    noTank: "Não foi possível ler o saldo do tanque agora.",
    readTank: "Ler o saldo de novo",
    unknownBalance: "saldo não informado",
    tankNow: (tank: ReactNode, balance: ReactNode) => (
      <>
        {tank} agora: {balance}
      </>
    ),

    nothingToDispute: "Sem diferença não há o que discutir. Resolva a coleta.",
    noReason: "Escolha o motivo da diferença.",
    stillDisputed: "Em discussão, os litros ainda mudam. Resolva quando houver acordo.",
    noEffect: "O aceite não muda o que saiu do tanque nem lança recebimento.",
    howMany: "Quantos litros o laticínio aceitou?",
    litres: "litros",
    why: "Por que houve diferença?",
    resolve: "Resolver",
    dispute: "Deixar em discussão",
    saving: "Guardando…",
    again: "Tentar de novo",

    confirm: (litres: string) => `Resolver com ${litres} aceitos?`,
    left: (litres: string) => `Saíram ${litres} do tanque.`,
    same: "Sem diferença.",
    final: "Depois de resolvida, a coleta não muda mais.",
    resolveWith: (litres: string) => `Resolver com ${litres}`,
    resolving: "Resolvendo…",
    back: "Voltar aos litros",

    /** Recusas em que reler mostra o que a pessoa precisa para decidir de novo. */
    changed: {
      VERSION_CONFLICT: [
        "Esta coleta já mudou",
        "Outra pessoa ou outra aba decidiu antes. O seu pedido não foi gravado. Releia antes de decidir.",
      ],
      KEY_CONFLICT: [
        "O primeiro envio já tinha chegado",
        "Releia a coleta para ver como ela ficou.",
      ],
      INVALID_STATE: [
        "O sistema não aceitou esta decisão",
        "A coleta pode já estar resolvida, ou os litros passam do que saiu do tanque. Nada foi gravado. Releia a coleta.",
      ],
      NOT_FOUND: [
        "Esta coleta não está mais disponível",
        "Nada foi gravado. Releia para ver o que mudou.",
      ],
    } satisfies Partial<Record<Problem | Rule, Told>>,
    reread: "Reler a coleta",
    unsure: "Ainda sem confirmação",
    denied: "Sem permissão",
    unsaved: "Nada foi gravado",

    history: "Histórico",
    readingHistory: "Buscando o histórico…",
    noHistory: "Não foi possível abrir o histórico",

    finding: "Buscando a coleta…",
    held: "Enquanto houver aceite do laticínio, esta retirada não se corrige, não se devolve nem se liga a outra. O que foi aceito está na coleta.",
    noAnswer: "Falta informar o que o laticínio aceitou.",
    unfound: "A coleta desta retirada não apareceu.",
    see: "Ver coleta",
  },
  {
    title: "Milk pickups",
    refresh: "Refresh",
    loading: "Loading milk pickups…",
    busy: "Loading…",
    listed: (total, one) => `${total} ${one ? "milk pickup" : "milk pickups"}`,
    showing: (total, one) => `Showing ${total} ${one ? "milk pickup" : "milk pickups"}`,
    unlisted: "Could not open the milk pickups",
    none: "No milk pickups reviewed yet",
    noneWhy:
      "Record the milk pickup and review the record. After that, what the milk plant accepted goes here.",
    record: "Record the milk pickup",
    toPending: "See pending items",
    acceptedLitres: (litres) => `${litres} accepted`,

    one: "Milk pickup",
    backToList: "Back to milk pickups",
    ofDay: (day) => `Milk pickup on ${day}`,
    opening: "Opening the milk pickup…",
    unreadAfter: "The decision was saved. The updated milk pickup just has not loaded yet.",
    unopened: "Could not open the milk pickup",
    acceptance: "Accepted by the milk plant",
    closed:
      "This milk pickup is resolved and will not change anymore. The decision did not change the bulk tank balance and did not record any payment received.",
    missing: [
      "This milk pickup is not available",
      "It does not exist, or its milk taken out was linked to another one.",
    ],
    toList: "See milk pickups",
    resolved: "Milk pickup resolved",
    disputed: "Difference in dispute",
    resolvedWith: (litres) => `${litres} accepted.`,
    disputedWith: (litres) =>
      `${litres} accepted. The liters can still change until you resolve it.`,

    parts: { taken: "Taken out", accepted: "Accepted", disputed: "In dispute" },
    simulate: "Simulate settlement",
    toRecord: "See the record of the milk taken out",
    readingTank: "Loading the bulk tank balance…",
    noTank: "Could not read the bulk tank balance now.",
    readTank: "Read the balance again",
    unknownBalance: "balance not provided",
    tankNow: (tank, balance) => (
      <>
        {tank} now: {balance}
      </>
    ),

    nothingToDispute: "With no difference, there is nothing to dispute. Resolve the milk pickup.",
    noReason: "Choose the reason for the difference.",
    stillDisputed:
      "While in dispute, the liters can still change. Resolve it when there is an agreement.",
    noEffect:
      "What the milk plant accepted does not change what left the bulk tank and does not record any payment received.",
    howMany: "How many liters did the milk plant accept?",
    litres: "liters",
    why: "Why was there a difference?",
    resolve: "Resolve",
    dispute: "Leave in dispute",
    saving: "Saving…",
    again: "Try again",

    confirm: (litres) => `Resolve with ${litres} accepted?`,
    left: (litres) => `${litres} left the bulk tank.`,
    same: "No difference.",
    final: "Once resolved, the milk pickup will not change anymore.",
    resolveWith: (litres) => `Resolve with ${litres}`,
    resolving: "Resolving…",
    back: "Back to the liters",

    changed: {
      VERSION_CONFLICT: [
        "This milk pickup has already changed",
        "Another person or another tab decided first. Your request was not saved. Reload before deciding.",
      ],
      KEY_CONFLICT: [
        "The first submission had already arrived",
        "Reload the milk pickup to see how it looks now.",
      ],
      INVALID_STATE: [
        "The system did not accept this decision",
        "The milk pickup may already be resolved, or the liters are more than what left the bulk tank. Nothing was saved. Reload the milk pickup.",
      ],
      NOT_FOUND: [
        "This milk pickup is no longer available",
        "Nothing was saved. Reload to see what changed.",
      ],
    },
    reread: "Reload the milk pickup",
    unsure: "Not confirmed yet",
    denied: "Not allowed",
    unsaved: "Nothing was saved",

    history: "History",
    readingHistory: "Loading the history…",
    noHistory: "Could not open the history",

    finding: "Loading the milk pickup…",
    held: "While there are liters accepted by the milk plant, this milk taken out cannot be corrected, returned or linked to another one. What was accepted is in the milk pickup.",
    noAnswer: "What the milk plant accepted has not been entered yet.",
    unfound: "The milk pickup for this milk taken out did not show up.",
    see: "See milk pickup",
  },
  {
    title: "Recolecciones de leche",
    refresh: "Actualizar",
    loading: "Buscando las recolecciones…",
    busy: "Buscando…",
    listed: (total, one) => `${total} ${one ? "recolección" : "recolecciones"}`,
    showing: (total, one) => `Mostrando ${total} ${one ? "recolección" : "recolecciones"}`,
    unlisted: "No se pudieron abrir las recolecciones",
    none: "Aún no hay ninguna recolección revisada",
    noneWhy:
      "Anote la recolección y revise el registro. Después, lo aceptado por la planta entra aquí.",
    record: "Anotar la recolección",
    toPending: "Ver los pendientes",
    acceptedLitres: (litres) => `${litres} aceptados`,

    one: "Recolección",
    backToList: "Volver a las recolecciones",
    ofDay: (day) => `Recolección del ${day}`,
    opening: "Abriendo la recolección…",
    unreadAfter: "La decisión se guardó. Solo falta mostrar cómo quedó la recolección.",
    unopened: "No se pudo abrir la recolección",
    acceptance: "Aceptado por la planta",
    closed:
      "Esta recolección está resuelta y ya no cambia. La decisión no cambió el saldo del tanque ni registró ningún cobro.",
    missing: [
      "Esta recolección no está disponible",
      "No existe, o su salida de leche se vinculó a otra.",
    ],
    toList: "Ver las recolecciones",
    resolved: "Recolección resuelta",
    disputed: "Diferencia en disputa",
    resolvedWith: (litres) => `${litres} aceptados.`,
    disputedWith: (litres) =>
      `${litres} aceptados. Los litros aún pueden cambiar hasta que usted la resuelva.`,

    parts: { taken: "Salió", accepted: "Aceptado", disputed: "En disputa" },
    simulate: "Simular liquidación",
    toRecord: "Ver el registro de la salida de leche",
    readingTank: "Buscando el saldo del tanque…",
    noTank: "No se pudo leer el saldo del tanque ahora.",
    readTank: "Leer el saldo de nuevo",
    unknownBalance: "saldo no informado",
    tankNow: (tank, balance) => (
      <>
        {tank} ahora: {balance}
      </>
    ),

    nothingToDispute: "Sin diferencia no hay nada que disputar. Resuelva la recolección.",
    noReason: "Elija el motivo de la diferencia.",
    stillDisputed: "En disputa, los litros aún pueden cambiar. Resuélvala cuando haya acuerdo.",
    noEffect:
      "Lo aceptado por la planta no cambia lo que salió del tanque ni registra ningún cobro.",
    howMany: "¿Cuántos litros aceptó la planta?",
    litres: "litros",
    why: "¿Por qué hubo diferencia?",
    resolve: "Resolver",
    dispute: "Dejar en disputa",
    saving: "Guardando…",
    again: "Intentar de nuevo",

    confirm: (litres) => `¿Resolver con ${litres} aceptados?`,
    left: (litres) => `Salieron ${litres} del tanque.`,
    same: "Sin diferencia.",
    final: "Una vez resuelta, la recolección ya no cambia.",
    resolveWith: (litres) => `Resolver con ${litres}`,
    resolving: "Resolviendo…",
    back: "Volver a los litros",

    changed: {
      VERSION_CONFLICT: [
        "Esta recolección ya cambió",
        "Otra persona u otra pestaña decidió antes. Su pedido no se guardó. Vuelva a leer antes de decidir.",
      ],
      KEY_CONFLICT: [
        "El primer envío ya había llegado",
        "Vuelva a leer la recolección para ver cómo quedó.",
      ],
      INVALID_STATE: [
        "El sistema no aceptó esta decisión",
        "Es posible que la recolección ya esté resuelta, o que los litros pasen de lo que salió del tanque. No se guardó nada. Vuelva a leer la recolección.",
      ],
      NOT_FOUND: [
        "Esta recolección ya no está disponible",
        "No se guardó nada. Vuelva a leer para ver qué cambió.",
      ],
    },
    reread: "Volver a leer la recolección",
    unsure: "Aún sin confirmación",
    denied: "Sin permiso",
    unsaved: "No se guardó nada",

    history: "Historial",
    readingHistory: "Buscando el historial…",
    noHistory: "No se pudo abrir el historial",

    finding: "Buscando la recolección…",
    held: "Mientras haya litros aceptados por la planta, esta salida de leche no se corrige, no se devuelve ni se vincula a otra. Lo aceptado está en la recolección.",
    noAnswer: "Falta ingresar lo que aceptó la planta.",
    unfound: "La recolección de esta salida de leche no apareció.",
    see: "Ver recolección",
  },
);

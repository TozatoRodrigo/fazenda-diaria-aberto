import type { ReactNode } from "react";
import type { Problem, Rule } from "./api.js";
import { texts } from "./language.js";
import type { Told } from "./trade.js";

export const words = texts(
  {
    noReason: "Escolha o motivo do encerramento.",
    title: "Encerrar o restante",
    ask: "Encerrar o que falta entregar?",
    frees: (left: ReactNode, delivered: string) => (
      <>
        Volta a ficar livre no lote: <strong>{left}</strong>. O que já foi entregue não muda:{" "}
        {delivered}.
      </>
    ),
    final: "Não dá para reabrir. Se o comprador voltar, é venda nova.",
    why: "Por que encerrar?",
    closing: "Encerrando…",
    again: "Tentar de novo",
    confirm: "Encerrar restante",
    keep: "Deixar em aberto",
    intro: "Se o comprador não vai levar o que falta, encerre e diga o motivo.",
    open: "Encerrar o que falta",
    changed: {
      VERSION_CONFLICT: [
        "Esta venda já mudou",
        "Outra pessoa ou outra aba mexeu antes. O encerramento não foi gravado. Releia antes de decidir.",
      ],
      KEY_CONFLICT: [
        "O primeiro envio já tinha chegado",
        "Releia a venda para ver como ela ficou.",
      ],
      INVALID_STATE: [
        "Não há mais o que encerrar",
        "O resto já foi entregue ou encerrado. Nada mudou agora. Releia a venda.",
      ],
      NOT_FOUND: [
        "Esta venda não está mais disponível",
        "Nada foi gravado. Releia para ver o que mudou.",
      ],
    } satisfies Partial<Record<Problem | Rule, Told>>,
    reread: "Reler a venda",
    unsure: "Ainda sem confirmação",
    forbidden: "Sem permissão",
    refused: "O restante não foi encerrado",
    mayNot: "Este acesso não pode encerrar vendas. Nada foi gravado.",
  },
  {
    noReason: "Choose the reason for closing out.",
    title: "Close out the rest",
    ask: "Close out what is left to deliver?",
    frees: (left, delivered) => (
      <>
        Available in the lot again: <strong>{left}</strong>. What was already delivered does not
        change: {delivered}.
      </>
    ),
    final: "It cannot be reopened. If the buyer comes back, it is a new sale.",
    why: "Why close it out?",
    closing: "Closing out…",
    again: "Try again",
    confirm: "Close out the rest",
    keep: "Leave it open",
    intro: "If the buyer will not take what is left, close it out and give the reason.",
    open: "Close out what is left",
    changed: {
      VERSION_CONFLICT: [
        "This sale has already changed",
        "Another person or another tab changed it first. The rest was not closed out. Reload before deciding.",
      ],
      KEY_CONFLICT: [
        "The first submission had already arrived",
        "Reload the sale to see how it looks now.",
      ],
      INVALID_STATE: [
        "There is nothing left to close out",
        "The rest was already delivered or closed out. Nothing changed now. Reload the sale.",
      ],
      NOT_FOUND: [
        "This sale is no longer available",
        "Nothing was saved. Reload to see what changed.",
      ],
    },
    reread: "Reload the sale",
    unsure: "Not confirmed yet",
    forbidden: "Not allowed",
    refused: "The rest was not closed out",
    mayNot: "This account is not allowed to close out sales. Nothing was saved.",
  },
  {
    noReason: "Elija el motivo del cierre.",
    title: "Cerrar el resto",
    ask: "¿Cerrar lo que falta entregar?",
    frees: (left, delivered) => (
      <>
        Vuelve a quedar libre en el lote: <strong>{left}</strong>. Lo que ya se entregó no cambia:{" "}
        {delivered}.
      </>
    ),
    final: "No se puede reabrir. Si el comprador vuelve, es una venta nueva.",
    why: "¿Por qué cerrar?",
    closing: "Cerrando…",
    again: "Intentar de nuevo",
    confirm: "Cerrar el resto",
    keep: "Dejar abierto",
    intro: "Si el comprador no va a llevar lo que falta, ciérrelo e indique el motivo.",
    open: "Cerrar lo que falta",
    changed: {
      VERSION_CONFLICT: [
        "Esta venta ya cambió",
        "Otra persona u otra pestaña la cambió antes. El cierre no se guardó. Vuelva a leer antes de decidir.",
      ],
      KEY_CONFLICT: [
        "El primer envío ya había llegado",
        "Vuelva a leer la venta para ver cómo quedó.",
      ],
      INVALID_STATE: [
        "Ya no hay nada que cerrar",
        "El resto ya se entregó o se cerró. Nada cambió ahora. Vuelva a leer la venta.",
      ],
      NOT_FOUND: [
        "Esta venta ya no está disponible",
        "No se guardó nada. Vuelva a leer para ver qué cambió.",
      ],
    },
    reread: "Volver a leer la venta",
    unsure: "Aún sin confirmación",
    forbidden: "Sin permiso",
    refused: "El resto no se cerró",
    mayNot: "Este acceso no tiene permiso para cerrar ventas. No se guardó nada.",
  },
);

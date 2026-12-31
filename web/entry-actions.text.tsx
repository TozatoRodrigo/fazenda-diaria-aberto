import type { Problem, Rule } from "./api.js";
import { texts } from "./language.js";
import type { OpenTask } from "./review-memory.js";
import type { Told } from "./trade.js";

export const words = texts(
  {
    old: "Falta só mostrar como o registro ficou.",
    reload: "Reler o registro",
    names: {
      approve: "Aprovar",
      return: "Devolver",
      correct: "Corrigir com motivo",
      duplicate: "Ligar ao original",
      resubmit: "Corrigir",
    } satisfies Record<OpenTask["task"], string>,
    approving: "Aprovando…",
    again: "Tentar de novo",
    /** O que foi gravado. `never` é o que o repetido não faz: “não soma no tanque”. */
    done: {
      approve: "Registro conferido",
      return: "Registro devolvido",
      correct: "Correção salva",
      duplicate: "Ligado ao original",
      resubmit: "Correção enviada",
    } satisfies Record<OpenTask["task"], string>,
    canCorrect: (alias: string) => `${alias} vê o motivo e pode corrigir.`,
    corrected: "O registro está conferido com o que você informou.",
    onlyOriginal: (never: string) => `Este registro ${never}. Só o original conta.`,
    resubmitted: "O registro aguarda uma nova conferência.",
    sameDelivery: "O registro foi ligado à entrega que já existia. O lote não baixou de novo.",
    checkDelivery: "Nada foi gravado. Confira a entrega antes de decidir.",
    toCorrect: "Devolvido para correção",
    decision: "Decisão",
    sentBack: "A gestão devolveu este registro.",
    /** Nada a decidir. `nothing` é o que não acontece até lá: “nada soma no tanque”. */
    settled: {
      reviewed: "A gestão conferiu este registro.",
      returned: (alias: string, nothing: string) =>
        `${alias} vê o motivo e pode corrigir. Até lá, ${nothing}.`,
      linked: (never: string) => `Este registro está ligado ao original e ${never}.`,
      duplicate: (never: string) =>
        `A gestão marcou este registro como repetido. Ele continua aqui, mas ${never}.`,
    },
    seeOriginal: "Ver registro original",
    see: "Ver registro",
    balance: {
      loadingAll: "Buscando o saldo dos lotes…",
      loading: (lot: string) => `Buscando o saldo do ${lot}…`,
      failed: (lots: string) => `Não foi possível ler o saldo de ${lots} agora.`,
      again: "Ler o saldo de novo",
      now: (lot: string, amount: string) => (
        <>
          <span className="literal" dir="auto" lang="">
            {lot}
          </span>{" "}
          agora: <strong>{amount}</strong>
        </>
      ),
      unknown: (lot: string) => (
        <>
          <span className="literal" dir="auto" lang="">
            {lot}
          </span>
          : saldo ainda não informado
        </>
      ),
      enter: "Informar saldo",
      enterFor: (lot: string) => `Informar saldo de ${lot}`,
      finding: "Buscando qual lote está sem saldo…",
      missingOne: "Falta o saldo de um dos lotes",
      whichFailed: "O registro continua como estava. Não foi possível ver agora qual deles é.",
    },
    rivals: {
      loading: "Buscando os registros deste dia…",
      failed: "Não foi possível abrir os registros deste dia.",
      again: "Buscar de novo",
      title: "Outros registros deste dia:",
    },
    /** Os dois nunca valem juntos, e o tipo não explica por quê. */
    neverBoth: [
      "Os dois registros não podem valer juntos",
      "Nada foi gravado. Corrija um dos dois com motivo, devolva ou ligue ao original.",
    ] satisfies Told,
    unsure: "Ainda sem confirmação",
    nothingSaved: "Nada foi gravado",
    refused: {
      VERSION_CONFLICT: [
        "Este registro já mudou",
        "Outra pessoa ou outra aba decidiu antes. O seu pedido não foi gravado. Releia antes de decidir.",
      ],
      KEY_CONFLICT: [
        "O primeiro envio já tinha chegado",
        "Releia o registro para ver como ele ficou.",
      ],
      INVALID_DESTINATION: [
        "Este destino não recebe este registro",
        "Nada foi gravado. Escolha outro em Corrigir com motivo ou devolva.",
      ],
      FUTURE_DAY: [
        "Este dia ainda não chegou na fazenda",
        "Nada foi gravado. Corrija o dia com motivo ou devolva.",
      ],
      FORBIDDEN: ["Sem permissão", "Este acesso não pode decidir este registro. Nada foi gravado."],
      NOT_FOUND: ["Este registro não está disponível", "Nada foi gravado. Volte e abra de novo."],
    } satisfies Partial<Record<Problem | Rule, Told>>,
    invalid: {
      title: "O sistema não aceitou esta decisão",
      duplicate:
        "Um dos dois registros pode ter mudado. Nada foi gravado. Releia e escolha de novo.",
      stock: (lot: string) =>
        `O registro ou o ${lot} pode ter mudado. Nada foi gravado. Releia e confira a quantidade.`,
      other: "O registro pode ter mudado. Nada foi gravado. Releia antes de decidir.",
    },
    incomplete: {
      title: (what: string) => `Falta ${what}`,
      record: "Falta completar o registro",
      balance: (lot: string) => `o saldo do ${lot}`,
      balances: "o saldo dos dois lotes",
      same: "O registro continua como estava.",
      complete: (alias: string) => `Corrija com motivo ou devolva para ${alias} completar.`,
      uncounted: (lots: string, both: boolean) =>
        `Sem a contagem de ${lots}, não dá para saber quanto há ${both ? "neles" : "nele"}.`,
    },
    beforeOpening: (lot: string): Told => [
      `O saldo do ${lot} já conta este registro`,
      "A contagem foi feita depois deste dia. Nada foi gravado. Devolva com o motivo ou corrija o dia.",
    ],
    belowZero: (lot: string): Told => [
      `O ${lot} ficaria com menos de zero`,
      "Nada foi gravado. Confira a quantidade e o saldo.",
    ],
  },
  {
    old: "What is left is to show how the record ended up.",
    reload: "Reload the record",
    names: {
      approve: "Approve",
      return: "Return",
      correct: "Correct with a reason",
      duplicate: "Link to the original",
      resubmit: "Correct",
    },
    approving: "Approving…",
    again: "Try again",
    done: {
      approve: "Record reviewed",
      return: "Record returned",
      correct: "Correction saved",
      duplicate: "Linked to the original",
      resubmit: "Correction sent",
    },
    canCorrect: (alias) => `${alias} sees the reason and can correct it.`,
    corrected: "The record is reviewed with what you entered.",
    onlyOriginal: (never) => `This record ${never}. Only the original counts.`,
    resubmitted: "The record is waiting for a new review.",
    sameDelivery:
      "The record was linked to the delivery that already existed. The lot was not reduced again.",
    checkDelivery: "Nothing was saved. Check the delivery before deciding.",
    toCorrect: "Returned for correction",
    decision: "Decision",
    sentBack: "Management returned this record.",
    settled: {
      reviewed: "Management reviewed this record.",
      returned: (alias, nothing) =>
        `${alias} sees the reason and can correct it. Until then, ${nothing}.`,
      linked: (never) => `This record is linked to the original and ${never}.`,
      duplicate: (never) =>
        `Management marked this record as a duplicate. It stays here, but ${never}.`,
    },
    seeOriginal: "See original record",
    see: "See record",
    balance: {
      loadingAll: "Loading the balance of the lots…",
      loading: (lot) => `Loading the balance of the ${lot}…`,
      failed: (lots) => `Could not read the balance of ${lots} right now.`,
      again: "Read the balance again",
      now: (lot, amount) => (
        <>
          <span className="literal" dir="auto" lang="">
            {lot}
          </span>{" "}
          now: <strong>{amount}</strong>
        </>
      ),
      unknown: (lot) => (
        <>
          <span className="literal" dir="auto" lang="">
            {lot}
          </span>
          : balance not entered yet
        </>
      ),
      enter: "Enter balance",
      enterFor: (lot) => `Enter balance for ${lot}`,
      finding: "Checking which lot has no balance…",
      missingOne: "The balance of one of the lots is missing",
      whichFailed: "The record stays as it was. Could not see right now which one it is.",
    },
    rivals: {
      loading: "Loading the records for this day…",
      failed: "Could not open the records for this day.",
      again: "Load again",
      title: "Other records for this day:",
    },
    neverBoth: [
      "The two records cannot both count",
      "Nothing was saved. Correct one of the two with a reason, return it or link it to the original.",
    ],
    unsure: "Not confirmed yet",
    nothingSaved: "Nothing was saved",
    refused: {
      VERSION_CONFLICT: [
        "This record has already changed",
        "Another person or another tab decided first. Your request was not saved. Reload before deciding.",
      ],
      KEY_CONFLICT: [
        "The first submission had already arrived",
        "Reload the record to see how it looks now.",
      ],
      INVALID_DESTINATION: [
        "This destination does not take this record",
        "Nothing was saved. Choose another one in Correct with a reason, or return it.",
      ],
      FUTURE_DAY: [
        "This day has not started yet at the farm",
        "Nothing was saved. Correct the date with a reason, or return it.",
      ],
      FORBIDDEN: [
        "Not allowed",
        "This account is not allowed to decide on this record. Nothing was saved.",
      ],
      NOT_FOUND: ["This record is not available", "Nothing was saved. Go back and open it again."],
    },
    invalid: {
      title: "The system did not accept this decision",
      duplicate:
        "One of the two records may have changed. Nothing was saved. Reload and choose again.",
      stock: (lot) =>
        `The record or the ${lot} may have changed. Nothing was saved. Reload and check the quantity.`,
      other: "The record may have changed. Nothing was saved. Reload before deciding.",
    },
    incomplete: {
      title: (what) => `Missing: ${what}`,
      record: "The record is not complete",
      balance: (lot) => `the balance of the ${lot}`,
      balances: "the balance of both lots",
      same: "The record stays as it was.",
      complete: (alias) => `Correct it with a reason, or return it for ${alias} to complete.`,
      uncounted: (lots, both) =>
        `Without a count of ${lots}, there is no way to know how much ${both ? "they have" : "it has"}.`,
    },
    beforeOpening: (lot) => [
      `The balance of the ${lot} already counts this record`,
      "The count was done after this day. Nothing was saved. Return it with the reason or correct the date.",
    ],
    belowZero: (lot) => [
      `The ${lot} would go below zero`,
      "Nothing was saved. Check the quantity and the balance.",
    ],
  },
  {
    old: "Solo falta mostrar cómo quedó el registro.",
    reload: "Volver a leer el registro",
    names: {
      approve: "Aprobar",
      return: "Devolver",
      correct: "Corregir con motivo",
      duplicate: "Vincular al original",
      resubmit: "Corregir",
    },
    approving: "Aprobando…",
    again: "Intentar de nuevo",
    done: {
      approve: "Registro revisado",
      return: "Registro devuelto",
      correct: "Corrección guardada",
      duplicate: "Vinculado al original",
      resubmit: "Corrección enviada",
    },
    canCorrect: (alias) => `${alias} ve el motivo y puede corregir.`,
    corrected: "El registro está revisado con lo que usted ingresó.",
    onlyOriginal: (never) => `Este registro ${never}. Solo cuenta el original.`,
    resubmitted: "El registro espera una nueva revisión.",
    sameDelivery:
      "El registro se vinculó a la entrega que ya existía. El lote no se descontó de nuevo.",
    checkDelivery: "No se guardó nada. Revise la entrega antes de decidir.",
    toCorrect: "Devuelto para corregir",
    decision: "Decisión",
    sentBack: "La administración devolvió este registro.",
    settled: {
      reviewed: "La administración revisó este registro.",
      returned: (alias, nothing) =>
        `${alias} ve el motivo y puede corregir. Hasta entonces, ${nothing}.`,
      linked: (never) => `Este registro está vinculado al original y ${never}.`,
      duplicate: (never) =>
        `La administración marcó este registro como repetido. Sigue aquí, pero ${never}.`,
    },
    seeOriginal: "Ver registro original",
    see: "Ver registro",
    balance: {
      loadingAll: "Buscando el saldo de los lotes…",
      loading: (lot) => `Buscando el saldo del ${lot}…`,
      failed: (lots) => `No se pudo leer el saldo de ${lots} ahora.`,
      again: "Leer el saldo de nuevo",
      now: (lot, amount) => (
        <>
          <span className="literal" dir="auto" lang="">
            {lot}
          </span>{" "}
          ahora: <strong>{amount}</strong>
        </>
      ),
      unknown: (lot) => (
        <>
          <span className="literal" dir="auto" lang="">
            {lot}
          </span>
          : saldo aún no ingresado
        </>
      ),
      enter: "Ingresar saldo",
      enterFor: (lot) => `Ingresar saldo de ${lot}`,
      finding: "Buscando qué lote está sin saldo…",
      missingOne: "Falta el saldo de uno de los lotes",
      whichFailed: "El registro sigue como estaba. No se pudo ver ahora cuál de ellos es.",
    },
    rivals: {
      loading: "Buscando los registros de este día…",
      failed: "No se pudieron abrir los registros de este día.",
      again: "Buscar de nuevo",
      title: "Otros registros de este día:",
    },
    neverBoth: [
      "Los dos registros no pueden contar juntos",
      "No se guardó nada. Corrija uno de los dos con motivo, devuélvalo o vincúlelo al original.",
    ],
    unsure: "Aún sin confirmación",
    nothingSaved: "No se guardó nada",
    refused: {
      VERSION_CONFLICT: [
        "Este registro ya cambió",
        "Otra persona u otra pestaña decidió antes. Su pedido no se guardó. Vuelva a leer antes de decidir.",
      ],
      KEY_CONFLICT: [
        "El primer envío ya había llegado",
        "Vuelva a leer el registro para ver cómo quedó.",
      ],
      INVALID_DESTINATION: [
        "Este destino no recibe este registro",
        "No se guardó nada. Elija otro en Corregir con motivo o devuélvalo.",
      ],
      FUTURE_DAY: [
        "Este día aún no llegó a la finca",
        "No se guardó nada. Corrija la fecha con motivo o devuélvalo.",
      ],
      FORBIDDEN: [
        "Sin permiso",
        "Este acceso no tiene permiso para decidir este registro. No se guardó nada.",
      ],
      NOT_FOUND: [
        "Este registro no está disponible",
        "No se guardó nada. Vuelva atrás y ábralo de nuevo.",
      ],
    },
    invalid: {
      title: "El sistema no aceptó esta decisión",
      duplicate:
        "Uno de los dos registros puede haber cambiado. No se guardó nada. Vuelva a leer y elija de nuevo.",
      stock: (lot) =>
        `El registro o el ${lot} puede haber cambiado. No se guardó nada. Vuelva a leer y revise la cantidad.`,
      other: "El registro puede haber cambiado. No se guardó nada. Vuelva a leer antes de decidir.",
    },
    incomplete: {
      title: (what) => `Falta ${what}`,
      record: "Falta completar el registro",
      balance: (lot) => `el saldo del ${lot}`,
      balances: "el saldo de los dos lotes",
      same: "El registro sigue como estaba.",
      complete: (alias) => `Corrija con motivo o devuélvalo para que ${alias} lo complete.`,
      uncounted: (lots, both) =>
        `Sin el conteo de ${lots}, no se puede saber cuánto hay en ${both ? "ellos" : "él"}.`,
    },
    beforeOpening: (lot) => [
      `El saldo del ${lot} ya cuenta este registro`,
      "El conteo se hizo después de este día. No se guardó nada. Devuélvalo con el motivo o corrija la fecha.",
    ],
    belowZero: (lot) => [
      `El ${lot} quedaría con menos de cero`,
      "No se guardó nada. Revise la cantidad y el saldo.",
    ],
  },
);

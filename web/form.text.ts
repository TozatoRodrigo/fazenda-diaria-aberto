import type { Problem, Rule } from "./api.js";
import { texts } from "./language.js";

type Reasons = Partial<Record<Problem | Rule, string>>;

export const words = texts(
  {
    leaving: "Saindo…",
    reasons: {
      INVALID_INPUT: "O sistema não aceitou estes dados. Confira os campos.",
      FORBIDDEN: "Este acesso não tem permissão para guardar isto.",
      NOT_FOUND: "Isto não está mais disponível. Volte e abra de novo.",
      KEY_CONFLICT: "O primeiro envio já tinha chegado. Confira na lista antes de enviar de novo.",
      VERSION_CONFLICT: "Alguém mudou isto depois que você abriu. Abra de novo e confira.",
      INCOMPATIBLE_UNIT: "A unidade não combina com este lote.",
      RATE_LIMITED: "Foram muitas tentativas. Espere um pouco e tente de novo.",
      UNAVAILABLE: "O sistema está fora do ar. Espere um pouco e tente de novo.",
      REFUSED: "O sistema não aceitou estes dados. Confira os campos.",
      FUTURE_DAY:
        "Um dos dias ainda não chegou na fazenda. Confira as datas e o relógio do aparelho.",
      NO_ANSWER:
        "O sistema não respondeu. O que você preencheu continua aqui. Tente de novo: nada será guardado duas vezes.",
    } satisfies Reasons,
    unexplained:
      "O sistema não aceitou estes dados. O que você preencheu continua aqui. Confira os campos.",
  },
  {
    leaving: "Signing out…",
    reasons: {
      INVALID_INPUT: "The system did not accept this information. Check the fields.",
      FORBIDDEN: "This account is not allowed to save this.",
      NOT_FOUND: "This is no longer available. Go back and open it again.",
      KEY_CONFLICT: "The first one had already arrived. Check the list before sending again.",
      VERSION_CONFLICT: "Someone changed this after you opened it. Open it again and check.",
      INCOMPATIBLE_UNIT: "The unit does not match this lot.",
      RATE_LIMITED: "Too many attempts. Wait a moment and try again.",
      UNAVAILABLE: "The system is down. Wait a moment and try again.",
      REFUSED: "The system did not accept this information. Check the fields.",
      FUTURE_DAY:
        "One of the days has not started yet at the farm. Check the dates and the device clock.",
      NO_ANSWER:
        "The system did not respond. What you filled in is still here. Try again: nothing will be saved twice.",
    },
    unexplained:
      "The system did not accept this information. What you filled in is still here. Check the fields.",
  },
  {
    leaving: "Saliendo…",
    reasons: {
      INVALID_INPUT: "El sistema no aceptó estos datos. Revise los campos.",
      FORBIDDEN: "Este acceso no tiene permiso para guardar esto.",
      NOT_FOUND: "Esto ya no está disponible. Vuelva y ábralo de nuevo.",
      KEY_CONFLICT: "El primer envío ya había llegado. Revise la lista antes de enviar de nuevo.",
      VERSION_CONFLICT: "Alguien cambió esto después de que usted lo abrió. Ábralo de nuevo.",
      INCOMPATIBLE_UNIT: "La unidad no corresponde a este lote.",
      RATE_LIMITED: "Fueron muchos intentos. Espere un poco e intente de nuevo.",
      UNAVAILABLE: "El sistema no está disponible. Espere un poco e intente de nuevo.",
      REFUSED: "El sistema no aceptó estos datos. Revise los campos.",
      FUTURE_DAY:
        "Uno de los días aún no llegó a la finca. Revise las fechas y el reloj del dispositivo.",
      NO_ANSWER:
        "El sistema no respondió. Lo que usted completó sigue aquí. Intente de nuevo: nada se guardará dos veces.",
    },
    unexplained:
      "El sistema no aceptó estos datos. Lo que usted completó sigue aquí. Revise los campos.",
  },
);

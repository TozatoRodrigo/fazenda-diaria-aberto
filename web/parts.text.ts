import type { Problem, Session } from "./api.js";
import { texts } from "./language.js";

export const words = texts(
  {
    roles: { field: "Equipe", manager: "Gestão" } satisfies Record<Session["role"], string>,
    otherTab: "(abre em outra aba)",
    explanations: {
      UNAVAILABLE: "O sistema está fora do ar. Espere um pouco e tente de novo.",
      FORBIDDEN: "Este acesso não tem permissão para ver estas informações.",
    } satisfies Partial<Record<Problem, string>>,
    noAnswer: "O sistema não respondeu. Confira a conexão e tente de novo.",
    denied: "Sem permissão",
    retry: "Tentar de novo",
  },
  {
    roles: { field: "Team", manager: "Management" },
    otherTab: "(opens in another tab)",
    explanations: {
      UNAVAILABLE: "The system is down. Wait a moment and try again.",
      FORBIDDEN: "This account is not allowed to see this information.",
    },
    noAnswer: "The system did not respond. Check the connection and try again.",
    denied: "Not allowed",
    retry: "Try again",
  },
  {
    roles: { field: "Equipo", manager: "Administración" },
    otherTab: "(se abre en otra pestaña)",
    explanations: {
      UNAVAILABLE: "El sistema no está disponible. Espere un poco e intente de nuevo.",
      FORBIDDEN: "Este acceso no tiene permiso para ver esta información.",
    },
    noAnswer: "El sistema no respondió. Revise la conexión e intente de nuevo.",
    denied: "Sin permiso",
    retry: "Intentar de nuevo",
  },
);

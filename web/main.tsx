import { createRoot } from "react-dom/client";
// O estilo comum vem primeiro. O de cada tela acrescenta.
import "./style.css";
import "./search.css";
import "./lots.css";
import "./weather.css";
import "./entries.css";
import "./review.css";
import "./quotes.css";
import "./collections.css";
import "./note.css";
import "./coffee.css";
import "./finance.css";
import "./moves.css";
import "./simulation.css";
import "./purchase.css";
import "./days.css";
import "./settlement.css";
import "./payment.css";
import "./simulation-cattle.css";
import "./sales.css";
import "./deliveries.css";
import "./today.css";
import { App } from "./app.js";
import { disk } from "./disk.js";
import { createDraft } from "./draft.js";
import { createForms, Forms } from "./forms.js";
import { createLanguage } from "./language-choice.js";
import { applyMotion } from "./motion.js";
import { createQueue } from "./queue.js";
import { createAccess } from "./session.js";
import { createWorkDrafts, pendingOf } from "./work-draft.js";

const root = document.getElementById("root");
if (!root) throw new Error("Falta a entrada da aplicação.");

applyMotion();
const speech = createLanguage(disk.vaults);
speech.start();
// A própria tela devolve a posição da lista. O navegador tentaria antes de haver o que rolar.
history.scrollRestoration = "manual";

const queue = createQueue();
const draft = createDraft(queue);
const works = createWorkDrafts(queue);
const forms = createForms();
// Quem entra depois de outra pessoa começa do início, sem os textos nem o endereço dela.
const access = createAccess(queue, speech, () => {
  draft.clear();
  works.clear();
  forms.clear();
  queue.forget();
  location.replace("#/");
});
// Fechar apagaria a única cópia do que falta salvar ou do que sumiu do aparelho.
addEventListener("beforeunload", (event) => {
  const unsaved =
    draft.read().text.trim() !== "" || pendingOf(works.read()) !== null || forms.pending() !== null;
  if (unsaved || queue.read().lost.length > 0) event.preventDefault();
});

createRoot(root).render(
  <Forms value={forms}>
    <App access={access} draft={draft} works={works} queue={queue} />
  </Forms>,
);

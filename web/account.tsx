import { useState } from "react";
import { type Unsaved, words } from "./account.text.js";
import { type Farm, type Problem, problemOf } from "./api.js";
import type { DraftControl } from "./draft.js";
import { usePendingForm } from "./forms.js";
import { LanguageChoice } from "./language-switch.js";
import { isStill, setStill } from "./motion.js";
import { Icon, roleName, Title, Waiting } from "./parts.js";
import { keepPlace } from "./place.js";
import type { Owner, QueueControl } from "./queue.js";
import { workPlace } from "./route.js";
import { sendable } from "./sendable.js";
import type { AccessControl } from "./session.js";
import { useStore } from "./store.js";
import { pendingOf, type WorkDrafts } from "./work-draft.js";
import { countKept } from "./work-summary.js";

const focus = (element: HTMLElement | null) => element?.focus();

type Stage = "open" | "confirming" | "leaving" | Problem;

export function Account({ owner, farm, access, draft, works, queue }: AccountProps) {
  const { person, role } = owner;
  const writing = useStore(draft).text.trim() !== "";
  const kept = useStore(queue);
  /** Texto que só existe nesta tela: o que falta salvar ou o que sumiu do aparelho. */
  const text = writing || kept.lost.length > 0;
  const work = pendingOf(useStore(works));
  const form = usePendingForm();
  const held = { text, work, form } satisfies Record<Unsaved, unknown>;
  const unsaved = (["text", "work", "form"] as const).filter((one) => held[one]);
  const late = sendable(kept);
  const notes = late.every(({ kind }) => kind === "note");
  const [still, keepStill] = useState(isStill);
  const [stage, setStage] = useState<Stage>("open");
  const failed = stage !== "open" && stage !== "confirming" && stage !== "leaving";

  async function leave() {
    if (stage === "leaving") return;
    if (!farm) {
      access.leaveHere();
      return;
    }
    setStage("leaving");
    try {
      await access.leave(farm);
      // A tela só continua aqui se alguém entrou por outra aba durante a espera.
      setStage("open");
    } catch (error) {
      setStage(problemOf(error));
    }
  }

  const t = words();
  return (
    <main ref={keepPlace} className="account content">
      <Title>{t.title}</Title>
      <p className="who">
        <span className="badge">
          <Icon name="person" />
        </span>
        <span>
          <strong>{person.alias}</strong>
          {roleName(role)}
        </span>
      </p>
      <LanguageChoice access={access} />
      <label className="check">
        <input
          type="checkbox"
          checked={still}
          onChange={({ target }) => {
            setStill(target.checked);
            keepStill(target.checked);
          }}
        />
        {t.still}
      </label>
      {farm && (kept.vault === "open" || kept.vault === "missing") && (
        <div className="actions">
          <button type="button" onClick={() => access.askPassword("phrase")}>
            <Icon name="lock" />
            {kept.vault === "open" ? t.changePhrase : t.createPhrase}
          </button>
        </div>
      )}
      {stage === "confirming" && unsaved.length > 0 && (
        <div className="notice wait">
          <span className="badge">
            <Icon name="write" />
          </span>
          <div role="alert">
            <p className="strong">{t.unsaved(unsaved)}</p>
            <p>{unsaved.length > 1 ? t.erased.many : t.erased.one}</p>
          </div>
        </div>
      )}
      {stage === "confirming" && late.length > 0 && (
        <div className="notice wait">
          <span className="badge">
            <Icon name="clock" />
          </span>
          <div role="alert">
            <p className="strong">{t.late(countKept(late))}</p>
            <p>
              {late.length === 1
                ? t.stays[notes ? "note" : "record"]
                : t.stays[notes ? "notes" : "records"]}
            </p>
          </div>
        </div>
      )}
      {failed && (
        <div className="notice wait">
          <span className="badge">
            <Icon name="offline" />
          </span>
          <div role="alert">
            <p className="strong">{t.failed}</p>
            <p>{t.failedHelp}</p>
          </div>
        </div>
      )}
      <div className="actions">
        {stage === "confirming" && writing && (
          <a className="button primary" href="#/anotar/livre" ref={focus}>
            {t.toText}
          </a>
        )}
        {stage === "confirming" && !writing && work && (
          <a className="button primary" href={workPlace[work]} ref={focus}>
            {t.toWork}
          </a>
        )}
        {stage === "confirming" && !writing && !work && form && (
          <a className="button primary" href={form} ref={focus}>
            {t.toForm}
          </a>
        )}
        {stage === "confirming" && !writing && !work && !form && (
          <a className="button primary" href="#/registros" ref={focus}>
            {t.toRecords}
          </a>
        )}
        <button
          type="button"
          aria-disabled={stage === "leaving"}
          onClick={() =>
            (unsaved.length > 0 || late.length > 0) && stage === "open"
              ? setStage("confirming")
              : leave()
          }
        >
          <Icon name="leave" />
          {stage === "leaving"
            ? t.leaving
            : failed
              ? t.retry
              : stage === "confirming" && unsaved[0]
                ? t.leaveAnd[unsaved[0]]
                : t.leave}
        </button>
        {failed && (
          <button type="button" onClick={access.leaveHere}>
            {t.closeHere}
          </button>
        )}
      </div>
      <Waiting>{stage === "leaving" && t.leaving}</Waiting>
    </main>
  );
}
type AccountProps = {
  owner: Owner;
  farm: Farm | null;
  access: AccessControl;
  draft: DraftControl;
  works: WorkDrafts;
  queue: QueueControl;
};

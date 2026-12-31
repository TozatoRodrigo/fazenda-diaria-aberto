import { type RefObject, useEffect, useRef } from "react";
import { words } from "./lot-more.text.js";
import type { PagesControl } from "./lots-api.js";
import { Failure } from "./parts.js";
import { useStore } from "./store.js";

type MoreProps<T extends { id: string }> = {
  control: PagesControl<T>;
  /** A lista na tela. Cada item tem um link ou aceita foco. */
  list: RefObject<HTMLElement | null>;
};

/** A parte seguinte de uma lista. A falha fica junto do botão, e o que já estava na tela continua. */
export function More<T extends { id: string }>({ control, list }: MoreProps<T>) {
  const pages = useStore(control);
  const button = useRef<HTMLButtonElement>(null);
  const seen = useRef(0);
  const count = pages.state === "ready" ? pages.items.length : 0;
  // O que chega toma o lugar do botão. O foco segue no primeiro item novo, se ainda estava ali.
  useEffect(() => {
    if (!seen.current || count <= seen.current) return;
    const item = list.current?.children[seen.current];
    seen.current = 0;
    const here = document.activeElement;
    if (here === button.current || here === document.body)
      (item?.querySelector("a") ?? (item as HTMLElement | undefined))?.focus();
  }, [count, list]);

  if (pages.state !== "ready") return null;
  const { next, busy, failed } = pages;
  const again = failed?.what === "more";
  const t = words();
  return (
    <>
      {again && <Failure title={t.failed} problem={failed.problem} />}
      {next && (
        <button
          type="button"
          ref={button}
          className="lot-more"
          aria-disabled={busy !== null}
          onClick={() => {
            seen.current = count;
            void control.loadMore();
          }}
        >
          {busy === "more" ? t.busy : again ? t.again : t.more}
        </button>
      )}
    </>
  );
}

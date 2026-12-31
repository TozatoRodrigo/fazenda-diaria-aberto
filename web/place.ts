/** `at` conta a distância do alto da coluna em alturas do próprio item, que crescem com a letra. */
type Place = { what: Element | Range; at: number };

/** Letra mais próxima de um ponto da tela. O Safari antigo só conhece a segunda forma. */
function letterAt(x: number, y: number) {
  const caret = document.caretPositionFromPoint?.(x, y);
  // Num campo preenchido, a conta é das letras digitadas. O trecho não aceita e daria erro.
  if (caret && !(caret.offsetNode instanceof Text)) return null;
  const range = caret ? new Range() : document.caretRangeFromPoint?.(x, y);
  if (caret) range?.setStart(caret.offsetNode, caret.offset);
  const text = range?.startContainer;
  // Vazio, um trecho no começo da linha pode contar como o fim da linha de cima.
  if (range && text instanceof Text && range.startOffset < text.length)
    range.setEnd(text, range.startOffset + 1);
  return range ?? null;
}

/**
 * Para usar em `ref`. Girar, redimensionar ou ampliar a letra muda a altura de tudo. O controle em
 * foco que estava à vista, ou o texto que estava no alto da coluna, volta para o mesmo lugar. O
 * controle que some em uma das larguras recebe o foco de volta.
 */
export const keepPlace = (column: HTMLElement | null) => (column ? watch(column) : undefined);

function watch(column: HTMLElement) {
  const root = document.documentElement;
  // O controle em foco e as letras do alto. Vale o primeiro que a largura nova mostra.
  let places: Place[] = [];
  // Controle em foco. O navegador tira o foco do que some, como “Filtros” com o tablet deitado.
  let held: HTMLElement | null = null;
  let shape = "";
  // Posição que esta função deixou. Até alguém rolar, vale o lugar já guardado.
  let own = -1;
  // Última posição vista. A página que encurta puxa a rolagem para trás sem ninguém rolar.
  let seen = 0;
  // Rolagem de quando o lugar foi guardado.
  let start = 0;
  // Tamanho da tela na última vez, para reconhecer o teclado.
  let size = { width: 0, height: 0 };

  /** Quem rola a coluna e a faixa em que ela aparece, sem o que as barras cobrem. */
  function view() {
    if (getComputedStyle(column).overflowY === "auto") {
      const { top, bottom } = column.getBoundingClientRect();
      return { scroller: column, top, bottom: Math.min(bottom, innerHeight) };
    }
    const bar = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
    const tabs = document.querySelector(".tabs")?.getBoundingClientRect().top || innerHeight;
    return { scroller: root, top: Math.max(bar, 0), bottom: Math.min(tabs, innerHeight) };
  }

  function remember() {
    const { scroller, top, bottom } = view();
    if (scroller.scrollTop === own) return;
    own = -1;
    seen = scroller.scrollTop;
    start = seen;
    places = [];
    const keep = (what: Place["what"], { top: y, height }: DOMRect) =>
      places.push({ what, at: (y - top) / height });
    const active = document.activeElement;
    if (column.contains(active) && active?.matches("a, button, input, select, summary, textarea")) {
      const box = active.getBoundingClientRect();
      if (box.bottom > top && box.top < bottom) keep(active, box);
    }
    if (!scroller.scrollTop) return;
    const { left, width } = column.getBoundingClientRect();
    // Na linha que começa por uma figura não há letra na ponta. Ela está no meio.
    const sides = new Set([left + 1, left + width / 2]);
    // Num vão, na borda de um botão ou num gráfico, vale a primeira letra que vier embaixo.
    for (let y = top + 1; y < bottom && sides.size; y += 8)
      for (const x of sides) {
        const letter = letterAt(x, y);
        const box = letter?.getBoundingClientRect();
        if (!letter || !box?.height || !column.contains(letter.startContainer)) continue;
        keep(letter, box);
        sides.delete(x);
      }
  }

  /** O texto que some na largura nova, como “Oferta C” na tabela larga, dá a vez a quem o contém. */
  function find({ what, at }: Place) {
    const box = what.getBoundingClientRect();
    if (box.height) return { box, at };
    const text = what instanceof Range ? what.startContainer : null;
    let holder = text instanceof Text ? text.parentElement : null;
    while (holder && holder !== column) {
      const box = holder.getBoundingClientRect();
      if (box.height) return { box, at: 0 };
      holder = holder.parentElement;
    }
    return null;
  }

  function restore() {
    // Com pouca altura, a barra de cima rola com a página, e enquanto ela aparece o texto fica logo
    // abaixo dela em qualquer rolagem. Partir da guardada devolve a mesma.
    if (places.some(find)) view().scroller.scrollTop = start;
    // A segunda vez acerta a diferença quando a barra sai da tela junto com a rolagem.
    for (let turn = 0; turn < 2; turn += 1) {
      const found = places.map(find).find(Boolean);
      if (!found) return;
      const { box, at } = found;
      const { scroller, top, bottom } = view();
      // Embaixo sobra lugar para o contorno do foco.
      const lowest = bottom - 8 - box.height;
      scroller.scrollTop += box.top - Math.min(top + at * box.height, lowest);
      own = scroller.scrollTop;
      seen = own;
    }
  }

  /**
   * Só a altura mudou. Com o teclado, basta que o campo em uso não fique embaixo dele. No giro em
   * duas etapas, a página pode caber inteira na do meio, sem nada para rolar: se ninguém rolou, o
   * lugar guardado vale para a etapa seguinte.
   */
  function holds() {
    if (places[0]?.what instanceof Element) return true;
    const { scrollTop, scrollHeight, clientHeight } = view().scroller;
    const pulled = scrollTop < seen && scrollTop + clientHeight >= scrollHeight - 1;
    return scrollTop === own || pulled;
  }

  function follow(event?: Event) {
    // Escondida pela leitura, a coluna guarda o lugar e o devolve quando reaparece.
    if (!column.getClientRects().length) {
      shape = "";
      return;
    }
    // Com pouca altura, a barra de cima deixa de ser fixa e o alto da coluna sobe.
    const bar = document.querySelector(".bar");
    const fixed = bar && getComputedStyle(bar).position;
    const now = `${root.clientWidth} ${getComputedStyle(root).fontSize} ${fixed}`;
    const changed = now !== shape;
    shape = now;
    // O teclado tira só altura, com um campo de texto em uso. Se o lugar guardado é outro, de antes
    // do giro, voltar a ele esconderia esse campo: o lugar espera a tela mudar de novo.
    const shorter = innerWidth === size.width && innerHeight < size.height;
    size = { width: innerWidth, height: innerHeight };
    const keyboard = shorter && document.activeElement?.matches("input, textarea");
    const waits = keyboard && !(places[0]?.what instanceof Element);
    if (waits) own = view().scroller.scrollTop;
    else if (changed || (event?.type === "resize" && holds())) restore();
    else remember();
    if (changed && document.activeElement === document.body && held?.getClientRects().length)
      held.focus({ preventScroll: true });
  }

  const sizes = new ResizeObserver(() => follow());
  const listening = new AbortController();
  const { signal } = listening;
  sizes.observe(column);
  addEventListener("resize", follow, { signal });
  addEventListener("scroll", follow, { signal, capture: true, passive: true });
  addEventListener(
    "focusin",
    ({ target }) => {
      held = target as HTMLElement;
    },
    { signal },
  );
  addEventListener(
    "focusout",
    () => {
      // Escondido, ele perdeu o foco sem ninguém pedir e o recebe de volta quando reaparecer.
      if (held?.getClientRects().length) held = null;
    },
    { signal },
  );
  column.addEventListener(
    "focusin",
    () => {
      own = -1;
      follow();
    },
    { signal },
  );
  return () => {
    sizes.disconnect();
    listening.abort();
  };
}

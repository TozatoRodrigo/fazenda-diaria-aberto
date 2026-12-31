// Preferência deste aparelho. Não identifica ninguém.
const name = "fazenda-diaria:sem-animacao";

export const isStill = () => localStorage.getItem(name) !== null;

export const applyMotion = () => document.documentElement.toggleAttribute("data-still", isStill());

export function setStill(still: boolean) {
  if (still) localStorage.setItem(name, "");
  else localStorage.removeItem(name);
  applyMotion();
}

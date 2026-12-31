// Identificadores dos dados inventados, compartilhados entre Vitest e Playwright.
export const id = (last: number) => `00000000-0000-4000-8000-${String(last).padStart(12, "0")}`;

const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" });

// Dia civil da fazenda no formato AAAA-MM-DD do contrato, com o ano sempre em 4 dígitos.
export function farmDay(date: Date) {
  return calendar.format(date).padStart(10, "0");
}

import { texts } from "./language.js";

export const words = texts(
  {
    day: (day: string, month: string) => `${day === "1" ? "1º" : day} de ${month}`,
    fullDay: (day: string, month: string, year: string) =>
      `${day === "1" ? "1º" : day} de ${month} de ${year}`,
    month: (month: string, year: string) => `${month} de ${year}`,
    /** Só o inglês usa a hora de 12 e diz a metade do dia. */
    hour: (hour: number, minute: string) => `${String(hour).padStart(2, "0")}h${minute}`,
    at: (hour: string) => `às ${hour}`,
    on: (day: string, hour: string) => `em ${day}, às ${hour}`,
  },
  {
    day: (day, month) => `${month} ${day}`,
    fullDay: (day, month, year) => `${month} ${day}, ${year}`,
    month: (month, year) => `${month} ${year}`,
    hour: (hour, minute) => `${hour % 12 || 12}:${minute}\u00a0${hour < 12 ? "AM" : "PM"}`,
    at: (hour) => `at ${hour}`,
    on: (day, hour) => `on ${day} at ${hour}`,
  },
  {
    day: (day, month) => `${day} de ${month}`,
    fullDay: (day, month, year) => `${day} de ${month} de ${year}`,
    month: (month, year) => `${month} de ${year}`,
    hour: (hour, minute) => `${String(hour).padStart(2, "0")}:${minute}`,
    at: (hour) => `a ${hour.startsWith("01:") ? "la" : "las"} ${hour}`,
    on: (day, hour) => `el ${day}, a ${hour.startsWith("01:") ? "la" : "las"} ${hour}`,
  },
);

import { basename, resolve } from "node:path";

const ports = new Map([
  ["app", 4100],
  ["backend", 4120],
  ["frontend", 4140],
  ["qa", 4160],
  ["si", 4180],
]);

type Mode = "local" | "test" | "e2e" | "demo";

/** O que o Tailscale publica e repassa para a escuta local. Vem só do ambiente, nunca de um pedido. */
function demoAddress(origin = "", portText = "") {
  const port = Number(portText);
  if (!/^42[01]\d$/.test(portText) || port > 4218) throw new Error("Par de portas inválido.");
  const url = URL.parse(origin);
  // Igual a `url.origin` só quando não há usuário, busca, caminho nem barra no fim.
  if (
    url?.origin !== origin ||
    url.protocol !== "https:" ||
    !url.hostname.endsWith(".ts.net") ||
    url.port !== portText
  ) {
    throw new Error("Endereço público da demonstração inválido.");
  }
  return { origin, port };
}

export function settings(mode: Mode, role = process.env.APP_ROLE ?? basename(process.cwd())) {
  const host = "127.0.0.1";
  let port: number;
  let origin: string;
  if (mode === "demo") {
    if (role !== "demo") throw new Error("Use cópia própria para demonstração.");
    ({ origin, port } = demoAddress(process.env.APP_DEMO_ORIGIN, process.env.APP_DEMO_PORT));
  } else {
    const base = ports.get(role);
    if (!base)
      throw new Error("Cópia desconhecida. Defina APP_ROLE como app, backend, frontend, qa ou si.");
    port = base + (mode === "e2e" ? 4 : mode === "test" ? 2 : 0);
    origin = `http://${host}:${port}`;
  }
  return {
    mode,
    host,
    port,
    origin,
    databasePort: port + 1,
    directory: resolve(".pg", mode),
  };
}

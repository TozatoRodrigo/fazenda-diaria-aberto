import { afterEach, expect, test, vi } from "vitest";
import { settings } from "./settings.js";

afterEach(() => vi.unstubAllEnvs());

test("as cinco cópias isolam aplicação e banco por finalidade, só em loopback", () => {
  const ports = new Set<number>();
  for (const [i, role] of ["app", "backend", "frontend", "qa", "si"].entries()) {
    const base = 4100 + 20 * i;
    for (const [offset, mode] of (["local", "test", "e2e"] as const).entries()) {
      const { host, port, databasePort, directory } = settings(mode, role);
      expect(host).toBe("127.0.0.1");
      expect(port).toBe(base + 2 * offset);
      expect(databasePort).toBe(port + 1);
      expect(directory.endsWith(`/.pg/${mode}`)).toBe(true);
      ports.add(port);
      ports.add(databasePort);
    }
  }
  expect(ports.size).toBe(30);
  expect(() => settings("local", "desconhecido")).toThrow();
  expect(() => settings("demo", "app")).toThrow();
});

const demoOrigin = "https://aparelho.rede-ficticia.ts.net:4210";

function demo(origin: string | undefined, port = "4210") {
  vi.stubEnv("APP_DEMO_ORIGIN", origin);
  vi.stubEnv("APP_DEMO_PORT", port);
  return settings("demo", "demo");
}

test("T1 • a demo escuta só em 127.0.0.1 e a escuta não é configurável", () => {
  vi.stubEnv("APP_DEMO_HOST", "0.0.0.0");
  expect(demo(demoOrigin)).toMatchObject({
    host: "127.0.0.1",
    port: 4210,
    databasePort: 4211,
    origin: demoOrigin,
  });
  // As variáveis da demo não mudam os outros modos.
  expect(settings("local", "app").origin).toBe("http://127.0.0.1:4100");
  expect(settings("test", "app").origin).toBe("http://127.0.0.1:4102");
});

test.each([
  ["ausente", undefined],
  ["vazia", ""],
  ["sem criptografia", "http://aparelho.rede-ficticia.ts.net:4210"],
  ["com usuário", "https://lia@aparelho.rede-ficticia.ts.net:4210"],
  ["com busca", `${demoOrigin}?a=1`],
  ["com caminho", `${demoOrigin}/entrar`],
  ["com barra no fim", `${demoOrigin}/`],
  ["sem porta", "https://aparelho.rede-ficticia.ts.net"],
  ["com a porta do banco", "https://aparelho.rede-ficticia.ts.net:4211"],
  ["com .ts.net no meio do nome", "https://aparelho.ts.net.exemplo.test:4210"],
  ["com nome que só termina parecido", "https://aparelho.falsots.net:4210"],
  ["com o endereço da escuta", "https://127.0.0.1:4210"],
])("T1 • origem pública %s impede a demo de iniciar", (_name, origin) => {
  expect(() => demo(origin)).toThrow("Endereço público");
});

test("T1 • a porta da demo fica na faixa reservada", () => {
  for (const port of ["", "4199", "4219", "4220", "4210.0"]) {
    expect(() => demo(`https://aparelho.rede-ficticia.ts.net:${port}`, port)).toThrow("portas");
  }
});

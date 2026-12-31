import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{api,web,infra}/**/*.test.{ts,tsx}"],
    fileParallelism: false,
    // Só o preparo: com a máquina cheia, abrir o banco passa de 20 segundos.
    hookTimeout: 60000,
    testTimeout: 20000,
  },
});

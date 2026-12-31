import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";

const here = import.meta.dirname;

/** Escreve `/worker.js` com a lista de arquivos desta versão. Mudou um arquivo, mudou a versão. */
const worker = (): Plugin => ({
  name: "worker",
  apply: "build",
  enforce: "post",
  generateBundle(_options, bundle) {
    const open = join(here, "public");
    const contents = new Map<string, string | Uint8Array>();
    for (const file of Object.values(bundle))
      contents.set(file.fileName, file.type === "chunk" ? file.code : file.source);
    for (const entry of readdirSync(open, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      contents.set(path.slice(open.length + 1), readFileSync(path));
    }
    const source = readFileSync(join(here, "worker.js"), "utf8");
    const digest = createHash("sha256").update(source);
    const names = [...contents.keys()].sort();
    for (const name of names) digest.update(name).update(contents.get(name) ?? "");
    const files = names.map((name) => (name === "index.html" ? "/" : `/${name}`));
    const version = digest.digest("hex").slice(0, 12);
    this.emitFile({
      type: "asset",
      fileName: "worker.js",
      source: `const version = ${JSON.stringify(version)};\nconst files = ${JSON.stringify(files)};\n${source}`,
    });
  },
});

export default defineConfig({ plugins: [worker()] });

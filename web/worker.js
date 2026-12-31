// Guarda a página e os arquivos públicos desta versão para abrir sem sinal. `version` e `files`
// entram na construção, em vite.config.ts. Nada de `/api` passa por aqui.
// Uma versão nova espera todas as abas fecharem, como é o padrão do navegador.
/* global version, files */
const kept = `aplicativo-${version}`;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(kept).then((cache) => cache.addAll(files)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(names.filter((name) => name !== kept).map((name) => caches.delete(name))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== self.location.origin || pathname.startsWith("/api"))
    return;
  if (files.includes(pathname))
    event.respondWith(caches.match(pathname).then((found) => found ?? fetch(request)));
  // Outro endereço é com o servidor. Sem rede, abre o aplicativo.
  else if (request.mode === "navigate")
    event.respondWith(fetch(request).catch(() => caches.match("/")));
});

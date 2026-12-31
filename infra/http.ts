import { randomUUID } from "node:crypto";
import { type ServerResponse, STATUS_CODES } from "node:http";
import type { Duplex } from "node:stream";
import Fastify, { type FastifyReply } from "fastify";
import type { components } from "../contrato/generated.js";

type ApiError = components["schemas"]["ApiError"];

const errors = new Map<number, ApiError["code"]>([
  [400, "INVALID_INPUT"],
  [401, "UNAUTHENTICATED"],
  [403, "FORBIDDEN"],
  [404, "NOT_FOUND"],
  [408, "INVALID_INPUT"],
  [412, "INVALID_INPUT"],
  [413, "PAYLOAD_TOO_LARGE"],
  [414, "INVALID_INPUT"],
  [415, "UNSUPPORTED_MEDIA_TYPE"],
  [416, "INVALID_INPUT"],
  [429, "RATE_LIMITED"],
  [431, "PAYLOAD_TOO_LARGE"],
  [503, "UNAVAILABLE"],
]);

const guard = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

const log = (requestId: string, status: number) =>
  console.info(JSON.stringify({ requestId, status }));

/** Estado e código de uma recusa. O que não estiver na tabela vira erro interno, sem detalhe. */
function refusal(error: unknown): { status: number; body: ApiError } {
  const status = error instanceof Error && "statusCode" in error ? error.statusCode : 500;
  const code = typeof status === "number" ? errors.get(status) : undefined;
  return code && typeof status === "number"
    ? { status, body: { code } }
    : { status: 500, body: { code: "INTERNAL_ERROR" } };
}

/** Recusa e fecha a conexão quando o Node não entrega uma resposta para usar. */
function refuseConnection(socket: Duplex, status: number) {
  // A resposta em curso, onde o próprio Node olha. Se ela já começou, ou se o pedido dela chegou
  // inteiro, a recusa cairia no meio ou no lugar da resposta de outro pedido. Então só fecha.
  const { _httpMessage: current } = socket as { _httpMessage?: ServerResponse | null };
  if (socket.writable && !current?.headersSent && !current?.req.complete) {
    const body = JSON.stringify({ code: errors.get(status) });
    const head = Object.entries({
      ...guard,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": body.length,
      Connection: "close",
    }).map(([name, value]) => `${name}: ${value}\r\n`);
    socket.write(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\n${head.join("")}\r\n${body}`);
  }
  socket.destroy();
  log(randomUUID(), status);
}

export function createServer(origin: string, requestTimeout = 30_000) {
  const app = Fastify({
    bodyLimit: 65536,
    // Um envio parado no meio do corpo não segura a conexão. No corpo, o Node aplica o maior dos
    // dois prazos, só confere a cada intervalo e para de conferir ao desligar. Por isso os prazos
    // são iguais e o fechamento corta o que restar.
    requestTimeout,
    http: {
      headersTimeout: requestTimeout,
      connectionsCheckingInterval: Math.ceil(requestTimeout / 6),
      // Sem Host, o Node responderia sozinho, fora do formato. A recusa fica com o gancho de entrada.
      requireHostHeader: false,
    },
    forceCloseConnections: true,
    requestIdHeader: false,
    // Endereço que o roteador não entende. Os ganchos não rodam aqui.
    frameworkErrors(error, request, reply) {
      const { status, body } = refusal(error);
      (reply as FastifyReply).headers(guard).code(status).send(body);
      log(request.id, status);
    },
    // Pedido que o Node não consegue ler. Aqui só existe a conexão.
    clientErrorHandler(error, socket) {
      if (error.code === "ECONNRESET" || !socket.writable) return void socket.destroy();
      const status =
        error.code === "ERR_HTTP_REQUEST_TIMEOUT"
          ? 408
          : error.code === "HPE_HEADER_OVERFLOW"
            ? 431
            : 400;
      refuseConnection(socket, status);
    },
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false, useDefaults: false } },
  });
  // Com um Expect que não conhece, o Node responderia 417 sozinho. A espera é ignorada.
  app.server.on("checkExpectation", (request, response) => app.routing(request, response));
  // CONNECT pede um túnel, que não existe aqui. Sem este ouvinte, o Node fecharia calado.
  app.server.on("connect", (_request, socket) => refuseConnection(socket, 400));
  app.removeContentTypeParser(["text/plain", "application/json"]);
  const json = app.getDefaultJsonParser("error", "error");
  app.addContentTypeParser<Buffer>(
    "application/json",
    { parseAs: "buffer" },
    (request, raw, done) => {
      let decoded: string;
      try {
        decoded = new TextDecoder("utf-8", { fatal: true }).decode(raw);
      } catch {
        return done(Object.assign(new Error("UTF-8 inválido"), { statusCode: 400 }));
      }
      return json(request, decoded, done);
    },
  );
  const { host, protocol } = new URL(origin);
  // Só a demo tem endereço https; local e testes ficam em http (settings.ts).
  const published = protocol === "https:";
  app.addHook("onRequest", async (request, reply) => {
    reply.headers(guard);
    // Sem conexão, a resposta está na fila atrás de outra. Navegador não faz isso, e o Node não avisa
    // a resposta em fila quando a conexão cai: o arquivo aberto para ela ficaria aberto para sempre.
    if (reply.raw.socket === null) {
      return reply.code(429).send({ code: "RATE_LIMITED" } satisfies ApiError);
    }
    if (request.headers.host === undefined) {
      return reply.code(400).send({ code: "INVALID_INPUT" } satisfies ApiError);
    }
    const source = request.headers.origin;
    if (
      request.headers.host !== host ||
      (source !== undefined && source !== origin) ||
      // Marca do Tailscale em pedido vindo da internet aberta. A demo é só da rede privada.
      (published && request.headers["tailscale-funnel-request"] !== undefined)
    ) {
      return reply.code(403).send({ code: "FORBIDDEN" } satisfies ApiError);
    }
  });
  app.addHook("onResponse", async (request, reply) => log(request.id, reply.statusCode));
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ code: "NOT_FOUND" } satisfies ApiError),
  );
  app.setErrorHandler((error, _request, reply) => {
    const { status, body } = refusal(error);
    return reply.code(status).send(body);
  });
  return app;
}

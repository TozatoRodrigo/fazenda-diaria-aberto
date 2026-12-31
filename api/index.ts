import cookie from "@fastify/cookie";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { components } from "../contrato/generated.js";
import { seedAccounts } from "./accounts.js";
import { registerCollections } from "./collections.js";
import { registerComparisons } from "./comparisons.js";
import { isUnavailable, transaction } from "./database.js";
import { registerDays } from "./days.js";
import { registerDeliveries } from "./deliveries.js";
import { registerEntries } from "./entries.js";
import { ApiError } from "./errors.js";
import { registerFinance } from "./finance.js";
import { type ForecastOptions, registerForecast } from "./forecast.js";
import { registerLots } from "./lots.js";
import { migrate } from "./migrations.js";
import { addNote, getNote, searchNotes } from "./notes.js";
import { registerPayments } from "./payments.js";
import { registerPurchases } from "./purchases.js";
import { registerQuotes } from "./quotes.js";
import { registerReviews } from "./reviews.js";
import { registerRevisions } from "./revisions.js";
import { registerSales } from "./sales.js";
import { openSigner } from "./secrets.js";
import {
  accessOf,
  authenticate,
  chooseLanguage,
  requireManager,
  signIn,
  signOut,
} from "./sessions.js";
import { registerSettlements } from "./settlements.js";
import { registerToday } from "./today.js";
import {
  accessBody,
  idempotencyKey,
  languageBody,
  noteBody,
  rejectInvalidText,
  searchBody,
} from "./validation.js";

type Schemas = components["schemas"];

type Config = { directory: string; forecast?: ForecastOptions };

export async function registerApi(app: FastifyInstance, pool: Pool, config: Config) {
  const sign = openSigner(config.directory);
  await transaction(pool, async (client) => {
    await migrate(client, "up");
    await seedAccounts(client, config.directory);
  });

  await app.register(
    async (api) => {
      await api.register(cookie);
      api.setErrorHandler((error, _request, reply) => {
        if (error instanceof ApiError) {
          return reply.code(error.statusCode).send({ code: error.code, ...error.details });
        }
        if (isUnavailable(error)) return reply.code(503).send({ code: "UNAVAILABLE" });
        throw error;
      });
      api.addHook("preHandler", async (request) => rejectInvalidText(request.body));

      api.post<{ Body: Schemas["Access"] }>(
        "/session",
        { schema: { body: accessBody } },
        (request, reply) => signIn(pool, sign, request, reply),
      );

      // Tudo aqui dentro exige sessão, conferida antes de ler o corpo do pedido.
      await api.register(async (closed) => {
        closed.decorateRequest("access", null);
        closed.addHook("onRequest", async (request) => {
          request.setDecorator("access", await authenticate(pool, sign, request));
        });

        closed.get("/session", async (request) => accessOf(request).session);
        registerEntries(closed, { pool, sign });
        closed.post("/session/logout", (request, reply) => signOut(pool, accessOf(request), reply));
        closed.post<{ Body: { language: Schemas["Language"] } }>(
          "/session/language",
          { schema: { body: languageBody } },
          (request) => chooseLanguage(pool, accessOf(request), request.body),
        );
        closed.post<{ Body: Schemas["NoteInput"] }>(
          "/notes",
          { schema: { body: noteBody } },
          async (request, reply) => {
            const key = idempotencyKey(request.headers["idempotency-key"]);
            const { created, receipt } = await addNote(
              pool,
              sign,
              accessOf(request),
              key,
              request.body,
            );
            return reply.code(created ? 201 : 200).send(receipt);
          },
        );
        closed.post<{ Body: Schemas["NoteSearch"] }>(
          "/notes/search",
          { schema: { body: searchBody } },
          (request) => searchNotes(pool, sign, accessOf(request), request.body),
        );
        closed.get<{ Params: { id: string } }>("/notes/:id", (request) =>
          getNote(pool, accessOf(request), request.params.id),
        );

        registerForecast(closed, pool, config.forecast);

        // Só a gestão, conferida antes de ler o corpo do pedido.
        await closed.register(async (managers) => {
          managers.addHook("onRequest", requireManager);
          registerReviews(closed, managers, { pool, sign });
          registerLots(closed, managers, { pool, sign });
          registerCollections(managers, { pool, sign });
          registerFinance(managers, { pool, sign });
          registerPayments(managers, { pool, sign });
          registerPurchases(managers, { pool, sign });
          registerDays(managers, { pool, sign });
          registerToday(managers, pool);
          registerQuotes(managers, { pool, sign });
          registerComparisons(managers, pool);
          registerSales(managers, { pool, sign });
          registerDeliveries(managers, { pool, sign });
          registerSettlements(managers, { pool, sign });
          registerRevisions(closed, managers, { pool, sign });
        });
      });
    },
    { prefix: "/api" },
  );
}

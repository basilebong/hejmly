import { dirname, resolve } from "node:path";
import {
  createExpensesAnnouncer,
  createExpensesService,
  createSettlementPurger,
} from "@hejmly/app-expenses/server";
import {
  createCleanupScheduler,
  createGroceryAnnouncer,
  createGroceryService,
} from "@hejmly/app-grocery/server";
import { createRecipeService } from "@hejmly/app-recipes/server";
import { createDueReminders, createTodoService } from "@hejmly/app-todo/server";
import {
  checkpointWal,
  createAssistantsService,
  createAuditRecorder,
  createAuth,
  createDb,
  createMembershipService,
  createPushService,
  fetchPushSender,
  parseAllowedEmails,
  pruneIdempotencyKeys,
} from "@hejmly/core/server";
import { parseRuntimeEnv } from "@hejmly/core/shared";
import { createApp } from "./composition.ts";

const env = parseRuntimeEnv(process.env);

const staticRoot = resolve(import.meta.dirname, "../../web/dist");

const mcpResource = `${env.BETTER_AUTH_URL}/mcp`;
const allowedHosts = [
  new URL(env.BETTER_AUTH_URL).host,
  `localhost:${env.PORT}`,
  `127.0.0.1:${env.PORT}`,
  ...(env.MCP_HOST === undefined ? [] : [env.MCP_HOST]),
];

const db = createDb({ path: env.DATABASE_PATH });
const allowedEmails = parseAllowedEmails(env.HEJMLY_ALLOWED_EMAILS);

const auth = createAuth({
  db,
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  google: { clientId: env.GOOGLE_ID, clientSecret: env.GOOGLE_SECRET },
  allowedEmails,
  useSecureCookies: process.env.NODE_ENV === "production",
  mcpResource,
});

const membership = createMembershipService({ auth, db, allowedEmails });
const revocation = await membership.revokeFormerMembers();
if (revocation.kind === "err") {
  console.error(`Hejmly server could not revoke former members: ${revocation.error.message}`);
  process.exit(1);
}
const { formerMembers } = revocation.value;
if (formerMembers.length > 0) {
  console.info(
    `Hejmly server: ${formerMembers.length} user(s) not on HEJMLY_ALLOWED_EMAILS; their sessions and assistant grants are revoked`,
  );
}

const groceryService = createGroceryService(db);
const recipeService = createRecipeService(db);
const todoService = createTodoService(db, { isMember: membership.allowsEmail });
const expensesService = createExpensesService(db, {
  isMember: membership.allowsEmail,
  currency: env.HEJMLY_CURRENCY,
  timeZone: env.HEJMLY_TIMEZONE,
});
const assistantsService = createAssistantsService(db);
const audit = createAuditRecorder(db);
const pushService = createPushService(db, {
  isMember: membership.allowsEmail,
  subject: env.BETTER_AUTH_URL,
  send: fetchPushSender(),
});
const jobsDataPath = resolve(dirname(env.DATABASE_PATH), "grocery-cleanup.db");
const cleanup = createCleanupScheduler({ service: groceryService, dataPath: jobsDataPath });
const announcer = createGroceryAnnouncer({
  service: groceryService,
  push: pushService,
  dataPath: jobsDataPath,
});
const dueReminders = createDueReminders({
  service: todoService,
  push: pushService,
  timeZone: env.HEJMLY_TIMEZONE,
  dataPath: jobsDataPath,
});
const expensesAnnouncer = createExpensesAnnouncer({
  service: expensesService,
  push: pushService,
  dataPath: jobsDataPath,
  timeZone: env.HEJMLY_TIMEZONE,
});
const settlementPurger = createSettlementPurger({
  service: expensesService,
  dataPath: jobsDataPath,
  pruneExpired: () => {
    pruneIdempotencyKeys(db, new Date());
  },
  checkpoint: () => (checkpointWal(db).busy ? { kind: "busy" } : { kind: "done" }),
});

const app = createApp({
  auth,
  membership,
  db,
  baseURL: env.BETTER_AUTH_URL,
  jwksOrigin: `http://localhost:${env.PORT}`,
  allowedHosts,
  staticRoot,
  audit,
  assistants: { service: assistantsService },
  expenses: { service: expensesService, announcer: expensesAnnouncer },
  grocery: { service: groceryService, cleanup, announcer },
  push: { service: pushService },
  recipes: { service: recipeService },
  todo: { service: todoService },
});

const server = Bun.serve({ port: env.PORT, fetch: app.fetch });

const GRACEFUL_STOP_MS = 2000;

// Open MCP SSE streams (GET /mcp) hold a graceful stop until Bun's idle timeout, past Docker's 10 s grace.
const stopServer = async (): Promise<void> => {
  const graceful = server.stop().then(() => true);
  const timedOut = new Promise<false>((resolve) => setTimeout(resolve, GRACEFUL_STOP_MS, false));
  if (!(await Promise.race([graceful, timedOut]))) await server.stop(true);
};

let shuttingDown = false;
const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
  if (shuttingDown) {
    console.warn(`Hejmly server received ${signal} again, exiting now`);
    process.exit(1);
  }
  shuttingDown = true;
  console.info(`Hejmly server received ${signal}, shutting down`);
  await stopServer();
  await settlementPurger.close();
  await expensesAnnouncer.close();
  await dueReminders.close();
  await announcer.close();
  await cleanup.close();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

console.info(`Hejmly server listening on http://localhost:${env.PORT}`);

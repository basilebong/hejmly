import type { ExpensesAnnouncer, ExpensesService } from "@hejmly/app-expenses/server";
import { createExpensesRoutes } from "@hejmly/app-expenses/server";
import type {
  CleanupScheduler,
  GroceryAnnouncer,
  GroceryService,
} from "@hejmly/app-grocery/server";
import { createGroceryRoutes } from "@hejmly/app-grocery/server";
import type { RecipeService } from "@hejmly/app-recipes/server";
import { createRecipeRoutes } from "@hejmly/app-recipes/server";
import type { TodoService } from "@hejmly/app-todo/server";
import { createTodoRoutes } from "@hejmly/app-todo/server";
import {
  type AssistantsService,
  type AuditRecorder,
  type Auth,
  createAssistantsRoutes,
  createIdempotency,
  createPushRoutes,
  createRequireSession,
  type Db,
  type MembershipService,
  type PushService,
} from "@hejmly/core/server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import { mountMcp } from "./mcp.ts";
import { mountStatic } from "./static.ts";

const isValidationError = (err: unknown): boolean =>
  err instanceof Error && err.name === "ValiError";

export type ComposeOptions = {
  auth: Auth;
  membership: MembershipService;
  db: Db;
  baseURL: string;
  jwksOrigin: string;
  allowedHosts: readonly string[];
  staticRoot: string;
  audit: AuditRecorder;
  assistants: {
    service: AssistantsService;
  };
  expenses: {
    service: ExpensesService;
    announcer: ExpensesAnnouncer;
  };
  grocery: {
    service: GroceryService;
    cleanup: CleanupScheduler;
    announcer: GroceryAnnouncer;
  };
  push: {
    service: PushService;
  };
  recipes: {
    service: RecipeService;
  };
  todo: {
    service: TodoService;
  };
};

export const createApp = ({
  auth,
  membership,
  db,
  baseURL,
  jwksOrigin,
  allowedHosts,
  staticRoot,
  audit,
  assistants,
  expenses,
  grocery,
  recipes,
  todo,
  push,
}: ComposeOptions) =>
  new Hono()
    .use("*", logger())
    .use("*", secureHeaders())
    .use("/api/*", cors({ origin: baseURL, credentials: true }))
    .get("/healthz", (c) => c.json({ ok: true }))
    .on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw))
    .route(
      "/",
      mountMcp({
        authHandler: (req) => auth.handler(req),
        membership,
        baseURL,
        jwksOrigin,
        allowedHosts,
        expenses: expenses.service,
        expensesAnnouncer: expenses.announcer,
        grocery: grocery.service,
        recipes: recipes.service,
        todo: todo.service,
        audit,
        cleanup: grocery.cleanup,
        announcer: grocery.announcer,
      }),
    )
    .use("/api/*", csrf({ origin: baseURL }))
    .use("/api/*", createRequireSession(auth, membership))
    .use("/api/*", createIdempotency(db))
    .get("/api/me", (c) => c.json({ user: c.get("user") }))
    .route("/api/me/assistants", createAssistantsRoutes({ service: assistants.service, audit }))
    .route("/api/push", createPushRoutes({ service: push.service }))
    .route("/api/grocery", createGroceryRoutes(grocery))
    .route("/api/recipes", createRecipeRoutes(recipes))
    .route("/api/todo", createTodoRoutes(todo))
    .route(
      "/api/expenses",
      createExpensesRoutes({ service: expenses.service, audit, announcer: expenses.announcer }),
    )
    .route("/", mountStatic(staticRoot))
    .onError((err, c) => {
      if (err instanceof HTTPException) return err.getResponse();
      if (isValidationError(err)) {
        return c.json({ kind: "invalid_input", message: "Invalid input" }, 400);
      }
      console.error("unhandled route error", err);
      return c.json({ kind: "internal_error" }, 500);
    });

export type AppType = ReturnType<typeof createApp>;

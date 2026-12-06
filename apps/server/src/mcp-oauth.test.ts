import { describe, expect, test } from "bun:test";
import { createExpensesService, type ExpensesAnnouncer } from "@hejmly/app-expenses/server";
import type { CleanupScheduler, GroceryAnnouncer } from "@hejmly/app-grocery/server";
import { createGroceryService } from "@hejmly/app-grocery/server";
import { createRecipeService } from "@hejmly/app-recipes/server";
import { createTodoService } from "@hejmly/app-todo/server";
import {
  type Auth,
  createAssistantsService,
  createAuditRecorder,
  createPushService,
  type Db,
  linkExistingClientsToResource,
  type MembershipService,
} from "@hejmly/core/server";
import { oauthClientResources } from "@hejmly/core/server/schema";
import { googleProvisioningSource, withTestAuth } from "@hejmly/core/server/test";
import { type AppType, createApp } from "./composition.ts";

const noopCleanup: CleanupScheduler = {
  schedule: async () => {},
  cancel: async () => {},
  close: async () => {},
};

const noopAnnouncer: GroceryAnnouncer = {
  async itemAdded() {},
  async close() {},
};

const noopExpensesAnnouncer: ExpensesAnnouncer = {
  async expensesAdded() {},
  async monthsSettled() {},
  async monthReopened() {},
  async close() {},
};

const pushFor = (db: Db) => ({
  service: createPushService(db, {
    isMember: () => true,
    subject: "https://hejmly.example",
    send: async () => ({ status: 201 }),
  }),
});

const b64url = (bytes: Uint8Array): string => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const pkce = async (): Promise<{ verifier: string; challenge: string }> => {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: b64url(new Uint8Array(digest)) };
};

const jwtClaims = (token: string): { sub: unknown; iss: unknown; aud: unknown } => {
  const part = token.split(".")[1] ?? "";
  const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const parsed: unknown = JSON.parse(atob(padded));
  if (parsed === null || typeof parsed !== "object") throw new Error("bad jwt payload");
  return {
    sub: "sub" in parsed ? parsed.sub : undefined,
    iss: "iss" in parsed ? parsed.iss : undefined,
    aud: "aud" in parsed ? parsed.aud : undefined,
  };
};

const dataPayload = (sseOrJson: string): unknown => {
  const line = sseOrJson.split("\n").find((l) => l.startsWith("data:"));
  return JSON.parse(line === undefined ? sseOrJson : line.slice("data:".length).trim());
};

const firstConsentId = (payload: unknown): string => {
  if (
    payload !== null &&
    typeof payload === "object" &&
    "assistants" in payload &&
    Array.isArray(payload.assistants)
  ) {
    const first: unknown = payload.assistants[0];
    if (
      first !== null &&
      typeof first === "object" &&
      "id" in first &&
      typeof first.id === "string"
    ) {
      return first.id;
    }
  }
  throw new Error("expected at least one connected assistant");
};

type McpHarness = {
  baseURL: string;
  cookie: string;
  userId: string;
  db: Db;
  signIn: (email: string) => Promise<string>;
  restart: (options: { allowedEmails: string }) => void;
};

const withMcpServer = async (
  run: (h: McpHarness) => Promise<void>,
  { allowedEmails = "basile@example.com" }: { allowedEmails?: string } = {},
): Promise<void> => {
  let app: AppType | undefined;
  const server = Bun.serve({
    port: 0,
    fetch: (req) => app?.fetch(req) ?? new Response("not ready", { status: 503 }),
  });
  const baseURL = `http://localhost:${server.port}`;
  try {
    await withTestAuth(
      { allowedEmails, baseURL },
      async ({ auth, membership, db, signSessionCookie, restart }) => {
        const compose = (current: { auth: Auth; membership: MembershipService }): AppType =>
          createApp({
            ...current,
            db,
            baseURL,
            jwksOrigin: baseURL,
            allowedHosts: [`localhost:${server.port}`],
            staticRoot: "/nonexistent/hejmly-web-dist",
            audit: createAuditRecorder(db),
            assistants: { service: createAssistantsService(db) },
            expenses: {
              service: createExpensesService(db, {
                isMember: current.membership.allowsEmail,
                currency: "CHF",
                timeZone: "Europe/Zurich",
              }),
              announcer: noopExpensesAnnouncer,
            },
            grocery: {
              service: createGroceryService(db),
              cleanup: noopCleanup,
              announcer: noopAnnouncer,
            },
            recipes: { service: createRecipeService(db) },
            todo: {
              service: createTodoService(db, { isMember: current.membership.allowsEmail }),
            },
            push: pushFor(db),
          });

        const adapter = await auth.$context;
        const signInUser = async (email: string): Promise<{ id: string; cookie: string }> => {
          const user = await adapter.internalAdapter.createUser(
            { name: email, email },
            googleProvisioningSource,
          );
          const session = await adapter.internalAdapter.createSession(user.id);
          return {
            id: user.id,
            cookie: `Hejmly.session_token=${await signSessionCookie(session.token)}`,
          };
        };
        const basile = await signInUser("basile@example.com");

        app = compose({ auth, membership });

        await run({
          baseURL,
          cookie: basile.cookie,
          userId: basile.id,
          db,
          signIn: async (email) => (await signInUser(email)).cookie,
          restart: (options) => {
            app = compose(restart(options));
          },
        });
      },
    );
  } finally {
    await server.stop(true);
  }
};

type OAuthGrant = { clientId: string; accessToken: string };

const registerNativeClient = async (baseURL: string): Promise<string> => {
  const register = await fetch(`${baseURL}/api/auth/oauth2/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Claude",
      redirect_uris: [`${baseURL}/oauth/callback`],
      // Better Auth 1.7 enforces OIDC DCR application_type rules: a "web" client
      // (the default) may only use https redirect URIs on non-loopback hosts.
      // This flow redirects to http://localhost, which is a native client.
      application_type: "native",
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope: "openid profile email",
    }),
  });
  // RFC 7591 §3.2.1: a successful Dynamic Client Registration returns 201 Created.
  if (register.status !== 201) throw new Error(`register failed: ${register.status}`);
  const clientId: unknown = (await register.json()).client_id;
  if (typeof clientId !== "string") throw new Error("missing client_id");
  return clientId;
};

const authorizeForMcp = async (
  baseURL: string,
  cookie: string,
  clientId: string,
): Promise<Response> => {
  const { challenge } = await pkce();
  return fetch(
    `${baseURL}/api/auth/oauth2/authorize?${new URLSearchParams({
      client_id: clientId,
      redirect_uri: `${baseURL}/oauth/callback`,
      response_type: "code",
      scope: "openid profile email",
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "xyz",
      resource: `${baseURL}/mcp`,
    })}`,
    { headers: { cookie }, redirect: "manual" },
  );
};

const runClaudeOAuthFlow = async (baseURL: string, cookie: string): Promise<OAuthGrant> => {
  const redirectUri = `${baseURL}/oauth/callback`;
  const resource = `${baseURL}/mcp`;

  const clientId = await registerNativeClient(baseURL);

  const { verifier, challenge } = await pkce();
  const authorize = await fetch(
    `${baseURL}/api/auth/oauth2/authorize?${new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid profile email",
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "xyz",
      resource,
    })}`,
    { headers: { cookie }, redirect: "manual" },
  );
  if (authorize.status !== 302) throw new Error(`authorize failed: ${authorize.status}`);
  const location = authorize.headers.get("location") ?? "";
  if (!location.includes("/consent")) throw new Error(`unexpected redirect: ${location}`);
  const oauthQuery = location.slice(location.indexOf("?") + 1);

  const consent = await fetch(`${baseURL}/api/auth/oauth2/consent`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie, origin: baseURL },
    body: JSON.stringify({ accept: true, oauth_query: oauthQuery }),
  });
  if (consent.status !== 200) throw new Error(`consent failed: ${consent.status}`);
  const code = new URL((await consent.json()).url).searchParams.get("code");
  if (code === null) throw new Error("missing authorization code");

  const token = await fetch(`${baseURL}/api/auth/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
      resource,
    }).toString(),
  });
  if (token.status !== 200) throw new Error(`token failed: ${token.status}`);
  const accessToken: unknown = (await token.json()).access_token;
  if (typeof accessToken !== "string") throw new Error("missing access_token");

  return { clientId, accessToken };
};

const callMcp = (baseURL: string, accessToken: string, body: unknown): Promise<Response> =>
  fetch(`${baseURL}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
  });

describe("MCP over OAuth (end-to-end)", () => {
  test("Claude-style DCR + PKCE + consent + token grants access to grocery tools", async () => {
    await withMcpServer(async ({ baseURL, cookie, userId, db }) => {
      const { accessToken } = await runClaudeOAuthFlow(baseURL, cookie);

      const claims = jwtClaims(accessToken);
      expect(claims.sub).toBe(userId);
      expect(claims.iss).toBe(`${baseURL}/api/auth`);
      expect(Array.isArray(claims.aud) ? claims.aud : []).toContain(`${baseURL}/mcp`);

      const unauthorized = await fetch(`${baseURL}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(unauthorized.status).toBe(401);

      const call = await callMcp(baseURL, accessToken, {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "grocery__add_item", arguments: { name: "Milk via Claude" } },
      });
      expect(call.status).toBe(200);
      const payload = dataPayload(await call.text());
      expect(JSON.stringify(payload)).toContain("Milk via Claude");

      const items = db.$client.query("SELECT name FROM grocery_items").all();
      expect(items).toEqual([{ name: "Milk via Claude" }]);
      const audit = db.$client.query("SELECT action, via FROM audit_log").all();
      expect(audit).toEqual([{ action: "grocery__add_item", via: "mcp" }]);
    });
  });

  test("the same token reaches the todo tools", async () => {
    await withMcpServer(async ({ baseURL, cookie, db }) => {
      const { accessToken } = await runClaudeOAuthFlow(baseURL, cookie);

      const call = await callMcp(baseURL, accessToken, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "todo__add_project", arguments: { name: "Garden via Claude" } },
      });
      expect(call.status).toBe(200);
      expect(JSON.stringify(dataPayload(await call.text()))).toContain("Garden via Claude");

      expect(db.$client.query("SELECT name FROM todo_projects").all()).toEqual([
        { name: "Garden via Claude" },
      ]);
      expect(db.$client.query("SELECT action, via FROM audit_log").all()).toEqual([
        { action: "todo__add_project", via: "mcp" },
      ]);
    });
  });

  test("the same token lists the expenses tools, without an import tool", async () => {
    await withMcpServer(async ({ baseURL, cookie }) => {
      const { accessToken } = await runClaudeOAuthFlow(baseURL, cookie);
      const list = await callMcp(baseURL, accessToken, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
      });
      expect(list.status).toBe(200);
      const payload = JSON.stringify(dataPayload(await list.text()));
      expect(payload).toContain("expenses__get_overview");
      expect(payload).toContain("expenses__set_my_salary");
      expect(payload).not.toContain("expenses__import");
    });
  });

  test("revoking an assistant removes the consent but the live JWT survives its TTL window", async () => {
    await withMcpServer(async ({ baseURL, cookie }) => {
      const { accessToken } = await runClaudeOAuthFlow(baseURL, cookie);

      const before = await callMcp(baseURL, accessToken, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
      });
      expect(before.status).toBe(200);

      const list = await fetch(`${baseURL}/api/me/assistants`, { headers: { cookie } });
      expect(list.status).toBe(200);
      const consentId = firstConsentId(await list.json());

      const revoke = await fetch(`${baseURL}/api/me/assistants/${consentId}/revoke`, {
        method: "POST",
        headers: { cookie, origin: baseURL },
      });
      expect(revoke.status).toBe(200);
      expect(await revoke.json()).toEqual({ id: consentId });

      const afterList = await fetch(`${baseURL}/api/me/assistants`, { headers: { cookie } });
      expect(await afterList.json()).toEqual({ assistants: [] });

      const afterRevoke = await callMcp(baseURL, accessToken, {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
      });
      expect(afterRevoke.status).toBe(200);
    });
  });
});

describe("MCP over OAuth (household membership)", () => {
  const listTools = { jsonrpc: "2.0", id: 1, method: "tools/list" };

  test("a live token is refused once its user leaves the allowlist; members keep access", async () => {
    await withMcpServer(
      async ({ baseURL, cookie, signIn, restart, db }) => {
        const member = await runClaudeOAuthFlow(baseURL, cookie);
        const former = await runClaudeOAuthFlow(baseURL, await signIn("former@example.com"));
        expect((await callMcp(baseURL, former.accessToken, listTools)).status).toBe(200);

        restart({ allowedEmails: "basile@example.com" });

        const refused = await callMcp(baseURL, former.accessToken, {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "grocery__add_item", arguments: { name: "Milk from a former member" } },
        });
        expect(refused.status).toBe(403);
        expect(await refused.json()).toEqual({ error: "forbidden" });
        expect(db.$client.query("SELECT COUNT(*) AS n FROM grocery_items").get()).toEqual({
          n: 0,
        });

        expect((await callMcp(baseURL, member.accessToken, listTools)).status).toBe(200);
      },
      { allowedEmails: "basile@example.com,former@example.com" },
    );
  });

  test("a membership lookup that fails refuses the call instead of letting it through", async () => {
    await withMcpServer(async ({ baseURL, cookie, db }) => {
      const { accessToken } = await runClaudeOAuthFlow(baseURL, cookie);
      db.$client.run("ALTER TABLE users RENAME TO users_unreachable");

      const res = await callMcp(baseURL, accessToken, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "grocery__add_item", arguments: { name: "Milk during an outage" } },
      });
      expect(res.status).toBe(500);
      expect(db.$client.query("SELECT COUNT(*) AS n FROM grocery_items").get()).toEqual({ n: 0 });
    });
  });
});

describe("MCP over OAuth (resource binding)", () => {
  test("a resource the server never registered is refused", async () => {
    await withMcpServer(async ({ baseURL, cookie }) => {
      const clientId = await registerNativeClient(baseURL);
      const { challenge } = await pkce();

      const authorize = await fetch(
        `${baseURL}/api/auth/oauth2/authorize?${new URLSearchParams({
          client_id: clientId,
          redirect_uri: `${baseURL}/oauth/callback`,
          response_type: "code",
          scope: "openid profile email",
          code_challenge: challenge,
          code_challenge_method: "S256",
          state: "xyz",
          resource: "https://evil.example.com/mcp",
        })}`,
        { headers: { cookie }, redirect: "manual" },
      );

      expect(authorize.status).toBe(302);
      const location = decodeURIComponent(authorize.headers.get("location") ?? "");
      expect(location).toContain("error=invalid_target");
      expect(location).not.toContain("/consent");
    });
  });

  // The 1.6 -> 1.7 upgrade leaves pre-existing clients with no row in
  // oauth_client_resources, which locks them out until the migration backfills one.
  test("a client with no resource link is refused, and the backfill restores it", async () => {
    await withMcpServer(async ({ baseURL, cookie, db }) => {
      const clientId = await registerNativeClient(baseURL);
      await db.delete(oauthClientResources);

      const refused = await authorizeForMcp(baseURL, cookie, clientId);
      expect(refused.status).toBe(302);
      expect(decodeURIComponent(refused.headers.get("location") ?? "")).toContain(
        "error=invalid_target",
      );

      const result = await linkExistingClientsToResource(db, `${baseURL}/mcp`);
      expect(result.clientsLinked).toBe(1);

      const restored = await authorizeForMcp(baseURL, cookie, clientId);
      expect(restored.status).toBe(302);
      expect(restored.headers.get("location") ?? "").toContain("/consent");
    });
  });
});

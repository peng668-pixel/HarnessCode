import { HARNESSCODE_BRAND } from "../shared/protocol";

import { repoRoot, WebAgentSession } from "./session";

const PORT = Number(Bun.env.HARNESSCODE_SERVER_PORT ?? 8787);

const server = Bun.serve<{ session: WebAgentSession }>({
  port: PORT,
  fetch(req, server) {
    const url = new URL(req.url);

    if (url.pathname === "/ws") {
      const session = new WebAgentSession(repoRoot);
      const upgraded = server.upgrade(req, { data: { session } });
      if (upgraded) return;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    if (url.pathname === "/api/health") {
      return json({ ok: true, brand: HARNESSCODE_BRAND, cwd: repoRoot });
    }

    return new Response("Harnesscode server is running. Connect to /ws.", {
      headers: corsHeaders(),
    });
  },
  websocket: {
    open(ws) {
      ws.data.session.attach(ws);
    },
    message(ws, message) {
      void ws.data.session.receive(typeof message === "string" ? message : Buffer.from(message));
    },
    close(ws) {
      ws.data.session.close();
    },
  },
});

console.info(`${HARNESSCODE_BRAND} server listening on http://localhost:${server.port}`);

function json(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...corsHeaders(),
    },
  });
}

function corsHeaders(): HeadersInit {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, OPTIONS",
  };
}

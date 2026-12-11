// Edge function "assistant": checks you are signed in, then forwards the chat to Claude.
// Your Anthropic key lives only here, as a secret. It never reaches the browser.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return json({ error: "Not signed in" }, 401);

  const allowed = Deno.env.get("ALLOWED_EMAIL");
  if (allowed && user.email?.toLowerCase() !== allowed.toLowerCase()) return json({ error: "Not allowed" }, 403);

  const raw = await req.text();
  if (raw.length > 400_000) return json({ error: "Request too large" }, 413);
  let body: any;
  try { body = JSON.parse(raw); } catch { return json({ error: "Bad JSON" }, 400); }
  if (typeof body.system !== "string" || !Array.isArray(body.messages)) return json({ error: "Bad request" }, 400);

  const payload: Record<string, unknown> = {
    model: Deno.env.get("MODEL") ?? "claude-sonnet-5-5",
    max_tokens: 1500,
    system: body.system,
    messages: body.messages,
  };
  if (Array.isArray(body.tools) && body.tools.length) payload.tools = body.tools.slice(0, 8);

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": Deno.env.get("ANTHROPIC_API_KEY") ?? "",
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return new Response(await r.text(), { status: r.status, headers: { ...cors, "content-type": "application/json" } });
});

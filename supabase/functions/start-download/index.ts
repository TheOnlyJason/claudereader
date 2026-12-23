// Called by the reader: queues a download and starts the GitHub job that performs it.
import { createClient } from "npm:@supabase/supabase-js@2";

const REPO = "TheOnlyJason/claudereader";
const BRANCH = "claude/serene-newton-bc2lx4";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: { user } } = await db.auth.getUser((req.headers.get("Authorization") ?? "").replace("Bearer ", ""));
  if (!user) return reply(401, { error: "Please sign in again." });

  const { url } = await req.json().catch(() => ({}));
  let link: URL;
  try { link = new URL(url); } catch { return reply(400, { error: "That isn’t a web link." }); }
  if (!["http:", "https:"].includes(link.protocol)) return reply(400, { error: "That isn’t a web link." });

  const key = Deno.env.get("GH_TOKEN");
  if (!key) return reply(500, { error: "Online downloads aren’t set up yet: the GH_TOKEN secret is missing in Supabase." });

  // Clear finished jobs and ones whose downloader died.
  await db.from("jobs").delete().eq("user_id", user.id).in("state", ["done", "none", "failed"]);
  await db.from("jobs").delete().eq("user_id", user.id).lt("updated_at", new Date(Date.now() - 15 * 60000).toISOString());

  const { data: novel } = await db.from("novels").select("got").eq("user_id", user.id).eq("source", url).limit(1).maybeSingle();
  const { data: job, error } = await db.from("jobs").insert({ user_id: user.id, url, have: novel?.got ?? [] }).select("id").single();
  if (error) return reply(error.code === "23505" ? 409 : 500, { error: error.code === "23505" ? "Another download is still running." : "Could not queue the download." });

  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/download.yml/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, Accept: "application/vnd.github+json", "User-Agent": "reader" },
    body: JSON.stringify({ ref: BRANCH }),
  });
  if (!r.ok) {
    await db.from("jobs").delete().eq("id", job.id);
    return reply(502, { error: `GitHub refused to start the download (${r.status}). The GH_TOKEN secret may have expired or lack Actions access.` });
  }
  return reply(200, { id: job.id });
});

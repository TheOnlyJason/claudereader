// Called by the GitHub job. GitHub signs a token saying which workflow is asking, and only
// this repository's download workflow is let in.
import { createClient } from "npm:@supabase/supabase-js@2";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5";

const REPO = "TheOnlyJason/claudereader";
const BRANCH = "claude/serene-newton-bc2lx4";
const ISSUER = "https://token.actions.githubusercontent.com";
const keys = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`));
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function trusted(req: Request) {
  try {
    const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const { payload: p } = await jwtVerify(token, keys, { issuer: ISSUER, audience: "reader" });
    return p.event_name === "workflow_dispatch" && String(p.workflow_ref).toLowerCase() ===
      `${REPO}/.github/workflows/download.yml@refs/heads/${BRANCH}`.toLowerCase();
  } catch { return false; }
}

Deno.serve(async (req) => {
  if (!await trusted(req)) return reply(401, { error: "not allowed" });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { action, id, fields } = await req.json();
  const now = new Date().toISOString();

  if (action === "claim") {
    const { data: next, error } = await db.from("jobs").select("id").eq("state", "queued").order("updated_at").limit(1).maybeSingle();
    if (error) return reply(500, { error: "database" });
    if (!next) return reply(200, { job: null });
    const { data: job } = await db.from("jobs").update({ state: "running", message: "Looking at the page…", updated_at: now })
      .eq("id", next.id).eq("state", "queued").select("id,url,have").maybeSingle();
    return reply(200, { job });
  }
  if (action === "update") {
    const change: Record<string, unknown> = { updated_at: now };
    for (const k of ["state", "message", "done", "total", "notes", "titles"]) if (fields?.[k] !== undefined) change[k] = fields[k];
    const { data, error } = await db.from("jobs").update(change).eq("id", id).eq("state", "running").select("id");
    if (error) return reply(500, { error: "database" });
    return reply(200, { active: data.length > 0 });   // false once the reader cancelled it
  }
  if (action === "upload") {
    const { data: job } = await db.from("jobs").select("user_id").eq("id", id).eq("state", "running").maybeSingle();
    if (!job) return reply(404, { error: "no such download" });
    const { data, error } = await db.storage.from("library").createSignedUploadUrl(`${job.user_id}/downloads/${id}.epub`, { upsert: true });
    if (error) return reply(500, { error: "storage" });
    return reply(200, { url: data.signedUrl });
  }
  return reply(400, { error: "unknown action" });
});

// Deletes one of the caller's own approved submissions: the R2 object first,
// then the row. Both steps need the service role, which is why this can't be a
// plain PostgREST delete from the gallery.
//
// Caller: the gallery at ultrakidle.online (gallery session, Supabase Discord
// provider). Ownership is matched on submitter_profiles.discord_user_id, never
// on auth.uid(), because the main app creates one auth user per Discord account
// through its own flow and the gallery creates another one.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import {
  S3Client,
  DeleteObjectCommand,
} from "https://esm.sh/@aws-sdk/client-s3@3.484.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
// Only used as the placeholder key for the caller-scoped client; the request's
// own JWT is what identifies the user there. Falls back to the service role on
// projects where SUPABASE_ANON_KEY is not set.
const CALLER_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? SERVICE_ROLE_KEY;

// Gallery images live in Cloudflare R2, key = image_submissions.storage_path.
const GALLERY_BUCKET = "level-images";
const DAILY_TIME_ZONE = "America/Managua";

// Discord accounts allowed to delete anyone's submission. Management escape
// hatch for the instance owner; the id is not a secret, it's just the account.
const ADMIN_DISCORD_IDS = new Set(["218938202386333697"]);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, x-client-info",
};

const r2Client = new S3Client({
  region: "auto",
  endpoint: `https://${Deno.env.get("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: Deno.env.get("R2_ACCESS_KEY_ID")!,
    secretAccessKey: Deno.env.get("R2_SECRET_ACCESS_KEY")!,
  },
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function discordIdOf(user: {
  app_metadata?: Record<string, unknown>;
  identities?: { provider: string; identity_data?: Record<string, unknown>; id?: string }[];
  email?: string;
}): string | null {
  const fromMetadata = user.app_metadata?.provider_id;
  if (typeof fromMetadata === "string" && fromMetadata) return fromMetadata;

  const identity = user.identities?.find((i) => i.provider === "discord");
  const fromIdentity = identity?.id ?? identity?.identity_data?.sub;
  if (typeof fromIdentity === "string" && fromIdentity) return fromIdentity;

  // Sessions created by the main app (<discord_id>@discord.internal).
  const match = /^(\d+)@discord\.internal$/.exec(user.email ?? "");
  return match ? match[1] : null;
}

function localDate(timeZone: string): string {
  // en-CA formats as YYYY-MM-DD, matching inferno_daily_sets.game_date.
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return json({ error: "Missing session" }, 401);
  }

  // Validates the JWT signature against the project; a forged token fails here.
  const callerClient = createClient(SUPABASE_URL, CALLER_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const {
    data: { user },
    error: userError,
  } = await callerClient.auth.getUser();

  if (userError || !user) {
    return json({ error: "Invalid session" }, 401);
  }

  const discordId = discordIdOf(user);
  if (!discordId) {
    return json({ error: "This account has no Discord identity." }, 403);
  }

  let submissionId: number;
  try {
    const body = await req.json();
    submissionId = Number(body?.submissionId);
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  if (!Number.isInteger(submissionId) || submissionId <= 0) {
    return json({ error: "submissionId is required" }, 400);
  }

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: profiles, error: profilesError } = await admin
    .from("submitter_profiles")
    .select("id")
    .eq("discord_user_id", discordId);

  if (profilesError) {
    return json({ error: "Could not resolve your submitter profile" }, 500);
  }

  const submitterIds = (profiles ?? []).map((p) => Number(p.id));
  const isAdmin = ADMIN_DISCORD_IDS.has(discordId);

  if (submitterIds.length === 0 && !isAdmin) {
    return json({ error: "No submissions are linked to this account." }, 403);
  }

  const { data: submission, error: submissionError } = await admin
    .from("image_submissions")
    .select("id, submitter_id, storage_path, status")
    .eq("id", submissionId)
    .maybeSingle();

  if (submissionError) {
    return json({ error: "Could not load the submission" }, 500);
  }

  // Same response for "does not exist" and "not yours" so ids can't be probed.
  if (!submission) {
    return json({ error: "Submission not found" }, 404);
  }

  const ownsSubmission = submitterIds.includes(Number(submission.submitter_id));
  if (!ownsSubmission && !isAdmin) {
    return json({ error: "Submission not found" }, 404);
  }

  if (!ownsSubmission) {
    console.log(
      `[delete-submission] admin ${discordId} deleting submission ${submissionId} owned by submitter ${submission.submitter_id}`
    );
  }

  if (submission.status !== "approved") {
    return json(
      { error: `Only approved submissions can be deleted (this one is ${submission.status}).` },
      409
    );
  }

  // Refuse while the image is part of the daily that is live right now: the
  // round is being played and its score history hangs off the set.
  const today = localDate(DAILY_TIME_ZONE);
  const { data: todaySet } = await admin
    .from("inferno_daily_sets")
    .select("id")
    .eq("game_date", today)
    .maybeSingle();

  if (todaySet) {
    const { data: inDaily } = await admin
      .from("inferno_daily_rounds")
      .select("id")
      .eq("set_id", todaySet.id)
      .eq("image_submission_id", submissionId)
      .maybeSingle();

    if (inDaily) {
      return json(
        {
          error:
            "This image is part of today's daily. You can delete it once the daily is over.",
        },
        409
      );
    }
  }

  // Object first: if this fails nothing is lost, and re-running the request is
  // still possible. The other order would leave a publicly reachable orphan.
  if (submission.storage_path) {
    try {
      await r2Client.send(
        new DeleteObjectCommand({
          Bucket: GALLERY_BUCKET,
          Key: submission.storage_path,
        })
      );
    } catch (error) {
      console.error("R2 delete failed", submission.storage_path, error);
      return json({ error: "Could not delete the image, please try again." }, 502);
    }
  }

  const { error: deleteError } = await admin
    .from("image_submissions")
    .delete()
    .eq("id", submissionId);

  if (deleteError) {
    console.error("Submission delete failed", submissionId, deleteError);
    return json({ error: "Could not delete the submission." }, 500);
  }

  return json({ ok: true });
});

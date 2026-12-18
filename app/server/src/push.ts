import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { supabaseAdmin } from "./supabase.js";

/** Browser-safe Firebase settings returned by /api/runtime-config. */
export function firebaseWebConfig() {
  const read = (name: string) => process.env[`FIREBASE_${name}`]?.trim() || process.env[`VITE_FIREBASE_${name}`]?.trim() || "";
  const config = {
    apiKey: read("API_KEY"),
    authDomain: read("AUTH_DOMAIN"),
    projectId: read("PROJECT_ID"),
    messagingSenderId: read("MESSAGING_SENDER_ID"),
    appId: read("APP_ID"),
    vapidKey: read("VAPID_KEY"),
  };
  return config.apiKey && config.projectId && config.messagingSenderId && config.appId && config.vapidKey ? config : null;
}

function loadServiceAccount(): Record<string, string> | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const json = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    return JSON.parse(json) as Record<string, string>;
  } catch {
    console.error("FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON or base64 JSON.");
    return null;
  }
}

let firebaseApp: App | null | undefined;
function getFirebaseApp(): App | null {
  if (firebaseApp !== undefined) return firebaseApp;
  const account = loadServiceAccount();
  if (!account) { firebaseApp = null; return null; }
  firebaseApp = getApps()[0] ?? initializeApp({ credential: cert(account as never) });
  return firebaseApp;
}

type NotificationRow = { id: string; user_id: string; kind: string; title: string; body: string; payload?: Record<string, unknown> | null };
const STALE_TOKEN_ERRORS = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);

async function sendPushForNotification(row: NotificationRow): Promise<void> {
  const app = getFirebaseApp();
  if (!app || !supabaseAdmin) return;
  const { data: tokens, error } = await supabaseAdmin.from("push_tokens").select("token").eq("user_id", row.user_id).limit(10);
  if (error || !tokens?.length) return;
  const invite = row.kind === "game_invite";
  const response = await getMessaging(app).sendEachForMulticast({
    tokens: tokens.map((item) => item.token),
    // Data-only message: the service worker decides whether to show it.
    data: {
      title: row.title,
      body: row.body,
      kind: row.kind,
      tag: `ceki-${row.kind}-${row.id}`,
      url: "/?open=notifications",
    },
    webpush: {
      // Invitations expire after five minutes, so do not deliver them later.
      headers: { TTL: invite ? "300" : "86400", Urgency: invite ? "high" : "normal" },
    },
  });
  const stale = response.responses
    .map((result, index) => (!result.success && STALE_TOKEN_ERRORS.has(result.error?.code ?? "") ? tokens[index]!.token : null))
    .filter((token): token is string => Boolean(token));
  if (stale.length) await supabaseAdmin.from("push_tokens").delete().in("token", stale);
}

/** Forward every new in-app notification to the player's devices through Firebase Cloud Messaging. */
export function startPushRelay(): void {
  if (!supabaseAdmin) return;
  if (!getFirebaseApp()) {
    console.log("Firebase push is off: set FIREBASE_SERVICE_ACCOUNT_JSON to enable it.");
    return;
  }
  supabaseAdmin.channel("ceki-push-relay")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "player_notifications" }, (change) => {
      void sendPushForNotification(change.new as NotificationRow).catch((error: unknown) => console.warn("Push send failed:", error));
    })
    .subscribe((status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") console.warn(`Push relay channel status: ${status}`);
    });
  console.log("Firebase push relay listening for new notifications.");
}

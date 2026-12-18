import { supabase } from "./supabase";
import { getBrowserValue, removeBrowserValue, setBrowserValue } from "./browserStorage";

const TOKEN_KEY = "ceki-push-token";
const ENABLED_KEY = "ceki-push-enabled";

function firebaseConfig() {
  const runtime = window.__CEKI_RUNTIME_CONFIG__?.firebase;
  if (runtime) return runtime;
  const env = import.meta.env;
  const config = {
    apiKey: env.VITE_FIREBASE_API_KEY as string | undefined,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
    projectId: env.VITE_FIREBASE_PROJECT_ID as string | undefined,
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
    appId: env.VITE_FIREBASE_APP_ID as string | undefined,
    vapidKey: env.VITE_FIREBASE_VAPID_KEY as string | undefined,
  };
  return config.apiKey && config.projectId && config.messagingSenderId && config.appId && config.vapidKey
    ? config as { apiKey: string; authDomain?: string; projectId: string; messagingSenderId: string; appId: string; vapidKey: string }
    : null;
}

export function pushConfigured() {
  return Boolean(firebaseConfig());
}

export function pushSupported() {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export function pushEnabledPreference() {
  return getBrowserValue(ENABLED_KEY) === "1";
}

async function serviceWorker(): Promise<ServiceWorkerRegistration> {
  const ready = navigator.serviceWorker.ready;
  const timeout = new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("Service worker belum aktif. Buka aplikasi lewat HTTPS (versi terpasang), lalu coba lagi.")), 6000));
  return Promise.race([ready, timeout]);
}

async function messagingInstance() {
  const config = firebaseConfig();
  if (!config) throw new Error("Notifikasi Firebase belum dikonfigurasi di server.");
  const [{ getApps, initializeApp }, messagingModule] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);
  if (!await messagingModule.isSupported()) throw new Error("Browser ini belum mendukung notifikasi push.");
  const { vapidKey, ...appConfig } = config;
  const app = getApps()[0] ?? initializeApp(appConfig);
  return { messaging: messagingModule.getMessaging(app), vapidKey, messagingModule };
}

async function registerToken(): Promise<string> {
  if (!supabase) throw new Error("Akun Ceki belum aktif.");
  const { messaging, vapidKey, messagingModule } = await messagingInstance();
  const token = await messagingModule.getToken(messaging, { vapidKey, serviceWorkerRegistration: await serviceWorker() });
  if (!token) throw new Error("Token notifikasi tidak didapat dari Firebase.");
  const { error } = await supabase.rpc("register_push_token", { p_token: token, p_user_agent: navigator.userAgent });
  if (error) throw new Error(error.message);
  setBrowserValue(TOKEN_KEY, token);
  return token;
}

/** Ask for permission (from a user tap) and register this device for push notifications. */
export async function enablePush(): Promise<{ ok: boolean; error?: string }> {
  if (!pushSupported()) return { ok: false, error: "Browser ini tidak mendukung notifikasi push. Di iPhone, pasang aplikasi ke Layar Utama dulu." };
  if (!pushConfigured()) return { ok: false, error: "Notifikasi Firebase belum dikonfigurasi di server." };
  try {
    const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    if (permission !== "granted") return { ok: false, error: "Izin notifikasi ditolak. Aktifkan lewat pengaturan situs di browser." };
    await registerToken();
    setBrowserValue(ENABLED_KEY, "1");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Notifikasi gagal diaktifkan." };
  }
}

export async function disablePush(): Promise<void> {
  const token = getBrowserValue(TOKEN_KEY);
  removeBrowserValue(ENABLED_KEY);
  removeBrowserValue(TOKEN_KEY);
  if (token && supabase) await supabase.rpc("unregister_push_token", { p_token: token });
  try {
    const { messaging, messagingModule } = await messagingInstance();
    await messagingModule.deleteToken(messaging);
  } catch { /* The token is already removed from our database. */ }
}

/** Refresh this device's token after sign-in when the player already allowed notifications. */
export async function syncPushToken(): Promise<void> {
  if (!pushSupported() || !pushConfigured() || !pushEnabledPreference() || Notification.permission !== "granted") return;
  try { await registerToken(); } catch { /* Keep the app usable; the settings screen shows errors. */ }
}

/** Messages relayed by the service worker while the app is open. */
export function onServiceWorkerMessage(handler: (message: { type: string; data?: Record<string, string>; url?: string }) => void) {
  if (!("serviceWorker" in navigator)) return () => undefined;
  const listener = (event: MessageEvent) => {
    if (event.data && typeof event.data.type === "string") handler(event.data);
  };
  navigator.serviceWorker.addEventListener("message", listener);
  return () => navigator.serviceWorker.removeEventListener("message", listener);
}

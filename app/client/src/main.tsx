import React from "react";
import ReactDOM from "react-dom/client";
import "./styles.css";
import "./redesign.css";

async function bootstrap() {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch("/api/runtime-config", { cache: "no-store", signal: controller.signal });
    if (response.ok) window.__CEKI_RUNTIME_CONFIG__ = await response.json();
  } catch {
    // The app can still open offline and use any build-time Supabase settings.
  } finally {
    window.clearTimeout(timeout);
  }

  const [{ default: App }, { PwaUpdatePrompt }] = await Promise.all([
    import("./App"),
    import("./components/PwaUpdatePrompt"),
  ]);
  const Admin = React.lazy(() => import("./Admin"));
  const admin = /^\/admin\/?$/.test(location.pathname);
  if (admin) {
    document.title = "Admin · Ceki Bali";
    document.querySelector('meta[name="robots"]')?.setAttribute("content", "noindex");
  }

  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <>
        {admin ? <React.Suspense fallback="Memuat…"><Admin /></React.Suspense> : <App />}
        <PwaUpdatePrompt />
      </>
    </React.StrictMode>
  );
}

void bootstrap();

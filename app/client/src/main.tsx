import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { PwaUpdatePrompt } from "./components/PwaUpdatePrompt";
const Admin = React.lazy(() => import("./Admin"));
const admin = /^\/admin\/?$/.test(location.pathname);
if (admin) {
  document.title = "Admin · Ceki Bali";
  document.querySelector('meta[name="robots"]')?.setAttribute("content", "noindex");
}
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <>
      {admin ? <React.Suspense fallback="Memuat…"><Admin /></React.Suspense> : <App />}
      <PwaUpdatePrompt />
    </>
  </React.StrictMode>
);

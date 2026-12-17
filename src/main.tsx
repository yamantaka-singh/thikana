import { registerSW } from "virtual:pwa-register";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@/App";
import { startAnalytics } from "@/analytics";
import "@/index.css";
import { captureInstallPrompt } from "@/lib/installPrompt";

// Before anything else: Chromium may offer to install before the invite has loaded.
captureInstallPrompt();

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing from index.html");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

registerSW({
  immediate: true,
  // Installed PWAs stay in memory for days: ask for a newer worker each time the app comes
  // back to the front, not only on a cold start. The new worker skips waiting and takes over.
  onRegisteredSW(_url, registration) {
    if (!registration) return;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      // Offline the check fails by design; the cached worker keeps serving.
      registration.update().catch(() => undefined);
    });
  },
});
startAnalytics();

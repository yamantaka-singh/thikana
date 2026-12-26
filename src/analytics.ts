// Cloudflare Web Analytics: cookie-free, no personal data. Loaded only when the
// public build-time token VITE_CF_BEACON_TOKEN is set (it ships to the browser, so it is no secret); otherwise a no-op.
// Snippet shape: https://developers.cloudflare.com/web-analytics/get-started/

const BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";
/** Cloudflare site tokens are 32 lowercase hex characters; anything else is ignored. */
const TOKEN = /^[a-f0-9]{32}$/;

export function startAnalytics(token: unknown = import.meta.env.VITE_CF_BEACON_TOKEN): void {
  if (typeof token !== "string" || !TOKEN.test(token)) return;

  const inject = () => {
    const script = document.createElement("script");
    script.defer = true;
    script.src = BEACON_SRC;
    // `spa: true` reports History API route changes as page views.
    script.dataset.cfBeacon = JSON.stringify({ token, spa: true });
    document.head.appendChild(script);
  };

  // After `load`, so the beacon never competes with the app shell or the block file.
  if (document.readyState === "complete") inject();
  else window.addEventListener("load", inject, { once: true });
}

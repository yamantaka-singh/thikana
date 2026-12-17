import type { BeforeInstallPromptEvent } from "./install";

// In the entry chunk on purpose, and kept this small: Chromium fires `beforeinstallprompt`
// once, often before the lazy install invite has loaded, so src/main.tsx starts listening at
// once and the invite (src/components/InstallInvite.tsx) reads the stored event later.

let captured: BeforeInstallPromptEvent | null = null;

/** The browser's install prompt, kept since startup; null when there is none (yet). */
export const capturedInstallPrompt = (): BeforeInstallPromptEvent | null => captured;

/**
 * Stores Chromium's install prompt instead of letting it show its own mini-infobar, and
 * forgets it once the app is installed. Call once, at startup.
 */
export function captureInstallPrompt(target: EventTarget = window): void {
  target.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    captured = event as BeforeInstallPromptEvent;
  });
  target.addEventListener("appinstalled", () => {
    captured = null;
  });
}

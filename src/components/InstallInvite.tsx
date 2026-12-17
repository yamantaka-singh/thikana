import { Share } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  type BeforeInstallPromptEvent,
  dismissInstall,
  inviteKind,
  isInstallDismissed,
  isIosSafari,
  isStandalone,
} from "@/lib/install";
import { capturedInstallPrompt } from "@/lib/installPrompt";

/** Where focus goes when the focused invite disappears: BlockScreen's heading (App.tsx). */
const RETURN_FOCUS_ID = "block-heading";

/**
 * One quiet card under the freshness footer that invites the student to install Thikana:
 * an Install button where the browser handed over its prompt (Chromium, Android), the Share
 * steps on iOS Safari, nothing elsewhere. `inviteKind` decides; Not now (or answering the
 * browser's prompt) ends it for good. Lives in its own chunk, loaded by InstallSlot after
 * the page has loaded. It never takes focus when it appears and has no live region, so a
 * screen reader meets it in reading order instead of being interrupted.
 */
export function InstallInvite() {
  const titleId = useId();
  const card = useRef<HTMLElement>(null);
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(capturedInstallPrompt);
  const [ended, setEnded] = useState(isInstallDismissed);

  useEffect(() => {
    // src/main.tsx's listener has already stopped the browser's own infobar.
    const onPrompt = (event: Event) => setPrompt(event as BeforeInstallPromptEvent);
    const onInstalled = () => setEnded(true);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const kind = inviteKind({
    standalone: isStandalone(window),
    dismissed: ended,
    hasPrompt: prompt !== null,
    iosSafari: isIosSafari(window.navigator),
  });
  if (kind === null) return null;

  const end = () => {
    const hadFocus = card.current?.contains(document.activeElement) ?? false;
    dismissInstall();
    setEnded(true);
    // The focused button is about to vanish: land on the screen heading, not on <body>.
    if (hadFocus) document.getElementById(RETURN_FOCUS_ID)?.focus({ preventScroll: true });
  };

  const install = async () => {
    try {
      await prompt?.prompt();
      await prompt?.userChoice;
    } catch {
      // A used or stale prompt cannot open again: end the invite all the same.
    }
    end();
  };

  return (
    <section
      ref={card}
      aria-labelledby={titleId}
      className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5 motion-safe:animate-invite-in"
    >
      <div className="flex items-center gap-4">
        {/* The home-screen icon itself, so the student sees what they would get. */}
        <img
          src="/pwa-64x64.png"
          alt=""
          width={40}
          height={40}
          decoding="async"
          className="size-10 shrink-0 rounded-lg border border-border"
        />
        <div className="flex min-w-0 flex-col">
          <h3 id={titleId} className="font-serif text-display-sm">
            Install Thikana
          </h3>
          <p className="text-muted-foreground text-sm">Opens like an app, works offline.</p>
        </div>
      </div>
      {kind === "ios" && (
        <p className="text-pretty text-sm">
          Tap <span className="font-medium">Share</span>
          <Share aria-hidden="true" className="mx-1 inline size-4 align-[-3px] text-primary" />,
          then <span className="font-medium">Add to Home Screen</span>.
        </p>
      )}
      <div className="flex gap-2">
        {kind === "prompt" && <Button onClick={() => void install()}>Install</Button>}
        <Button
          variant="ghost"
          size="sm"
          onClick={end}
          className="text-muted-foreground hover:text-foreground"
        >
          Not now
        </Button>
      </div>
    </section>
  );
}

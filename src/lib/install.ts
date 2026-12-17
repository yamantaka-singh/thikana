// When to invite a student to install Thikana, decided in one place (`inviteKind`).
// The invite itself is src/components/InstallInvite.tsx, loaded lazily; it mounts only on
// the block screen, so a student sees it only once they have opened a block.

/** The one localStorage key: "1" once the student said Not now (or answered the prompt). */
export const INSTALL_DISMISSED_KEY = "thikana:install-dismissed";
const DISMISSED = "1";

/** Chromium's install prompt event; not in TypeScript's DOM types. */
export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export type InstallEnv = {
  /** Already running as the installed app. */
  standalone: boolean;
  /** The student said Not now before, or already answered the browser's prompt. */
  dismissed: boolean;
  /** The browser handed over its install prompt (Chromium, Android). */
  hasPrompt: boolean;
  /** iOS or iPadOS Safari: installable only through Share, then Add to Home Screen. */
  iosSafari: boolean;
};

/** "prompt": an Install button. "ios": the Share steps. null: show nothing. */
export type InviteKind = "prompt" | "ios" | null;

export function inviteKind(env: InstallEnv): InviteKind {
  if (env.standalone || env.dismissed) return null;
  if (env.hasPrompt) return "prompt";
  return env.iosSafari ? "ios" : null;
}

type NavigatorLike = Pick<Navigator, "userAgent" | "maxTouchPoints">;

/** Browsers on iOS that are not Safari; they name themselves in the user agent. */
const OTHER_IOS_BROWSER = /CriOS|FxiOS|EdgiOS|OPiOS|GSA\//;

/**
 * Safari on an iPhone, iPod or iPad. iPadOS asks for desktop sites, so its user agent says
 * "Macintosh"; only a touch screen tells it from a Mac. In-app web views (Instagram and
 * the like) carry no "Safari/" token and cannot add to the home screen, so they are out.
 */
export function isIosSafari({ userAgent, maxTouchPoints }: NavigatorLike): boolean {
  const ios = /iPhone|iPad|iPod/.test(userAgent);
  const ipadOs = /Macintosh/.test(userAgent) && maxTouchPoints > 1;
  return (ios || ipadOs) && /Safari\//.test(userAgent) && !OTHER_IOS_BROWSER.test(userAgent);
}

/** Running as the installed app: standalone display mode, or iOS's own flag. */
export function isStandalone(win: Window): boolean {
  const displayMode =
    typeof win.matchMedia === "function" && win.matchMedia("(display-mode: standalone)").matches;
  return displayMode || (win.navigator as { standalone?: boolean }).standalone === true;
}

// localStorage can throw (blocked storage, private modes): the choice is then not remembered.
export function isInstallDismissed(): boolean {
  try {
    return window.localStorage.getItem(INSTALL_DISMISSED_KEY) === DISMISSED;
  } catch {
    return false;
  }
}

export function dismissInstall(): void {
  try {
    window.localStorage.setItem(INSTALL_DISMISSED_KEY, DISMISSED);
  } catch {
    // Storage unavailable: the invite hides for now and may return next visit.
  }
}

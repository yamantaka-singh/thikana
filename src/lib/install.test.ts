// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  dismissInstall,
  INSTALL_DISMISSED_KEY,
  type InstallEnv,
  inviteKind,
  isInstallDismissed,
  isIosSafari,
  isStandalone,
} from "./install";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";
/** iPadOS Safari asks for desktop sites, so it says "Macintosh"; only touch gives it away. */
const IPAD_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15";
const IPHONE_CHROME =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1";
const IPHONE_INSTAGRAM =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0.0";
const DESKTOP_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const env = (overrides: Partial<InstallEnv> = {}): InstallEnv => ({
  standalone: false,
  dismissed: false,
  hasPrompt: false,
  iosSafari: false,
  ...overrides,
});

describe("inviteKind", () => {
  it("offers the Install button when the browser handed over its install prompt", () => {
    expect(inviteKind(env({ hasPrompt: true }))).toBe("prompt");
  });

  it("offers the Share instructions on iOS Safari, which has no install prompt", () => {
    expect(inviteKind(env({ iosSafari: true }))).toBe("ios");
  });

  it("prefers the real prompt if a browser ever has both", () => {
    expect(inviteKind(env({ hasPrompt: true, iosSafari: true }))).toBe("prompt");
  });

  it("shows nothing in a browser with no prompt that is not iOS Safari", () => {
    expect(inviteKind(env())).toBeNull();
  });

  it("shows nothing once installed, even with a prompt in hand", () => {
    expect(inviteKind(env({ standalone: true, hasPrompt: true }))).toBeNull();
    expect(inviteKind(env({ standalone: true, iosSafari: true }))).toBeNull();
  });

  it("shows nothing after the student said Not now", () => {
    expect(inviteKind(env({ dismissed: true, hasPrompt: true }))).toBeNull();
    expect(inviteKind(env({ dismissed: true, iosSafari: true }))).toBeNull();
  });
});

describe("isIosSafari", () => {
  it("is true for Safari on an iPhone", () => {
    expect(isIosSafari({ userAgent: IPHONE_SAFARI, maxTouchPoints: 5 })).toBe(true);
  });

  it("is true for iPadOS Safari, which reports a Mac with a touch screen", () => {
    expect(isIosSafari({ userAgent: IPAD_SAFARI, maxTouchPoints: 5 })).toBe(true);
  });

  it("is false for Safari on a real Mac (no touch)", () => {
    expect(isIosSafari({ userAgent: IPAD_SAFARI, maxTouchPoints: 0 })).toBe(false);
  });

  it("is false for other iOS browsers and in-app web views", () => {
    expect(isIosSafari({ userAgent: IPHONE_CHROME, maxTouchPoints: 5 })).toBe(false);
    expect(isIosSafari({ userAgent: IPHONE_INSTAGRAM, maxTouchPoints: 5 })).toBe(false);
  });

  it("is false for desktop Chrome", () => {
    expect(isIosSafari({ userAgent: DESKTOP_CHROME, maxTouchPoints: 0 })).toBe(false);
  });
});

describe("isStandalone", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const withDisplayMode = (standalone: boolean) =>
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: standalone && query === "(display-mode: standalone)",
      media: query,
    }));

  it("is true when the page runs in standalone display mode", () => {
    withDisplayMode(true);
    expect(isStandalone(window)).toBe(true);
  });

  it("is true for an iOS home-screen app (navigator.standalone)", () => {
    withDisplayMode(false);
    vi.spyOn(window, "navigator", "get").mockReturnValue({
      ...window.navigator,
      standalone: true,
    } as Navigator);
    expect(isStandalone(window)).toBe(true);
  });

  it("is false in a browser tab", () => {
    withDisplayMode(false);
    expect(isStandalone(window)).toBe(false);
  });

  it("is false where matchMedia is missing", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(isStandalone(window)).toBe(false);
  });
});

describe("dismissInstall / isInstallDismissed", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("is not dismissed on a fresh visit", () => {
    expect(isInstallDismissed()).toBe(false);
  });

  it("remembers Not now in one localStorage key", () => {
    dismissInstall();
    expect(window.localStorage.getItem(INSTALL_DISMISSED_KEY)).toBe("1");
    expect(window.localStorage.length).toBe(1);
    expect(isInstallDismissed()).toBe(true);
  });

  it("ignores a stray value under the key", () => {
    window.localStorage.setItem(INSTALL_DISMISSED_KEY, "maybe");
    expect(isInstallDismissed()).toBe(false);
  });

  it("treats blocked storage as not dismissed and never throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(() => dismissInstall()).not.toThrow();
    expect(isInstallDismissed()).toBe(false);
  });
});

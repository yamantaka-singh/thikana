// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { INSTALL_DISMISSED_KEY } from "@/lib/install";
import { captureInstallPrompt } from "@/lib/installPrompt";
import { InstallInvite } from "./InstallInvite";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";
const DESKTOP_FIREFOX =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:133.0) Gecko/20100101 Firefox/133.0";
const IOS_STEPS = "Tap Share, then Add to Home Screen.";

/** A stand-in for Chromium's BeforeInstallPromptEvent. */
function offerInstall(outcome: "accepted" | "dismissed" = "accepted") {
  const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
    prompt: vi.fn(async () => undefined),
    userChoice: Promise.resolve({ outcome, platform: "web" }),
  });
  window.dispatchEvent(event);
  return event;
}

function setUserAgent(userAgent: string, maxTouchPoints = 0) {
  vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(userAgent);
  // jsdom has no maxTouchPoints; iPadOS Safari is told apart from a Mac by it.
  Object.defineProperty(window.navigator, "maxTouchPoints", {
    value: maxTouchPoints,
    configurable: true,
  });
}

function setStandalone(standalone: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: standalone && query === "(display-mode: standalone)",
    media: query,
  }));
}

const invite = () => screen.queryByRole("region", { name: "Install Thikana" });
const installButton = () => screen.queryByRole("button", { name: "Install" });

describe("InstallInvite", () => {
  beforeAll(() => {
    // What src/main.tsx does at startup.
    captureInstallPrompt(window);
  });

  afterEach(() => {
    cleanup();
    // Forget any captured prompt between tests.
    window.dispatchEvent(new Event("appinstalled"));
    window.localStorage.clear();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window.navigator, "maxTouchPoints");
  });

  it("shows the Install button when the browser's prompt was captured", () => {
    setUserAgent(DESKTOP_FIREFOX);
    offerInstall();
    render(<InstallInvite />);

    expect(invite()).not.toBeNull();
    expect(screen.getByText(/opens like an app, works offline/i)).toBeTruthy();
    expect(installButton()).not.toBeNull();
    expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
    expect(screen.queryByText(IOS_STEPS)).toBeNull();
  });

  it("shows the Install button when the prompt arrives after it mounted", () => {
    setUserAgent(DESKTOP_FIREFOX);
    render(<InstallInvite />);
    expect(invite()).toBeNull();

    act(() => {
      offerInstall();
    });

    expect(installButton()).not.toBeNull();
  });

  it("opens the browser's install prompt on Install, then goes away for good", async () => {
    const event = offerInstall("dismissed");
    render(<InstallInvite />);

    fireEvent.click(screen.getByRole("button", { name: "Install" }));

    expect(event.prompt).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(invite()).toBeNull());
    expect(window.localStorage.getItem(INSTALL_DISMISSED_KEY)).toBe("1");
  });

  it("still goes away when the prompt cannot open again", async () => {
    const event = offerInstall();
    event.prompt.mockRejectedValueOnce(new DOMException("used", "InvalidStateError"));
    render(<InstallInvite />);

    fireEvent.click(screen.getByRole("button", { name: "Install" }));

    await waitFor(() => expect(invite()).toBeNull());
  });

  it("hides on Not now and stays hidden on the next visit", () => {
    offerInstall();
    const { unmount } = render(<InstallInvite />);

    fireEvent.click(screen.getByRole("button", { name: "Not now" }));

    expect(invite()).toBeNull();
    expect(window.localStorage.getItem(INSTALL_DISMISSED_KEY)).toBe("1");
    unmount();
    render(<InstallInvite />);
    expect(invite()).toBeNull();
  });

  it("returns focus to the block heading when the focused invite goes away", () => {
    offerInstall();
    render(
      <>
        <h2 id="block-heading" tabIndex={-1}>
          Block B3
        </h2>
        <InstallInvite />
      </>,
    );
    const notNow = screen.getByRole("button", { name: "Not now" });
    notNow.focus();

    fireEvent.click(notNow);

    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Block B3" }));
  });

  it("hides when the app gets installed while it is showing", () => {
    offerInstall();
    render(<InstallInvite />);

    act(() => {
      window.dispatchEvent(new Event("appinstalled"));
    });

    expect(invite()).toBeNull();
  });

  it("shows nothing when Thikana already runs installed", () => {
    setStandalone(true);
    offerInstall();
    render(<InstallInvite />);

    expect(invite()).toBeNull();
  });

  it("shows nothing when Thikana runs installed on iOS", () => {
    setStandalone(true);
    setUserAgent(IPHONE_SAFARI, 5);
    render(<InstallInvite />);

    expect(invite()).toBeNull();
  });

  it("shows the Share steps on iOS Safari, with no Install button", () => {
    setStandalone(false);
    setUserAgent(IPHONE_SAFARI, 5);
    render(<InstallInvite />);

    expect(invite()).not.toBeNull();
    const steps = screen.getByText((_, element) => element?.textContent === IOS_STEPS);
    expect(steps.tagName).toBe("P");
    expect(installButton()).toBeNull();
    expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
  });

  it("shows nothing in a desktop browser with no install prompt", () => {
    setStandalone(false);
    setUserAgent(DESKTOP_FIREFOX);
    const { container } = render(<InstallInvite />);

    expect(container.innerHTML).toBe("");
  });

  it("never takes focus when it appears", () => {
    offerInstall();
    render(<InstallInvite />);

    expect(document.activeElement).toBe(document.body);
  });
});

import { beforeAll, describe, expect, it, vi } from "vitest";
import { capturedInstallPrompt, captureInstallPrompt } from "./installPrompt";

const target = new EventTarget();

function promptEvent() {
  return Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
    prompt: vi.fn(async () => undefined),
    userChoice: Promise.resolve({ outcome: "dismissed" as const, platform: "web" }),
  });
}

describe("captureInstallPrompt", () => {
  beforeAll(() => {
    captureInstallPrompt(target);
  });

  it("holds nothing before the browser offers to install", () => {
    expect(capturedInstallPrompt()).toBeNull();
  });

  it("keeps the browser's prompt for later and stops its own mini-infobar", () => {
    const event = promptEvent();
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(capturedInstallPrompt()).toBe(event);
  });

  it("keeps the newest prompt when the browser offers again", () => {
    const newer = promptEvent();
    target.dispatchEvent(newer);
    expect(capturedInstallPrompt()).toBe(newer);
  });

  it("forgets the prompt once the app is installed", () => {
    target.dispatchEvent(promptEvent());
    target.dispatchEvent(new Event("appinstalled"));
    expect(capturedInstallPrompt()).toBeNull();
  });
});

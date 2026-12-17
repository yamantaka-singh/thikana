// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { captureInstallPrompt } from "@/lib/installPrompt";
import { InstallSlot } from "./InstallSlot";

const deferred: (() => void)[] = [];

// Hold the deferred task so the test decides when "after page load" happens.
vi.mock("@/components/RoomList", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/RoomList")>()),
  afterPageLoad: (task: () => void) => {
    deferred.push(task);
    return () => undefined;
  },
}));

describe("InstallSlot", () => {
  beforeAll(() => {
    captureInstallPrompt(window);
  });

  afterEach(() => {
    cleanup();
    deferred.length = 0;
    window.dispatchEvent(new Event("appinstalled"));
  });

  it("renders nothing until the page has loaded, then loads the invite", async () => {
    window.dispatchEvent(
      Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
        prompt: vi.fn(async () => undefined),
        userChoice: Promise.resolve({ outcome: "accepted", platform: "web" }),
      }),
    );
    const { container } = render(<InstallSlot />);
    expect(container.innerHTML).toBe("");
    expect(deferred).toHaveLength(1);

    deferred[0]?.();

    expect(await screen.findByRole("button", { name: "Install" })).toBeTruthy();
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startAnalytics } from "./analytics";

const TOKEN = "0123456789abcdef0123456789abcdef";
const BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";

function setReadyState(state: DocumentReadyState): void {
  vi.spyOn(document, "readyState", "get").mockReturnValue(state);
}

const beaconScripts = () => Array.from(document.head.querySelectorAll("script"));

beforeEach(() => {
  document.head.replaceChildren();
  vi.stubEnv("VITE_CF_BEACON_TOKEN", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("startAnalytics with a valid token", () => {
  it("injects nothing before the load event, then exactly one deferred beacon", () => {
    setReadyState("loading");

    startAnalytics(TOKEN);
    expect(beaconScripts()).toHaveLength(0);

    window.dispatchEvent(new Event("load"));
    const scripts = beaconScripts();
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.src).toBe(BEACON_SRC);
    expect(scripts[0]?.defer).toBe(true);
    expect(JSON.parse(scripts[0]?.dataset.cfBeacon ?? "null")).toEqual({ token: TOKEN, spa: true });
  });

  it("does not inject a second beacon when load fires again", () => {
    setReadyState("loading");

    startAnalytics(TOKEN);
    window.dispatchEvent(new Event("load"));
    window.dispatchEvent(new Event("load"));

    expect(beaconScripts()).toHaveLength(1);
  });

  it("injects immediately when the document has already finished loading", () => {
    setReadyState("complete");

    startAnalytics(TOKEN);

    const scripts = beaconScripts();
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.src).toBe(BEACON_SRC);
    expect(scripts[0]?.getAttribute("data-cf-beacon")).toBe(
      JSON.stringify({ token: TOKEN, spa: true }),
    );
  });

  it("reads the token from VITE_CF_BEACON_TOKEN when called without arguments", () => {
    setReadyState("complete");
    vi.stubEnv("VITE_CF_BEACON_TOKEN", TOKEN);

    startAnalytics();

    const scripts = beaconScripts();
    expect(scripts).toHaveLength(1);
    expect(JSON.parse(scripts[0]?.dataset.cfBeacon ?? "null")).toEqual({ token: TOKEN, spa: true });
  });
});

describe("startAnalytics with an invalid token", () => {
  it.each([
    ["uppercase hex", TOKEN.toUpperCase()],
    ["31 characters", TOKEN.slice(0, 31)],
    ["33 characters", `${TOKEN}0`],
    ["trailing newline", `${TOKEN}\n`],
    ["leading space", ` ${TOKEN}`],
    ["non-hex character", `${TOKEN.slice(0, 31)}g`],
    ["empty string", ""],
    ["undefined", undefined],
    ["number", 12345678],
    ["object", { token: TOKEN }],
  ])("injects nothing for %s", (_label, token) => {
    setReadyState("complete");

    startAnalytics(token);
    window.dispatchEvent(new Event("load"));

    expect(beaconScripts()).toHaveLength(0);
  });

  it("attaches no load listener, so a later load stays silent", () => {
    setReadyState("loading");
    const addListener = vi.spyOn(window, "addEventListener");

    startAnalytics("nope");

    expect(addListener).not.toHaveBeenCalled();
  });
});

describe("startAnalytics and cookies", () => {
  it("never writes document.cookie, with or without a valid token", () => {
    setReadyState("complete");
    const cookieSetter = vi.spyOn(document, "cookie", "set");

    startAnalytics(TOKEN);
    startAnalytics("invalid");

    expect(cookieSetter).not.toHaveBeenCalled();
    expect(document.cookie).toBe("");
  });
});

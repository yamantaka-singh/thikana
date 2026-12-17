import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Guards the colour tokens in src/index.css (DIRECTION.md § Colour): the dark block must
// redefine every light colour token, and every text/background pair the UI uses must meet
// WCAG 2.x AA in both schemes, so a future tweak cannot quietly break contrast.

const css = readFileSync(join(process.cwd(), "src/index.css"), "utf8");

type Tokens = Record<string, string>;

/** `--name: #hex;` declarations of the first `:root { … }` at or after `from`. */
function rootTokens(from: number): Tokens {
  const start = css.indexOf(":root {", from);
  if (start < 0) throw new Error("no :root block");
  const end = css.indexOf("}", start);
  const body = css.slice(start, end);
  const tokens: Tokens = {};
  for (const [, name, hex] of body.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})\b/gi)) {
    if (name && hex) tokens[name] = hex.toLowerCase();
  }
  return tokens;
}

const DARK_QUERY = "@media (prefers-color-scheme: dark)";
const light = rootTokens(0);
const darkAt = css.indexOf(DARK_QUERY);
const dark = darkAt < 0 ? {} : rootTokens(darkAt);

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

const BODY = 4.5; // WCAG AA, normal text
const UI = 3; // WCAG AA, large text and UI components (focus ring)

/** [text, surface, minimum] for every pairing the components use. */
const PAIRS: ReadonlyArray<readonly [string, string, number]> = [
  ["foreground", "background", BODY],
  ["foreground", "card", BODY],
  ["foreground", "muted", BODY],
  ["foreground", "primary-soft", BODY],
  ["card-foreground", "card", BODY],
  ["popover-foreground", "popover", BODY],
  ["muted-foreground", "background", BODY],
  ["muted-foreground", "card", BODY],
  ["muted-foreground", "muted", BODY],
  ["primary", "background", BODY],
  ["primary", "card", BODY],
  ["primary", "muted", BODY],
  ["primary", "primary-soft", BODY],
  ["primary-foreground", "primary", BODY],
  ["primary-foreground", "primary-hover", BODY],
  ["destructive", "background", BODY],
  ["destructive", "card", BODY],
  ["ring", "background", UI],
  ["ring", "card", UI],
];

describe.each([
  ["light", light],
  ["dark", dark],
] as const)("%s colour tokens", (_scheme, tokens) => {
  it.each(PAIRS)("%s on %s meets %d:1", (text, surface, min) => {
    const fg = tokens[text];
    const bg = tokens[surface];
    expect(fg, `--${text} is defined`).toMatch(/^#[0-9a-f]{6}$/);
    expect(bg, `--${surface} is defined`).toMatch(/^#[0-9a-f]{6}$/);
    expect(contrast(fg ?? "", bg ?? "")).toBeGreaterThanOrEqual(min);
  });
});

describe("dark mode", () => {
  it("follows the system setting and lets native controls follow it too", () => {
    expect(css).toContain(DARK_QUERY);
    expect(css).toMatch(/:root\s*\{\s*color-scheme:\s*light dark;/);
  });

  it("redefines every light colour token with a different value", () => {
    const names = Object.keys(light);
    expect(names.length).toBeGreaterThanOrEqual(20);
    for (const name of names) {
      expect(dark[name], `--${name} in the dark block`).toMatch(/^#[0-9a-f]{6}$/);
      if (name !== "card-foreground" && name !== "popover-foreground") {
        expect(dark[name], `--${name} changes in dark`).not.toBe(light[name]);
      }
    }
  });

  it("uses a warm near-black ground, not pure black, under a lifted card", () => {
    const bg = dark.background ?? "#000000";
    const card = dark.card ?? "#000000";
    expect(bg).not.toBe("#000000");
    expect(luminance(bg)).toBeLessThan(0.02);
    expect(luminance(card)).toBeGreaterThan(luminance(bg));
    // Warm: red channel above blue.
    const n = Number.parseInt(bg.slice(1), 16);
    expect((n >> 16) & 255).toBeGreaterThan(n & 255);
  });

  it("colours the browser chrome with each scheme's ground", () => {
    const html = readFileSync(join(process.cwd(), "index.html"), "utf8");
    const themeColor = (scheme: string) =>
      new RegExp(
        `<meta name="theme-color" media="\\(prefers-color-scheme: ${scheme}\\)" content="(#[0-9A-F]{6})"`,
        "i",
      )
        .exec(html)?.[1]
        ?.toLowerCase();
    expect(themeColor("light")).toBe(light.background);
    expect(themeColor("dark")).toBe(dark.background);
  });

  it("gives the select chevron a dark-mode stroke in muted ink", () => {
    const darkCss = css.slice(css.indexOf(".time-select"));
    const stroke = (dark["muted-foreground"] ?? "").slice(1);
    expect(stroke).not.toBe("");
    expect(darkCss).toContain(`stroke='%23${stroke}'`);
  });
});

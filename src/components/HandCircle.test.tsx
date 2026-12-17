// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HandCircle, handLoopPath } from "./HandCircle";

afterEach(cleanup);

type Point = [number, number];

/** Every coordinate pair in a path `d` made of one M and cubic C segments. */
function coordinates(d: string): Point[] {
  const numbers = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  return Array.from(
    { length: numbers.length / 2 },
    (_, i): Point => [numbers[2 * i] ?? Number.NaN, numbers[2 * i + 1] ?? Number.NaN],
  );
}

/** The points the curve passes through: the M point and each C's end point. */
function anchors(d: string): Point[] {
  const all = coordinates(d);
  return all.filter((_, i) => i % 3 === 0);
}

/**
 * Total signed angle swept through `points` around the centre of their bounding box,
 * in turns (positive is clockwise on screen). Each axis is scaled to the box first, so
 * a flat loop is measured like the ellipse it is drawn on, not overcounted at its ends.
 */
function turnsSwept(points: Point[]): number {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const [minX, maxX, minY, maxY] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys),
  ];
  const [cx, cy] = [(minX + maxX) / 2, (minY + maxY) / 2];
  const angles = points.map(([x, y]) =>
    Math.atan2((y - cy) / (maxY - minY), (x - cx) / (maxX - minX)),
  );
  const swept = angles.slice(1).reduce((sum, angle, i) => {
    const raw = angle - (angles[i] ?? angle);
    return sum + Math.atan2(Math.sin(raw), Math.cos(raw)); // unwrap into (-π, π]
  }, 0);
  return swept / (2 * Math.PI);
}

const ID_W = 72;
const ID_H = 28;
const IDS = ["B3-205", "D8-203", "A1-101", "B3-204", "C2-310", "E10-1204"];

describe("handLoopPath", () => {
  it("gives the same room the same loop every time", () => {
    expect(handLoopPath("B3-205", ID_W, ID_H)).toBe(handLoopPath("B3-205", ID_W, ID_H));
  });

  it("gives different rooms different loops", () => {
    const loops = new Set(IDS.map((id) => handLoopPath(id, ID_W, ID_H)));
    expect(loops.size).toBe(IDS.length);
  });

  it.each(IDS)("%s: one smooth open stroke of 1.1 to 1.25 turns, clockwise", (id) => {
    const d = handLoopPath(id, ID_W, ID_H);
    expect(d).toMatch(/^M[-\d. ]+(C[-\d. ]+){12,17}$/); // cubic curves only, no polygon

    const points = anchors(d);
    const turns = turnsSwept(points);
    expect(turns).toBeGreaterThan(1.08);
    expect(turns).toBeLessThan(1.28);

    // The tail overshoots past the start instead of closing on it.
    const origin: Point = [0, 0];
    const [start, end] = [points[0] ?? origin, points.at(-1) ?? origin];
    expect(Math.hypot(end[0] - start[0], end[1] - start[1])).toBeGreaterThan(4);
  });

  it.each(IDS)("%s: starts at the upper left and stays clear of the text box", (id) => {
    const d = handLoopPath(id, ID_W, ID_H);
    const [start] = anchors(d);
    expect(start?.[0]).toBeLessThan(ID_W / 2);
    expect(start?.[1]).toBeLessThan(ID_H / 2);

    // Left of, right of, above and below the text box all at once: it goes around it.
    const xs = anchors(d).map(([x]) => x);
    const ys = anchors(d).map(([, y]) => y);
    expect(Math.min(...xs)).toBeLessThan(0);
    expect(Math.max(...xs)).toBeGreaterThan(ID_W);
    expect(Math.min(...ys)).toBeLessThan(0);
    expect(Math.max(...ys)).toBeGreaterThan(ID_H);
  });

  it("scales with the text box it goes around", () => {
    const wide = anchors(handLoopPath("B3-205", 140, ID_H)).map(([x]) => x);
    expect(Math.max(...wide)).toBeGreaterThan(140);
  });
});

/** jsdom lays nothing out: give every element this offset box. */
function stubOffsetBox(box: { left: number; top: number; width: number; height: number }) {
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(() => box.left);
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(() => box.top);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => box.width);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => box.height);
}

function Circled({ seed, drawOn }: { seed: string; drawOn: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  return (
    <div style={{ position: "relative" }}>
      <span ref={ref}>{seed}</span>
      <HandCircle seed={seed} targetRef={ref} drawOn={drawOn} />
    </div>
  );
}

const loopOf = (container: HTMLElement) =>
  container.querySelector<SVGSVGElement>('svg[data-slot="hand-circle"]');

describe("HandCircle", () => {
  it("is a decorative, non-interactive SVG positioned around the target without layout", () => {
    stubOffsetBox({ left: 0, top: 0, width: ID_W, height: ID_H });
    const { container } = render(<Circled seed="B3-205" drawOn />);

    const svg = loopOf(container);
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.getAttribute("class")).toContain("absolute");
    expect(svg?.getAttribute("class")).toContain("pointer-events-none");
    expect(svg?.getAttribute("class")).toContain("overflow-visible");
    expect(svg?.getAttribute("stroke")).toBe("currentColor");
    expect(svg?.getAttribute("class")).toContain("text-primary");
    expect(svg?.getAttribute("stroke-linecap")).toBe("round");
    expect(svg?.querySelector("path")?.getAttribute("d")).toBe(handLoopPath("B3-205", ID_W, ID_H));
  });

  it.each([
    ["E10-1204", ID_W],
    ["B3-205", 160],
  ])(
    "%s at %i px: viewBox origin on the target's corner, the whole curve inside",
    (seed, width) => {
      stubOffsetBox({ left: 3, top: 5, width, height: ID_H });
      const { container } = render(<Circled seed={seed} drawOn />);

      const svg = loopOf(container);
      const [vx, vy, vw, vh] = (svg?.getAttribute("viewBox") ?? "").split(" ").map(Number);
      expect(svg?.style.left).toBe(`${3 + (vx ?? 0)}px`);
      expect(svg?.style.top).toBe(`${5 + (vy ?? 0)}px`);
      expect(svg?.getAttribute("width")).toBe(String(vw));
      expect(svg?.getAttribute("height")).toBe(String(vh));
      // The page gutter is 24 px at 375 px: the box must not reach past it.
      expect(vx).toBeGreaterThan(-24);
      for (const [x, y] of coordinates(svg?.querySelector("path")?.getAttribute("d") ?? "")) {
        expect(x).toBeGreaterThanOrEqual(vx ?? 0);
        expect(x).toBeLessThanOrEqual((vx ?? 0) + (vw ?? 0));
        expect(y).toBeGreaterThanOrEqual(vy ?? 0);
        expect(y).toBeLessThanOrEqual((vy ?? 0) + (vh ?? 0));
      }
    },
  );

  it("draws on with the hand-draw animation when motion is allowed", () => {
    stubOffsetBox({ left: 0, top: 0, width: ID_W, height: ID_H });
    const { container } = render(<Circled seed="B3-205" drawOn />);

    const path = loopOf(container)?.querySelector("path");
    expect(path?.getAttribute("class")).toBe("animate-hand-draw");
    expect(path?.getAttribute("pathLength")).toBe("1");
  });

  it("appears whole, with no animation, under reduced motion", () => {
    stubOffsetBox({ left: 0, top: 0, width: ID_W, height: ID_H });
    const { container } = render(<Circled seed="B3-205" drawOn={false} />);

    const path = loopOf(container)?.querySelector("path");
    expect(path?.getAttribute("d")).toBe(handLoopPath("B3-205", ID_W, ID_H));
    expect(path?.hasAttribute("class")).toBe(false);
    expect(path?.getAttribute("style")).toBeNull();
  });

  it("draws nothing for a target with no size", () => {
    stubOffsetBox({ left: 0, top: 0, width: 0, height: 0 });
    const { container } = render(<Circled seed="B3-205" drawOn />);

    expect(loopOf(container)).toBeNull();
  });

  it("follows the target when it resizes (a web font swapping in)", () => {
    const box = { left: 0, top: 0, width: ID_W, height: ID_H };
    stubOffsetBox(box);
    const observers: Array<() => void> = [];
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    try {
      const { container, unmount } = render(<Circled seed="B3-205" drawOn />);
      const before = loopOf(container)?.querySelector("path")?.getAttribute("d");

      box.width = 90;
      act(() => {
        for (const notify of observers) notify();
      });

      const after = loopOf(container)?.querySelector("path")?.getAttribute("d");
      expect(before).toBe(handLoopPath("B3-205", ID_W, ID_H));
      expect(after).toBe(handLoopPath("B3-205", 90, ID_H));
      unmount();
      expect(disconnect).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

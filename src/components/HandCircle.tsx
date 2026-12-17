import { type RefObject, useLayoutEffect, useState } from "react";

// The pen loop around the best room's id (DIRECTION.md § Motion): one open felt-tip
// stroke, a little more than one turn, that overshoots its start like a real hand.

/** Gap between the text box and the loop, px: [left/right, top/bottom]. */
const PAD_X = 10;
const PAD_Y = 3;
/**
 * The SVG box reaches this far past the text box on every side and the path stays
 * inside it: 18 px fits the 24 px page gutter at 375 px, so nothing scrolls sideways.
 */
const MARGIN = 18;
const TURNS: [number, number] = [1.12, 1.22];
/** Max tilt either way, degrees. */
const TILT_DEG = 4;
/** Start angle range, radians in screen space (y down): upper-left of the text. */
const START: [number, number] = [-0.8 * Math.PI, -0.66 * Math.PI];
/** Both radii grow by this many px across the stroke, so the overshoot misses the start. */
const SPIRAL_PX: [number, number] = [5, 7];
/** Per-point radius jitter, px either way, and a low-frequency squash (an egg) as a share. */
const JITTER_PX = 1.2;
const SQUASH = 0.035;
const POINTS_PER_TURN = 13;
const STROKE_PX = 2;

type Point = readonly [number, number];

/** A small seeded PRNG (FNV-1a hash into mulberry32): the same seed, the same numbers. */
function seededRandom(seed: string): () => number {
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ (char.codePointAt(0) ?? 0), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (n: number) => Math.round(n * 10) / 10;
const fmt = ([x, y]: Point) => `${round(x)} ${round(y)}`;

/** A Catmull-Rom spline through `points`, as cubic Béziers. */
function smoothPath(points: readonly Point[]): string {
  const at = (i: number): Point => points[Math.max(0, Math.min(points.length - 1, i))] ?? [0, 0];
  const segments = points.slice(1).map((end, k) => {
    const [p0, p1, p3] = [at(k - 1), at(k), at(k + 2)];
    const c1: Point = [p1[0] + (end[0] - p0[0]) / 6, p1[1] + (end[1] - p0[1]) / 6];
    const c2: Point = [end[0] - (p3[0] - p1[0]) / 6, end[1] - (p3[1] - p1[1]) / 6];
    return `C${fmt(c1)} ${fmt(c2)} ${fmt(end)}`;
  });
  return `M${fmt(at(0))}${segments.join("")}`;
}

/**
 * The loop's SVG path `d` around a `width` × `height` text box whose top-left is the
 * origin. Deterministic per `seed`, so a room always gets the same loop.
 */
export function handLoopPath(seed: string, width: number, height: number): string {
  const random = seededRandom(seed);
  const between = ([lo, hi]: readonly [number, number]) => lo + (hi - lo) * random();
  const turns = between(TURNS);
  const start = between(START);
  const spiral = between(SPIRAL_PX);
  const tilt = (between([-TILT_DEG, TILT_DEG]) * Math.PI) / 180;
  const squashPhase = between([0, 2 * Math.PI]);
  const [cx, cy] = [width / 2, height / 2];
  const count = Math.round(POINTS_PER_TURN * turns);
  const points = Array.from({ length: count + 1 }, (_, i): Point => {
    const t = i / count;
    const angle = start + t * turns * 2 * Math.PI;
    const grow = spiral * (t - 0.5) + between([-JITTER_PX, JITTER_PX]);
    const squash = 1 + SQUASH * Math.sin(2 * angle + squashPhase);
    const [x, y] = [
      (cx + PAD_X + grow) * squash * Math.cos(angle),
      (cy + PAD_Y + grow) * squash * Math.sin(angle),
    ];
    return [
      cx + x * Math.cos(tilt) - y * Math.sin(tilt),
      cy + x * Math.sin(tilt) + y * Math.cos(tilt),
    ];
  });
  return smoothPath(points);
}

type Box = { left: number; top: number; width: number; height: number };

const sameBox = (a: Box, b: Box) =>
  a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;

/** The target's box inside its offset parent; null until it has a size. Follows font swaps. */
function useOffsetBox(targetRef: RefObject<HTMLElement | null>): Box | null {
  const [box, setBox] = useState<Box | null>(null);
  useLayoutEffect(() => {
    const el = targetRef.current;
    if (!el) return;
    const measure = () => {
      const next = {
        left: el.offsetLeft,
        top: el.offsetTop,
        width: el.offsetWidth,
        height: el.offsetHeight,
      };
      const sized = next.width > 0 && next.height > 0;
      setBox((prev) => (!sized ? null : prev && sameBox(prev, next) ? prev : next));
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [targetRef]);
  return box;
}

type HandCircleProps = {
  /** Seeds the loop's shape: the same text always gets the same loop. */
  seed: string;
  /** The element to circle. Its offset parent must be the loop's containing block. */
  targetRef: RefObject<HTMLElement | null>;
  /** Draws the stroke on once; false (reduced motion) shows it whole at once. */
  drawOn: boolean;
};

/** A hand-drawn clay loop around `targetRef`, absolutely positioned: it never moves layout. */
export function HandCircle({ seed, targetRef, drawOn }: HandCircleProps) {
  const box = useOffsetBox(targetRef);
  if (!box) return null;
  const [w, h] = [box.width + 2 * MARGIN, box.height + 2 * MARGIN];
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-slot="hand-circle"
      className="pointer-events-none absolute overflow-visible text-primary"
      style={{ left: box.left - MARGIN, top: box.top - MARGIN }}
      width={w}
      height={h}
      viewBox={`${-MARGIN} ${-MARGIN} ${w} ${h}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={STROKE_PX}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path
        d={handLoopPath(seed, box.width, box.height)}
        pathLength={1}
        className={drawOn ? "animate-hand-draw" : undefined}
      />
    </svg>
  );
}

import { EmptyCard, prefersReducedMotion } from "@/components/RoomList";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { BlockIndex } from "../../shared/types";
import { CONFIG } from "../config";

type Block = BlockIndex["blocks"][number];

const BLOCK_PARTS = /^([A-Z]+)(\d+)$/;

/** `D12` → { letters: "D", number: 12 }; null for any other shape. */
function parts(id: string): { letters: string; number: number } | null {
  const match = BLOCK_PARTS.exec(id);
  return match?.[1] && match[2] ? { letters: match[1], number: Number(match[2]) } : null;
}

/**
 * The picker's blocks with the library tile put into its letter row (D), in number order:
 * after the last D block numbered below it, else before the first D block. With no D block
 * there is no D row, so no tile. A library entry in the feed itself is dropped first, so the
 * tile appears at most once and always opens the library card.
 */
export function withLibrary(blocks: readonly Block[]): Block[] {
  const { id, name } = CONFIG.library;
  const library = parts(id);
  const rest = blocks.filter((block) => block.id !== id);
  const row = rest.flatMap((block, i) => {
    const p = parts(block.id);
    return p && p.letters === library?.letters ? [{ i, number: p.number }] : [];
  });
  const [first] = row;
  if (!library || !first) return rest;
  const before = row.filter(({ number }) => number < library.number).at(-1);
  const at = before ? before.i + 1 : first.i;
  return [...rest.slice(0, at), { id, name }, ...rest.slice(at)];
}

export const isLibrary = (id: string | null): boolean => id === CONFIG.library.id;

/** What tapping D6 shows: the library has no lecture halls, so a joke and a way back. */
export function LibraryCard({ onBack }: { onBack: () => void }) {
  // Checked in JS as well as by `motion-safe:`, so reduced motion never gets the class at all.
  const still = prefersReducedMotion();
  return (
    <section aria-labelledby="library-heading" className="flex flex-col items-start gap-6">
      <div className="w-full">
        <EmptyCard
          title={`${CONFIG.library.id} is the library`}
          titleAs="h2"
          titleId="library-heading"
        >
          <p className="max-w-[36ch] text-muted-foreground">
            Lecture halls: 404 Not Found. Quiet: 200 OK.{" "}
            <span
              className={cn(
                "inline-block origin-bottom font-medium text-primary",
                !still && "motion-safe:animate-shh",
              )}
            >
              Shh.
            </span>
          </p>
        </EmptyCard>
      </div>
      <Button variant="outline" onClick={onBack}>
        Back to blocks
      </Button>
    </section>
  );
}

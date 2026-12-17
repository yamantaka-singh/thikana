import { EmptyCard, prefersReducedMotion } from "@/components/RoomList";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { BlockIndex } from "../../shared/types";
import { CONFIG } from "../config";

type Block = BlockIndex["blocks"][number];

/**
 * The picker's blocks with the library tile put back after `CONFIG.library.after` (or at
 * the end when that block is missing). A library entry in the feed itself is dropped first,
 * so the tile appears once and always opens the library card.
 */
export function withLibrary(blocks: readonly Block[]): Block[] {
  const { id, name, after } = CONFIG.library;
  const rest = blocks.filter((block) => block.id !== id);
  const at = rest.findIndex((block) => block.id === after) + 1 || rest.length;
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

import { EmptyCard, prefersReducedMotion } from "@/components/RoomList";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { BlockIndex } from "../../shared/types";
import { CONFIG } from "../config";

type Block = BlockIndex["blocks"][number];

/** A picker tile. `soon`: the feed has no timetable for the block yet. */
export type BlockTile = Block & { soon: boolean };

/**
 * The picker's tiles: every main-campus block (`CONFIG.blockRows`) plus any other block in the
 * feed, by letters, then number. D6 is always the library.
 */
export function blockTiles(blocks: readonly Block[]): BlockTile[] {
  const names = new Map(blocks.map(({ id, name }) => [id, name]));
  names.set(CONFIG.library.id, CONFIG.library.name);
  const campus = Object.entries(CONFIG.blockRows).flatMap(([letters, count]) =>
    Array.from({ length: count }, (_, i) => `${letters}${i + 1}`),
  );
  return [...new Set([...campus, ...names.keys()])]
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .map((id) => {
      const name = names.get(id);
      return { id, name: name ?? `Block ${id}, coming soon`, soon: name === undefined };
    });
}

export const isLibrary = (id: string | null): boolean => id === CONFIG.library.id;

type NoHallsCardProps = { id: string; onBack: () => void };

/** A tile with no halls to list: the library's joke, or a block whose timetable is not here yet. */
export function NoHallsCard({ id, onBack }: NoHallsCardProps) {
  // Checked in JS as well as by `motion-safe:`, so reduced motion never gets the class at all.
  const still = prefersReducedMotion();
  const library = isLibrary(id);
  return (
    <section aria-labelledby="no-halls-heading" className="flex flex-col items-start gap-6">
      <div className="w-full">
        <EmptyCard
          title={library ? `${id} is the library` : `${id} is coming soon`}
          titleAs="h2"
          titleId="no-halls-heading"
        >
          <p className="max-w-[36ch] text-muted-foreground">
            {library ? (
              <>
                Lecture halls: 404 Not Found. Quiet: 200 OK.{" "}
                <span
                  className={cn(
                    "inline-block origin-bottom font-medium text-primary",
                    !still && "motion-safe:animate-shh",
                  )}
                >
                  Shh.
                </span>
              </>
            ) : (
              "Thikana does not have this block’s timetable yet."
            )}
          </p>
        </EmptyCard>
      </div>
      <Button variant="outline" onClick={onBack}>
        Back to blocks
      </Button>
    </section>
  );
}

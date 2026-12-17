import { Button } from "@/components/ui/button";
import type { BlockIndex } from "../../shared/types";

type Block = BlockIndex["blocks"][number];

type BlockPickerProps = {
  blocks: readonly Block[];
  /** The block the user has now, marked with `aria-current`; null on first run. */
  currentId: string | null;
  onPick: (id: string) => void;
};

type BlockRun = { key: string; letter: string; blocks: readonly Block[] };

/**
 * Splits the index into consecutive runs that share a first letter (A1–A3, B1–B5, …).
 * Only consecutive runs are merged, so the DOM and tab order always equal index order.
 */
function letterRuns(blocks: readonly Block[]): BlockRun[] {
  const letterAt = (i: number) => blocks[i]?.id.charAt(0);
  const starts = blocks.flatMap((_, i) => (i === 0 || letterAt(i) !== letterAt(i - 1) ? [i] : []));
  return starts.map((start, n) => {
    const letter = letterAt(start) ?? "";
    return {
      key: `${letter}-${start}`,
      letter,
      blocks: blocks.slice(start, starts[n + 1] ?? blocks.length),
    };
  });
}

export function BlockPicker({ blocks, currentId, onPick }: BlockPickerProps) {
  return (
    <section aria-labelledby="picker-heading" className="flex flex-col gap-10">
      <div className="flex flex-col gap-3">
        <h2 id="picker-heading" className="font-serif text-display-lg">
          Which block are you in?
        </h2>
        <p className="max-w-[36ch] text-muted-foreground">
          Pick it once. Thikana remembers it on this phone.
        </p>
      </div>

      <div className="flex flex-col">
        {letterRuns(blocks).map((run) => (
          // Each button's name already says "Block B3", so the letter column is visual only.
          <div
            key={run.key}
            className="grid grid-cols-[1.5rem_1fr] gap-x-3 border-border border-t py-4"
          >
            <span
              aria-hidden="true"
              className="flex h-14 items-center text-label text-muted-foreground"
            >
              {run.letter}
            </span>
            <div className="grid grid-cols-4 gap-2">
              {run.blocks.map((block) => (
                <Button
                  key={block.id}
                  variant="tile"
                  size="tile"
                  aria-label={block.name}
                  aria-current={block.id === currentId ? "true" : undefined}
                  onClick={() => onPick(block.id)}
                >
                  {block.id}
                </Button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

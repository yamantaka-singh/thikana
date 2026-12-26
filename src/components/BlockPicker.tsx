import { useState } from "react";
import type { BlockTile } from "@/components/Library";
import { EmptyCard } from "@/components/RoomList";
import { Button } from "@/components/ui/button";
import { type CampusId, campusOf } from "@/lib/campus";
import { cn } from "@/lib/utils";
import { CONFIG } from "../config";

type BlockPickerProps = {
  blocks: readonly BlockTile[];
  /** The block the user has now, marked with `aria-current`; null on first run. */
  currentId: string | null;
  onPick: (id: string) => void;
};

type BlockRun = { key: string; letters: string; blocks: readonly BlockTile[] };

const LEADING_LETTERS = /^[A-Z]+/;

/**
 * One letter row. The tabs' hairline is the rule above the first row, so only later rows draw
 * their own. Shared with the picker skeleton, so loading never shifts.
 */
export const PICKER_ROW_CLASS =
  "grid grid-cols-[1.5rem_1fr] gap-x-3 border-border border-t py-4 first:border-t-0";

/**
 * Splits the tiles into consecutive runs that share their leading letters (A1–A3, B1–B5,
 * C1–C3, D1–D8, DD1–DD2, E1–E7), so DD blocks never join the D row. Only consecutive runs are merged,
 * so the DOM and tab order always equal tile order.
 */
function letterRuns(blocks: readonly BlockTile[]): BlockRun[] {
  const lettersAt = (i: number) => LEADING_LETTERS.exec(blocks[i]?.id ?? "")?.[0] ?? "";
  const starts = blocks.flatMap((_, i) =>
    i === 0 || lettersAt(i) !== lettersAt(i - 1) ? [i] : [],
  );
  return starts.map((start, n) => {
    const letters = lettersAt(start);
    return {
      key: `${letters}-${start}`,
      letters,
      blocks: blocks.slice(start, starts[n + 1] ?? blocks.length),
    };
  });
}

// One campus tab: a visually hidden native radio inside its label, so arrow keys, the
// group name and the checked state come from the browser. The label is the 44 px target in
// muted text (ink on hover and when checked) and wears the global focus ring (the radio is
// sr-only, so its own outline would be invisible). Its 2 px clay underline sits on the
// group's hairline (`-mb-px`) and grows in when checked; the transition is motion-safe only.
const TAB_CLASS = cn(
  "relative -mb-px flex h-11 cursor-pointer select-none items-center font-medium text-muted-foreground",
  "transition-colors duration-150 ease-out [-webkit-tap-highlight-color:transparent] hover:text-foreground has-checked:text-foreground",
  "after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:scale-x-0 after:bg-primary has-checked:after:scale-x-100",
  "motion-safe:after:transition-transform motion-safe:after:duration-150 motion-safe:after:ease-out",
  "has-focus-visible:rounded-sm has-focus-visible:outline-2 has-focus-visible:outline-ring has-focus-visible:outline-offset-2",
);

type CampusTabsProps = {
  value: CampusId;
  onChange: (id: CampusId) => void;
};

/** Quiet editorial tabs over one hairline (DIRECTION.md § Campus tabs). */
function CampusTabs({ value, onChange }: CampusTabsProps) {
  return (
    <div role="radiogroup" aria-label="Campus" className="flex gap-6 border-border border-b">
      {CONFIG.campuses.map((campus) => (
        <label key={campus.id} className={TAB_CLASS}>
          <input
            type="radio"
            name="campus"
            value={campus.id}
            checked={campus.id === value}
            onChange={() => onChange(campus.id)}
            className="sr-only"
          />
          {campus.name}
        </label>
      ))}
    </div>
  );
}

export function BlockPicker({ blocks, currentId, onPick }: BlockPickerProps) {
  const [campus, setCampus] = useState<CampusId>(() => campusOf(currentId ?? "").id);
  const shown = blocks.filter((block) => campusOf(block.id).id === campus);

  return (
    <section aria-labelledby="picker-heading" className="flex flex-col gap-10">
      <div className="flex flex-col gap-3">
        <h2 id="picker-heading" className="font-serif text-display-lg">
          Which block are you in?
        </h2>
        <p className="max-w-[36ch] text-muted-foreground">
          Pick it once. Thikana remembers it on this phone.
        </p>
        {CONFIG.sampleData && (
          <p className="text-muted-foreground text-sm">Sample timetable for now: check the door.</p>
        )}
      </div>

      <div className="flex flex-col">
        <CampusTabs value={campus} onChange={setCampus} />
        {shown.length === 0 && (
          <div className="pt-4">
            <EmptyCard
              title={`${CONFIG.campuses.find((c) => c.id === campus)?.name} is coming soon`}
            >
              <p className="text-muted-foreground">Thikana does not have its timetables yet.</p>
            </EmptyCard>
          </div>
        )}
        <div className="flex flex-col">
          {letterRuns(shown).map((run) => (
            // Each button's name already says "Block B3", so the letter column is visual only.
            <div key={run.key} className={PICKER_ROW_CLASS}>
              <span
                aria-hidden="true"
                className="flex h-14 items-center text-label text-muted-foreground"
              >
                {run.letters}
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
                    className={block.soon ? "bg-transparent text-muted-foreground" : undefined}
                  >
                    {block.id}
                  </Button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

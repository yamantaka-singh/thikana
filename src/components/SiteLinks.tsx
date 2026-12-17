import { CONFIG } from "@/config";

/**
 * The Suggestions pill and the maker's framed avatar, side by side at the bottom right of
 * the content column (not the viewport), on every screen. The fixed layer spans the
 * viewport but ignores the pointer; its inner box mirrors the column's width and gutters,
 * so at 1280 px the group sits at the column's edge. Behind it, a full-width 96 px fade
 * (plus the home bar) to the page background lets rows dissolve under the pill and avatar
 * instead of clashing with them; it is decorative and never takes the pointer. App.tsx pads
 * the column's bottom by the fade's height, so the last content scrolls clear of both.
 */
export function MakerCorner() {
  return (
    <>
      <div
        aria-hidden="true"
        data-slot="corner-fade"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-10 h-[calc(6rem+env(safe-area-inset-bottom))] bg-linear-to-b from-transparent to-background"
      />
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-10">
        <div className="mx-auto flex w-full max-w-column items-center justify-end gap-3 px-5 sm:px-6">
          <a
            href={CONFIG.suggestionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="pointer-events-auto inline-flex h-11 items-center rounded-full border border-border bg-card px-4 font-medium text-muted-foreground text-sm transition-[color,border-color] duration-150 ease-out [-webkit-tap-highlight-color:transparent] hover:border-border-strong hover:text-foreground"
          >
            Suggestions<span className="sr-only"> (opens GitHub in a new tab)</span>
          </a>
          {/* Portrait frame: a 2 px clay ring, a 2 px card-white gap, then the 48 px photo. */}
          <a
            href={CONFIG.makerUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Made by yamantaka-singh on GitHub"
            className="pointer-events-auto block size-14 shrink-0 rounded-full border-2 border-primary bg-card p-0.5 transition-[border-color] duration-150 ease-out [-webkit-tap-highlight-color:transparent] hover:border-primary-hover"
          >
            <img
              src="/avatar.png"
              alt=""
              width={48}
              height={48}
              decoding="async"
              className="size-full rounded-full"
            />
          </a>
        </div>
      </div>
    </>
  );
}

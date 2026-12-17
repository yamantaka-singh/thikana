import { CONFIG } from "@/config";

/** Quiet page footer with the one Suggestions link, on every screen. The bottom padding
 *  keeps the link clear of the floating avatar (16 px gap + 44 px + 16 px) and the home bar. */
export function SiteFooter() {
  return (
    <footer className="border-border border-t pb-[calc(5rem+env(safe-area-inset-bottom))]">
      <a
        href={CONFIG.suggestionsUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex h-11 items-center text-muted-foreground text-sm underline-offset-4 transition-colors duration-150 ease-out hover:text-foreground hover:underline"
      >
        Suggestions<span className="sr-only"> (opens GitHub in a new tab)</span>
      </a>
    </footer>
  );
}

/** The maker's GitHub picture, fixed bottom right. Picture only: the label is for assistive tech. */
export function MakerAvatar() {
  return (
    <a
      href={CONFIG.makerUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Made by yamantaka-singh on GitHub"
      className="fixed right-[calc(1rem+env(safe-area-inset-right))] bottom-[calc(1rem+env(safe-area-inset-bottom))] z-10 block size-11 overflow-hidden rounded-full border border-border bg-card transition-[border-color] duration-150 ease-out [-webkit-tap-highlight-color:transparent] hover:border-primary"
    >
      <img src="/avatar.png" alt="" width={44} height={44} decoding="async" className="size-full" />
    </a>
  );
}

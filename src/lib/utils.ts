import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// tailwind-merge must know the custom font sizes from src/index.css (`--text-*`),
// otherwise it reads `text-display-sm` as a colour and drops `text-foreground`.
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ["display-xl", "display-lg", "display-sm", "label"] } },
});

/** shadcn's class combiner: conditional classes, later Tailwind utilities win. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

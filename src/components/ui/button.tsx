import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "@/lib/utils";

// shadcn/ui Button (new-york-v4 shape), tuned to docs/design/DIRECTION.md:
// every size is at least 44 px tall, transitions name their properties, the
// press scale is skipped under reduced motion, and the focus ring comes from
// the global :focus-visible rule in src/index.css.
const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer select-none items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium text-sm transition-[color,background-color,border-color,transform] duration-150 ease-out [-webkit-tap-highlight-color:transparent] disabled:pointer-events-none disabled:opacity-50 motion-safe:active:scale-[0.97] [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-hover",
        outline:
          "border border-border bg-card text-foreground hover:border-border-strong hover:bg-muted active:bg-muted",
        ghost: "text-foreground hover:bg-muted active:bg-muted",
        link: "text-primary underline-offset-4 hover:underline",
        tile: "border border-border bg-card font-serif text-display-sm text-foreground hover:border-border-strong hover:bg-muted active:bg-muted aria-[current=true]:border-primary aria-[current=true]:text-primary",
      },
      size: {
        default: "h-11 px-5",
        sm: "h-11 px-3.5",
        icon: "size-11",
        tile: "h-14 w-full px-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  };

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  type,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : "button";

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      type={asChild ? type : (type ?? "button")}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };

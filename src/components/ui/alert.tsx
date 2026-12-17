import type * as React from "react";
import { cn } from "@/lib/utils";

// shadcn/ui Alert (new-york-v4 shape), tuned to docs/design/DIRECTION.md: a quiet
// muted panel with a hairline, no shadow, and the icon in clay as the one rubric.
// Callers pick the role: a persistent notice is `status`, not an assertive `alert`.
function Alert({ className, role = "alert", ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert"
      role={role}
      className={cn(
        "relative grid w-full grid-cols-[0_1fr] items-start gap-y-1 rounded-lg border border-border bg-muted px-4 py-3 text-sm text-foreground has-[>svg]:grid-cols-[1rem_1fr] has-[>svg]:gap-x-3 [&>svg]:size-4 [&>svg]:translate-y-0.5 [&>svg]:text-primary",
        className,
      )}
      {...props}
    />
  );
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-title"
      className={cn("col-start-2 font-medium text-foreground", className)}
      {...props}
    />
  );
}

function AlertDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn("col-start-2 max-w-[48ch] text-pretty text-muted-foreground", className)}
      {...props}
    />
  );
}

export { Alert, AlertDescription, AlertTitle };

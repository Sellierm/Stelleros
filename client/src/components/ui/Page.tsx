import type { ComponentProps } from "react";
import { cn } from "./cn";

/** Fond de page commun (remplace la classe .app-page). */
export function Page({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("box-border min-h-screen bg-app-page text-ink", className)}
      {...props}
    />
  );
}

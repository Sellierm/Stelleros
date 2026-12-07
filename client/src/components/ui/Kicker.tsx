import type { ComponentProps } from "react";
import { cn } from "./cn";

/** Petit intitulé en capitales (remplace la classe .app-kicker). */
export function Kicker({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "text-[10px] font-extrabold tracking-[0.16em] text-accent uppercase",
        className,
      )}
      {...props}
    />
  );
}

import type { ComponentProps } from "react";
import { cn } from "./cn";

/** Panneau translucide de la charte (remplace la classe .app-card). */
export function Card({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "box-border rounded-card border border-solid border-panel-border bg-panel shadow-panel backdrop-blur-[16px]",
        className,
      )}
      {...props}
    />
  );
}

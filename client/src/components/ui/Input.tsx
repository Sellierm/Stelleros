import type { ComponentProps } from "react";
import { cn } from "./cn";

/** Champ de saisie de la charte (remplace la classe .app-input). */
export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "box-border w-full rounded-[11px] border border-solid border-input-border bg-input px-[11px] py-[9px]",
        "font-[inherit] text-[13px] font-semibold text-ink",
        "transition-[border-color,box-shadow] duration-160 ease-in-out",
        "focus:border-accent focus:ring-3 focus:ring-accent/16 focus:outline-none",
        className,
      )}
      {...props}
    />
  );
}

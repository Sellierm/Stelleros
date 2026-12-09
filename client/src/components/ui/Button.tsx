import type { ComponentProps } from "react";
import { cn } from "./cn";

const variants = {
  primary: "text-white bg-accent shadow-accent enabled:hover:bg-accent-dark enabled:hover:-translate-y-px",
  ghost: "text-ink bg-accent-soft enabled:hover:bg-accent/18",
} as const;

const sizes = {
  sm: "gap-1.5 px-3.5 py-[9px] rounded-[11px] text-xs",
  md: "gap-1.5 px-4 py-2.5 rounded-[11px] text-xs",
  lg: "gap-2 p-[13px] rounded-xl text-sm",
} as const;

type ButtonProps = ComponentProps<"button"> & {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
};

/** Bouton de la charte (remplace .app-btn, .app-btn-primary et .app-btn-ghost). */
export function Button({
  variant = "primary",
  size = "md",
  type = "button",
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "box-border inline-flex cursor-pointer items-center justify-center border-0 font-[inherit] font-bold",
        "transition-[transform,box-shadow,background-color] duration-160 ease-in-out",
        "disabled:cursor-not-allowed disabled:opacity-48",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}

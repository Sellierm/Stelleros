import type { ComponentProps } from "react";
import { cn } from "./cn";
import { inputClass } from "./inputClass";

/** Champ de saisie de la charte. */
export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(inputClass, className)} {...props} />;
}

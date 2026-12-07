import type { ComponentProps } from "react";
import { cn } from "./cn";

type CardProps = ComponentProps<"div"> & {
  /** Élément rendu : div par défaut, section pour un bloc de contenu autonome. */
  as?: "div" | "section";
};

/** Panneau translucide de la charte (remplace la classe .app-card). */
export function Card({ as: Tag = "div", className, ...props }: CardProps) {
  return (
    <Tag
      className={cn(
        "box-border rounded-card border border-solid border-panel-border bg-panel shadow-panel backdrop-blur-[16px]",
        className,
      )}
      {...props}
    />
  );
}

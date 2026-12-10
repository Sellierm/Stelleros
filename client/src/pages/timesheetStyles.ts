// Classes Tailwind partagées par la page Pointage et ses statistiques.

import { cn } from "../components/ui/cn";

// ── Panneaux ────────────────────────────────────────────────────────────────

export const panel = "flex min-w-0 flex-col";
export const panelHeader =
  "flex items-center justify-between gap-3 border-0 border-b border-solid border-line px-[18px] pt-4 pb-3";
export const panelTitle = "m-0 text-[17px] tracking-[-0.02em] text-ink";
export const subtitle = "text-xs text-muted";
export const empty = "p-6 text-[13px] text-muted";
export const error =
  "rounded-[11px] bg-danger/10 px-3 py-[9px] text-[13px] font-semibold text-danger";

// ── Tableaux ────────────────────────────────────────────────────────────────
// Sous 640 px, chaque ligne devient une carte : en-tête masqué, cellules
// empilées, intitulé de colonne (data-label) devant la valeur.

export const tableWrap = "overflow-x-auto";
export const table = "w-full border-collapse text-[13px] le-640:block";
export const thead = "le-640:hidden";
export const tbody = "le-640:block";
/**
 * Pied en bloc lui aussi sur mobile : sinon il reste une boîte de tableau et
 * sa ligne flex ne prend pas toute la largeur (« Total56:15 » collés).
 */
export const tfoot = "le-640:block";

export const th =
  "px-2 py-1.5 text-[10px] font-extrabold tracking-[0.12em] whitespace-nowrap text-accent uppercase";
export const thLeft = cn(th, "text-left");
/** Titre de groupe (Matin, Après-midi) au-dessus de ses colonnes. */
export const thGroup = cn(
  th,
  "border-0 border-b border-solid border-line text-center",
);

/** Ligne de données : fond au survol, carte sur mobile. */
export const row =
  "le-640:relative le-640:mb-2 le-640:block le-640:rounded-[14px] le-640:px-3 le-640:py-2.5";
export const rowIdle =
  "hover:bg-accent-soft le-640:bg-panel-soft le-640:hover:bg-accent-soft";
export const rowActive =
  "bg-accent-soft shadow-[inset_3px_0_0_var(--app-accent)]";
/** Ligne de total du pied (alignement posé par chaque tableau). */
export const footRow = "le-640:flex le-640:px-3 le-640:py-2.5";

const cellBase =
  "border-0 border-solid border-line px-2 py-[9px] align-top le-640:block le-640:border-0 le-640:px-0 le-640:py-0.5 le-640:empty:hidden";
/**
 * Intitulé de colonne devant la valeur, sur mobile. Seulement sur les cellules
 * qui ont un data-label : sinon le « : » s'afficherait seul.
 */
const labelled =
  "le-640:before:text-[11px] le-640:before:font-bold le-640:before:text-muted le-640:before:content-[attr(data-label)_'_:_']";
const num = "text-right tabular-nums le-640:text-left";

export const td = cn(
  cellBase,
  "border-t whitespace-nowrap text-ink le-640:whitespace-normal",
);
export const tdDate = cn(td, "font-bold");
export const tdText = cn(td, labelled);
export const tdNum = cn(td, labelled, num);
export const tdTotal = cn(tdNum, "font-extrabold");
export const tdTasks = cn(
  cellBase,
  labelled,
  "max-w-[280px] min-w-[140px] border-t whitespace-normal text-muted le-640:max-w-none",
);

export const tfootTd = cn(
  cellBase,
  "border-t-2 font-extrabold whitespace-nowrap text-ink le-640:whitespace-normal",
);
/** Total du pied, sans intitulé (tableau des journées). */
export const tfootNum = cn(tfootTd, num);
/** Cellule chiffrée du pied, avec intitulé (tableaux des statistiques). */
export const tfootNumLabelled = cn(tfootTd, labelled, num);

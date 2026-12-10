/*
 * Garde-fou sur la configuration Tailwind (src/tailwind.css).
 *
 * Tailwind est configuré avec source(none) : seuls les fichiers listés par une
 * ligne @source sont analysés. Un fichier qui utilise des classes Tailwind sans
 * être listé n'a aucun style, sans aucune erreur. Ce test vérifie que ça ne
 * peut pas passer inaperçu. Voir client/STYLES.md.
 */
/// <reference types="node" />
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL(".", import.meta.url));
const TAILWIND_CSS = join(SRC, "tailwind.css");

/**
 * Pages et composants encore sur l'ancien CSS : ils utilisent className mais
 * ne sont pas (encore) listés en @source. À retirer de cette liste dès qu'une
 * page est migrée (@source ajouté, .css supprimé). Vide depuis la migration de
 * la page Champs : toutes les pages sont sur Tailwind.
 */
const ANCIEN_CSS: string[] = [];

/** Chemin relatif à src/, avec des « / » (ex. « pages/PhytoPage.tsx »). */
function relatif(chemin: string): string {
  return relative(SRC, chemin).split(sep).join("/");
}

/** Supprime les commentaires /* … *\/ pour ne lire que le CSS utile. */
function sansCommentaires(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Lignes « @source "…"; » de tailwind.css, avec leur chemin résolu. */
function lireSources(css: string) {
  return [
    ...sansCommentaires(css).matchAll(/^\s*@source\s+"([^"]+)"\s*;/gm),
  ].map((m) => {
    const brut = m[1];
    const absolu = resolve(SRC, brut);
    return { brut, absolu, rel: relatif(absolu), existe: existsSync(absolu) };
  });
}

/** Tous les .ts/.tsx de src/ (hors tests), chemins absolus. */
function fichiersSource(dossier: string = SRC): string[] {
  return readdirSync(dossier, { withFileTypes: true }).flatMap((entree) => {
    const chemin = join(dossier, entree.name);
    if (entree.isDirectory()) return fichiersSource(chemin);
    const estSource =
      /\.tsx?$/.test(entree.name) && !/\.test\.tsx?$/.test(entree.name);
    return estSource ? [chemin] : [];
  });
}

/** Vrai si le fichier (rel) est listé par un @source, directement ou via un dossier parent. */
function estCouvert(
  rel: string,
  sources: ReturnType<typeof lireSources>,
): boolean {
  return sources.some((s) => rel === s.rel || rel.startsWith(`${s.rel}/`));
}

function echoue(problemes: string[]) {
  if (problemes.length > 0) throw new Error(problemes.join("\n\n"));
}

const css = readFileSync(TAILWIND_CSS, "utf8");
const sources = lireSources(css);
const fichiers = fichiersSource();
const relatifsAvecClassName = fichiers
  .filter((f) => /^(pages|components)\//.test(relatif(f)))
  .filter((f) => /\bclassName\b/.test(readFileSync(f, "utf8")))
  .map(relatif);

describe("configuration Tailwind (src/tailwind.css)", () => {
  it("chaque @source désigne un fichier ou un dossier existant", () => {
    const problemes = sources
      .filter((s) => !s.existe)
      .map(
        (s) =>
          `@source "${s.brut}" ne pointe vers rien (chemin relatif à src/tailwind.css). ` +
          `Corrige le chemin ou retire la ligne de src/tailwind.css.`,
      );
    echoue(problemes);
  });

  it("chaque page ou composant qui utilise className est analysé par Tailwind ou listé dans ANCIEN_CSS", () => {
    const problemes = relatifsAvecClassName
      .filter((rel) => !estCouvert(rel, sources) && !ANCIEN_CSS.includes(rel))
      .map(
        (rel) =>
          `${rel} utilise className mais aucun @source ne le couvre : ses classes Tailwind n'auront aucun style, sans erreur. ` +
          `Ajoute @source "./${rel}"; dans src/tailwind.css. ` +
          `Si la page garde son ancien CSS, ajoute-la à ANCIEN_CSS dans src/tailwind.test.ts.`,
      );
    echoue(problemes);
  });

  it("un fichier de ANCIEN_CSS n'est couvert par aucun @source et existe", () => {
    const problemes = ANCIEN_CSS.flatMap((rel) => {
      if (!existsSync(join(SRC, rel))) {
        return [
          `${rel} est dans ANCIEN_CSS mais le fichier n'existe pas. Retire-le de ANCIEN_CSS dans src/tailwind.test.ts.`,
        ];
      }
      if (estCouvert(rel, sources)) {
        return [
          `${rel} est dans ANCIEN_CSS mais un @source le couvre : la liste est périmée. ` +
            `Retire ${rel} de ANCIEN_CSS dans src/tailwind.test.ts.`,
        ];
      }
      return [];
    });
    echoue(problemes);
  });

  it("un fichier analysé par Tailwind n'importe aucun .css", () => {
    const problemes = fichiers
      .filter((f) => estCouvert(relatif(f), sources))
      .flatMap((f) => {
        const imports = [
          ...readFileSync(f, "utf8").matchAll(
            /import\s+(?:[^'";]*?\s+from\s+)?["']([^"']+\.css)["']/g,
          ),
        ].map((m) => m[1]);
        return imports.map(
          (css) =>
            `${relatif(f)} est analysé par Tailwind (@source) mais importe "${css}" : ` +
            `l'ancien CSS ne doit plus être importé. Supprime l'import (après vérification par grep que ` +
            `les classes du .css ne servent nulle part ailleurs), ou retire son @source et ajoute-le à ANCIEN_CSS.`,
        );
      });
    echoue(problemes);
  });

  it("les @custom-variant le-N sont déclarés par ordre strictement décroissant", () => {
    const seuils = [
      ...sansCommentaires(css).matchAll(/@custom-variant\s+le-(\d+)\s*\(/g),
    ].map((m) => Number(m[1]));
    expect(
      seuils.length,
      "aucune variante le-N trouvée dans src/tailwind.css",
    ).toBeGreaterThan(0);
    const problemes: string[] = [];
    for (let i = 1; i < seuils.length; i++) {
      if (seuils[i] >= seuils[i - 1]) {
        problemes.push(
          `@custom-variant le-${seuils[i]} est déclaré après le-${seuils[i - 1]} : ` +
            `les le-N doivent être en ordre décroissant (le-1000, le-900, le-820…) dans src/tailwind.css, ` +
            `sinon un seuil plus large l'emporte sur un plus étroit.`,
        );
      }
    }
    echoue(problemes);
  });
});

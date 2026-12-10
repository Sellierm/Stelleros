// Calculs de la page Phyto. Pas de classes Tailwind ici : ce fichier n'est pas
// scanné par Tailwind (les classes restent dans PhytoPage.tsx).

/**
 * Clé de couleur d'une catégorie de produit : minuscules, sans accents, espaces
 * → tirets (« Engrais foliaire » → « engrais-foliaire »). Renvoie null pour une
 * catégorie absente ou vide : le produit n'a alors pas de pastille.
 */
export function categoryKey(
  category: string | null | undefined,
): string | null {
  const key = (category ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-");
  return key || null;
}

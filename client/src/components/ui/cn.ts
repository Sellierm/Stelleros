/**
 * Concatène des classes en ignorant les valeurs vides
 * (cn("a", cond && "b", undefined) → "a b").
 *
 * Ne résout pas les conflits entre utilitaires : passer à un composant
 * `className="p-2"` alors qu'il pose déjà `p-4` donne un résultat imprévisible.
 * Ajouter une variante au composant plutôt que surcharger.
 */
export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

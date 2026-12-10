# Conventions de style du client

Le client migre page par page de l'ancien CSS global vers Tailwind v4. Pendant la transition, les deux coexistent.

## Pourquoi cette configuration

- **Sans preflight** : la remise à zéro de Tailwind (marges, boutons, listes…) casserait les pages pas encore migrées. Les composants posent eux-mêmes ce dont ils ont besoin.
- **`source(none)`** : Tailwind n'analyse que les fichiers listés par `@source` dans `src/tailwind.css`. Sinon une classe historique comme `container` ou `table` recevrait aussi le style Tailwind du même nom.
- **Conséquence** : un fichier qui utilise des classes Tailwind sans être listé n'a aucun style, et aucune erreur n'est affichée. Le test `src/tailwind.test.ts` le détecte.

## Migrer une page

1. Ajouter une ligne `@source "./pages/MaPage.tsx";` dans `src/tailwind.css`, avec les autres.
2. Remplacer les classes de l'ancien CSS par les composants de `components/ui` ou par des classes Tailwind.
3. Vérifier avec `grep -rn "classe-ancienne" src` qu'aucune autre page n'utilise les classes du `.css`, puis supprimer le `.css` et son `import`.
4. Retirer la page de la liste `ANCIEN_CSS` de `src/tailwind.test.ts` si elle y figure.
5. Vérifier visuellement (voir plus bas).

Une page qui garde son ancien CSS doit être dans `ANCIEN_CSS` et ne doit pas avoir de `@source`. Le test échoue si la liste et `tailwind.css` se contredisent.

## Composants `components/ui`

- `Page` : fond de page commun (remplace `.app-page`). Enveloppe chaque page.
- `Card` : panneau translucide (`as="section"` pour un bloc autonome).
- `Button` : `variant` (`primary`, `ghost`) et `size` (`sm`, `md`, `lg`). `type="button"` par défaut.
- `Input` : champ de saisie de la charte.
- `Kicker` : petit intitulé en capitales.
- `cn(...)` : concatène des classes. Il **ne résout pas les conflits** : `className="p-2"` sur un composant qui pose déjà `p-4` donne un résultat imprévisible. Ajouter une variante au composant plutôt que le surcharger.

## Couleurs

- Les jetons de couleur (`text-ink`, `bg-panel`, `text-accent`, `border-line`…) sont définis dans `@theme inline` de `src/tailwind.css` et pointent vers les variables `--app-*` de `src/theme.css`.
- Le thème sombre (`html.dark-theme`) change ces variables : **pas besoin de variantes `dark:`** pour la charte.
- Décision : la même couleur partout. Une couleur n'est différente que si elle code une donnée (par exemple un statut ou une valeur mesurée).

## Variantes `le-*`

- `le-1000`, `le-900`, `le-820`, `le-700`, `le-640`, `le-420`, `le-360` reprennent les seuils de l'ancien CSS (`max-width`, limite incluse).
- Elles doivent rester déclarées **par ordre décroissant** de N. Sinon un seuil plus large l'emporte sur un plus étroit. Le test le vérifie.

## Pièges

- **Bordures** : `border-solid` applique le style sur les quatre côtés. Pour une bordure sur un seul côté, écrire `border-0 border-t border-solid` ; `border` seul met 1 px partout.
- **Boutons et listes** : sans preflight, un `<button>` ou une `<ul>` garde le style du navigateur. Utiliser `Button` ou ajouter les classes nécessaires (`list-none`, `m-0`, `font-[inherit]`…).
- **`le-*` et `hover:`** : une classe `le-*` l'emporte sur `hover:`. Sur petit écran, le style `le-*` remplace donc le survol. Vérifier le rendu des deux.
- **Ancien CSS** : une règle de `.css` hors couche l'emporte sur les styles Tailwind. Un style Tailwind peut donc paraître sans effet dans une page qui importe encore son ancien CSS.

## Vérifier un changement de style

1. Capturer la page **avant** le changement (les deux thèmes, clair et sombre, et les largeurs concernées par les `le-*`).
2. Capturer la page **après** le changement, aux mêmes dimensions.
3. Comparer les **styles calculés** (`getComputedStyle`) des éléments clés : couleur, marge, taille, bordure. Une capture peut sembler identique alors qu'un style a changé.
4. Ne garder que les différences voulues.

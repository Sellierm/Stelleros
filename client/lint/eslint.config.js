// Configuration ESLint du client (réexportée par client/eslint.config.js).
//
// Pourquoi un dossier à part : typescript-eslint 8 lit le code avec l'API
// JavaScript de TypeScript, que TypeScript 7 (compilateur natif, celui du
// client) ne fournit plus. lint/ a donc son propre package.json, avec
// TypeScript 6.0 pour la seule lecture du code ; les types restent vérifiés par
// `tsc -b` (TypeScript 7). Quand typescript-eslint acceptera TypeScript 7,
// rapatrier ces dépendances dans client/package.json et supprimer lint/.
//
// Les imports ci-dessous se résolvent depuis ce fichier, donc dans
// lint/node_modules (`npm run lint:installer` depuis client/).
import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
  globalIgnores(["dist", "lint"]),
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    rules: {
      // Règle venue du React Compiler (que le client n'utilise pas) : elle
      // signale tout setState appelé dans un effet, donc le chargement des
      // données au montage (setLoading(true) puis fetch), motif voulu dans
      // toutes les pages.
      "react-hooks/set-state-in-effect": "off",
      // Les contextes exportent leur hook à côté du fournisseur : le
      // rechargement à chaud recharge alors la page entière pour ces deux
      // fichiers, ce qui suffit.
      "react-refresh/only-export-components": [
        "error",
        {
          allowConstantExport: true,
          allowCompoundComponents: true,
          allowExportNames: ["useAuth", "useSocket"],
        },
      ],
    },
  },
  {
    files: ["vite.config.ts", "eslint.config.js"],
    languageOptions: { globals: globals.node },
  },
]);

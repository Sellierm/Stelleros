import { describe, expect, it } from "vitest";
import { categoryKey } from "./phyto";

describe("categoryKey", () => {
  it("renvoie la clé des catégories connues", () => {
    expect(categoryKey("Herbicide")).toBe("herbicide");
    expect(categoryKey("Fongicide")).toBe("fongicide");
    expect(categoryKey("Insecticide")).toBe("insecticide");
    expect(categoryKey("Adjuvant")).toBe("adjuvant");
    expect(categoryKey("Biostimulant")).toBe("biostimulant");
    expect(categoryKey("Autre")).toBe("autre");
  });

  it("remplace les espaces par des tirets", () => {
    expect(categoryKey("Engrais foliaire")).toBe("engrais-foliaire");
    expect(categoryKey("engrais   foliaire")).toBe("engrais-foliaire");
  });

  it("ignore les majuscules et les accents", () => {
    expect(categoryKey("INSECTICIDE")).toBe("insecticide");
    expect(categoryKey("Fongicidé")).toBe("fongicide");
    expect(categoryKey("Engrais Foliaire")).toBe("engrais-foliaire");
  });

  it("garde une catégorie inconnue, en clé normalisée", () => {
    expect(categoryKey("Fertilisant")).toBe("fertilisant");
  });

  it("renvoie null sans catégorie", () => {
    expect(categoryKey(null)).toBeNull();
    expect(categoryKey(undefined)).toBeNull();
    expect(categoryKey("")).toBeNull();
    expect(categoryKey("   ")).toBeNull();
  });
});

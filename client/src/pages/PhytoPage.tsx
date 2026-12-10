import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import Nav from "../components/Nav";
import { useApiFetch } from "../hooks/useApiFetch";
import usePageMeta from "../hooks/usePageMeta";
import type {
  Application,
  ApplicationPayload,
  ApplicationProduct,
  Product,
  ProductPayload,
  RawApplication,
} from "../types/api";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { cn } from "../components/ui/cn";
import { Kicker } from "../components/ui/Kicker";
import { Page } from "../components/ui/Page";
import { categoryKey } from "../utils/phyto";

type ModalState =
  | { kind: "add-product" }
  | { kind: "edit-product"; product: Product }
  | { kind: "add-application" }
  | { kind: "edit-application"; application: Application };

type AlertState =
  | { type: "error"; title: string; message: string; onClose: () => void }
  | {
      type: "confirm";
      title: string;
      message: string;
      onConfirm: () => void;
      onCancel: () => void;
    };

interface DeleteContext {
  id: number;
  date: string;
  pending: boolean;
}

// Ligne en cours de saisie : les champs du formulaire renvoient des chaînes.
interface SelectedProduct {
  product_id: number | string;
  quantity_used: number | string | null;
}

const PRODUCT_CATEGORIES = [
  "Herbicide",
  "Fongicide",
  "Insecticide",
  "Adjuvant",
  "Biostimulant",
  "Engrais foliaire",
  "Autre",
];

const PRODUCT_UNITS = ["L", "kg", "g", "ml"];

// ── Styles ───────────────────────────────────────────────────────────────────

const panel = "flex min-h-0 w-1/2 flex-col le-900:min-h-[380px] le-900:w-full";
const panelHeader =
  "flex items-center justify-between gap-3 border-0 border-b border-solid border-line px-[18px] pt-4 pb-3";
const panelTitle = "m-0 text-[17px] tracking-[-0.02em] text-ink";
const panelSubtitle = "text-xs text-muted";
const headerActions = "flex gap-2";

const toolbar = "flex shrink-0 flex-wrap gap-2.5 px-4 pt-3.5 pb-0.5";
const toolbarField =
  "box-border min-h-11 rounded-[11px] border border-solid border-input-border bg-input py-[9px] font-[inherit] text-sm font-semibold text-ink transition-[border-color,box-shadow] duration-160 ease-in-out focus:border-accent focus:ring-3 focus:ring-accent/16 focus:outline-none";
const toolbarSearch = cn(
  toolbarField,
  "w-full min-w-0 flex-[1_1_220px] bg-search-icon pr-[11px] pl-10",
);
const toolbarSelect = cn(
  toolbarField,
  "w-auto min-w-[140px] flex-[0_1_180px] cursor-pointer px-[11px]",
);

const list = "flex flex-col gap-2 overflow-y-auto px-3.5 pt-3 pb-3.5";
const card =
  "rounded-[14px] border border-solid border-transparent bg-panel-soft px-3.5 py-3 transition-[background-color,border-color,transform] duration-160 ease-in-out";
const cardTop = "flex justify-between gap-3";
const cardTitle = "text-sm font-bold text-ink";
const metaRow = "mt-1.5 flex flex-wrap gap-2 text-xs text-muted";
const cardActions = "flex shrink-0 gap-1";
const iconBtn =
  "cursor-pointer rounded-lg border-0 bg-transparent px-1.5 py-1 text-[15px]";
const notes =
  "mt-2 border-0 border-t border-solid border-line pt-2 text-xs text-muted";
const empty = "p-6 text-[13px] text-muted";
const emptyCenter = cn(empty, "flex h-full items-center justify-center text-center");

const badge =
  "inline-flex items-center rounded-full px-[9px] py-[3px] text-[11px] font-bold";
const neutralBadge =
  "bg-[rgba(33,150,243,0.15)] text-[#0d47a1] dark:text-[#9ccaff]";
const BADGE_COLORS: Record<string, string> = {
  herbicide: "bg-[rgba(76,175,80,0.18)] text-[#1b5e20] dark:text-[#9be3a0]",
  fongicide: "bg-[rgba(255,152,0,0.18)] text-[#b85400] dark:text-[#ffc27a]",
  insecticide: "bg-[rgba(244,67,54,0.16)] text-[#b71c1c] dark:text-[#ff9b91]",
  adjuvant: neutralBadge,
  biostimulant: neutralBadge,
  "engrais-foliaire": neutralBadge,
  autre: neutralBadge,
};

const formLayout = "flex flex-col gap-3.5";
const formRow = "flex flex-col gap-1.5";
const formRow2 = "flex gap-3 le-900:flex-col";
const formLabel =
  "text-[10px] font-extrabold tracking-[0.14em] text-accent uppercase";
/** Champ de formulaire, sans largeur ni couleur de bordure (posées à part). */
const fieldBase =
  "box-border rounded-[11px] border border-solid bg-input px-[11px] py-[9px] font-[inherit] text-[13px] text-ink focus:border-accent focus:ring-3 focus:ring-accent/16 focus:outline-none";
const field = cn(fieldBase, "w-full border-input-border");
const formActions = "flex justify-end gap-2.5";

/** Corps des fenêtres de confirmation et d'erreur. */
const dialogBody = "p-5";
const dialogText = "mb-5 text-sm";
const dialogActions = "flex justify-end gap-2.5";

function fmtDate(value: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("fr-FR");
}

// Minuscules sans accents ; tolère les valeurs nulles venant de la base.
function normalizeSearch(value: string | null) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

// Catégorie inconnue de BADGE_COLORS : couleur neutre (et non aucune couleur).
// hasOwn évite de lire les propriétés héritées d'un objet (« constructor »…).
function categoryClass(category: string | null | undefined) {
  const key = categoryKey(category) ?? "";
  return cn(
    badge,
    Object.hasOwn(BADGE_COLORS, key) ? BADGE_COLORS[key] : neutralBadge,
  );
}

function hasProduct(
  product: ApplicationProduct | null,
): product is ApplicationProduct {
  return Boolean(product?.product_id);
}

function errorMessage(error: unknown, fallback: string) {
  return (error instanceof Error && error.message) || fallback;
}

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

function Modal({ title, onClose, children }: ModalProps) {
  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-[rgba(9,22,18,0.5)] p-5 backdrop-blur-[4px]"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-[560px] overflow-hidden rounded-card border border-solid border-panel-border bg-panel-solid text-ink shadow-[0_24px_64px_rgba(0,0,0,0.28)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-0 border-b border-solid border-line px-5 py-4 text-[15px] font-bold">
          <span>{title}</span>
          <button
            className="cursor-pointer rounded-lg border-0 bg-transparent px-2 py-1 text-lg text-muted hover:bg-accent-soft hover:text-ink"
            onClick={onClose}
          >
            ✕
          </button>
        </div>
        <div className="max-h-[calc(90vh-60px)] overflow-y-auto p-5">
          {children}
        </div>
      </div>
    </div>
  );
}

interface ProductFormProps {
  initial?: Product;
  onSubmit: (payload: ProductPayload) => void;
  onCancel: () => void;
}

function ProductForm({ initial, onSubmit, onCancel }: ProductFormProps) {
  const [form, setForm] = useState<ProductPayload>({
    name: initial?.name || "",
    category: initial?.category || PRODUCT_CATEGORIES[0],
    stock: initial?.stock ?? "",
    unit: initial?.unit || PRODUCT_UNITS[0],
    notes: initial?.notes || "",
  });

  const set =
    (key: keyof ProductPayload) =>
    (
      e: ChangeEvent<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      >,
    ) =>
      setForm((prev) => ({ ...prev, [key]: e.target.value }));

  return (
    <form
      className={formLayout}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(form);
      }}
    >
      <div className={formRow}>
        <label className={formLabel}>Nom du produit *</label>
        <input
          className={field}
          required
          value={form.name}
          onChange={set("name")}
          placeholder="ex: Atlantis WG"
        />
      </div>
      <div className={formRow2}>
        <div className={formRow}>
          <label className={formLabel}>Catégorie</label>
          <select
            className={field}
            value={form.category}
            onChange={set("category")}
          >
            {PRODUCT_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <div className={formRow}>
          <label className={formLabel}>Unité</label>
          <select
            className={field}
            value={form.unit}
            onChange={set("unit")}
          >
            {PRODUCT_UNITS.map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
        </div>
      </div>
      <div className={formRow2}>
        <div className={formRow}>
          <label className={formLabel}>Stock</label>
          <input
            className={field}
            type="number"
            min={0}
            step="0.01"
            value={form.stock}
            onChange={set("stock")}
            placeholder="0"
          />
        </div>
      </div>
      <div className={formRow}>
        <label className={formLabel}>Notes</label>
        <textarea
          className={cn(field, "resize-y")}
          rows={3}
          value={form.notes}
          onChange={set("notes")}
          placeholder="Observations, cultures concernées, précautions..."
        />
      </div>
      <div className={formActions}>
        <Button
          variant="ghost"
          size="sm"
          className="whitespace-nowrap"
          onClick={onCancel}
        >
          Annuler
        </Button>
        <Button type="submit" size="sm" className="whitespace-nowrap">
          Enregistrer
        </Button>
      </div>
    </form>
  );
}

interface ApplicationFormProps {
  initial?: Application;
  products: Product[];
  onSubmit: (payload: ApplicationPayload) => void;
  onCancel: () => void;
  onAlert: (title: string, message: string) => void;
}

function ApplicationForm({
  initial,
  products,
  onSubmit,
  onCancel,
  onAlert,
}: ApplicationFormProps) {
  const [date, setDate] = useState(
    initial?.date
      ? initial.date.split("T")[0]
      : new Date().toISOString().split("T")[0],
  );
  const [notes, setNotes] = useState(initial?.notes || "");
  const [selectedProducts, setSelectedProducts] = useState<SelectedProduct[]>(
    initial?.products.filter(hasProduct) ?? [],
  );
  const [errors, setErrors] = useState<Record<number, string>>({});

  const addProduct = () => {
    if (products.length > 0) {
      setSelectedProducts([
        ...selectedProducts,
        { product_id: products[0].id, quantity_used: "" },
      ]);
      setErrors({});
    }
  };

  const removeProduct = (index: number) => {
    setSelectedProducts(selectedProducts.filter((_, i) => i !== index));
    setErrors({});
  };

  const updateProduct = (
    index: number,
    field: keyof SelectedProduct,
    value: string,
  ) => {
    const updated = [...selectedProducts];
    updated[index] = { ...updated[index], [field]: value };
    setSelectedProducts(updated);
    setErrors({});
  };

  const validateProducts = () => {
    const newErrors: Record<number, string> = {};
    selectedProducts.forEach((sp, idx) => {
      if (!sp.quantity_used) return;
      const product = products.find(
        (p) => String(p.id) === String(sp.product_id),
      );
      const quantity = Number(sp.quantity_used);
      const availableStock = Number(product?.stock || 0);
      if (quantity > availableStock) {
        newErrors[idx] =
          `Stock insuffisant pour ${product?.name}. Disponible: ${availableStock} ${product?.unit}`;
      }
    });
    return newErrors;
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (selectedProducts.length === 0) {
      onAlert("Produits requis", "Ajoute au moins un produit");
      return;
    }
    const validationErrors = validateProducts();
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }
    onSubmit({
      date,
      notes,
      products: selectedProducts.map((p) => ({
        product_id: Number(p.product_id),
        quantity_used: p.quantity_used ? Number(p.quantity_used) : null,
      })),
    });
  };

  return (
    <form className={formLayout} onSubmit={handleSubmit}>
      <div className={formRow}>
        <label className={formLabel}>Date *</label>
        <input
          className={field}
          required
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>

      <div className={formRow}>
        <label className={formLabel}>Produits et doses *</label>
        <div className="mb-1 rounded-xl border border-solid border-line bg-panel-soft p-2.5">
          {selectedProducts.length === 0 ? (
            <div className="text-muted">Aucun produit sélectionné</div>
          ) : (
            selectedProducts.map((sp, idx) => {
              const product = products.find(
                (p) => String(p.id) === String(sp.product_id),
              );
              const hasError = errors[idx];
              return (
                <div
                  key={idx}
                  className={cn(idx < selectedProducts.length - 1 && "mb-2")}
                >
                  <div
                    className={cn(
                      "flex flex-wrap items-start gap-2",
                      hasError &&
                        "border-0 border-b-2 border-solid border-danger pb-2",
                    )}
                  >
                    <select
                      value={sp.product_id}
                      onChange={(e) =>
                        updateProduct(idx, "product_id", e.target.value)
                      }
                      className={cn(
                        fieldBase,
                        "w-auto min-w-[150px] flex-[1_1_auto] border-input-border",
                      )}
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      placeholder={`Qté (${product?.unit || "unit"})`}
                      min={0}
                      step="0.1"
                      value={sp.quantity_used ?? ""}
                      onChange={(e) =>
                        updateProduct(idx, "quantity_used", e.target.value)
                      }
                      className={cn(
                        fieldBase,
                        "w-auto flex-[0_1_120px]",
                        hasError
                          ? "border-danger ring-3 ring-danger/14"
                          : "border-input-border",
                      )}
                    />
                    <button
                      type="button"
                      className="shrink-0 cursor-pointer rounded-[10px] border-0 bg-danger/12 px-3 py-2 font-bold text-danger hover:bg-danger hover:text-white"
                      onClick={() => removeProduct(idx)}
                      aria-label="Retirer le produit"
                    >
                      ✕
                    </button>
                  </div>
                  {hasError && <div className="mt-1 text-xs font-semibold text-danger">{hasError}</div>}
                </div>
              );
            })
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="whitespace-nowrap"
          onClick={addProduct}
          disabled={products.length === 0}
        >
          + Ajouter un produit
        </Button>
      </div>

      <div className={formRow}>
        <label className={formLabel}>Notes</label>
        <textarea
          className={cn(field, "resize-y")}
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Notes sur l'intervention..."
        />
      </div>

      <div className={formActions}>
        <Button
          variant="ghost"
          size="sm"
          className="whitespace-nowrap"
          onClick={onCancel}
        >
          Annuler
        </Button>
        <Button type="submit" size="sm" className="whitespace-nowrap">
          Enregistrer
        </Button>
      </div>
    </form>
  );
}

export default function PhytoPage() {
  const apiFetch = useApiFetch();

  const [products, setProducts] = useState<Product[]>([]);
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [searchProducts, setSearchProducts] = useState("");
  const [searchApplications, setSearchApplications] = useState("");
  const [deleteContext, setDeleteContext] = useState<DeleteContext | null>(
    null,
  );
  const [sortProductsBy, setSortProductsBy] = useState("name");
  const [filterApplicationsYear, setFilterApplicationsYear] = useState("");
  const [alertContext, setAlertContext] = useState<AlertState | null>(null);
  const [exporting, setExporting] = useState(false);

  usePageMeta("Phyto", "/assets/icons8-champ-32.png");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [productsData, applicationsData] = await Promise.all([
        apiFetch<Product[]>("/api/phyto/products"),
        apiFetch<RawApplication[]>("/api/phyto/applications"),
      ]);
      setProducts(productsData);
      const normalizedApplications = (applicationsData || []).map(
        (app): Application => ({
          ...app,
          products: Array.isArray(app.products)
            ? app.products
            : typeof app.products === "string"
              ? JSON.parse(app.products)
              : [],
        }),
      );
      setApplications(normalizedApplications);
    } catch (error) {
      console.error("Erreur chargement phyto:", error);
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const stats = useMemo(() => {
    const lowStockCount = products.filter(
      (p) => Number(p.stock || 0) > 0 && Number(p.stock || 0) <= 5,
    ).length;
    return { lowStockCount };
  }, [products]);

  const showError = (title: string, message: string) => {
    setAlertContext({
      type: "error",
      title,
      message,
      onClose: () => setAlertContext(null),
    });
  };

  // ─── CRUD produits ───────────────────────────────────────────

  const createProduct = async (payload: ProductPayload) => {
    await apiFetch("/api/phyto/products", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    setModal(null);
    await loadData();
  };

  const updateProduct = async (id: number, payload: ProductPayload) => {
    await apiFetch(`/api/phyto/products/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    setModal(null);
    await loadData();
  };

  const deleteProduct = async (product: Product) => {
    setAlertContext({
      type: "confirm",
      title: "Supprimer le produit",
      message: `Supprimer le produit "${product.name}" et ses interventions associées ?`,
      onConfirm: async () => {
        await apiFetch(`/api/phyto/products/${product.id}`, {
          method: "DELETE",
        });
        await loadData();
        setAlertContext(null);
      },
      onCancel: () => setAlertContext(null),
    });
  };

  // ─── CRUD applications ───────────────────────────────────────

  const createApplication = async (payload: ApplicationPayload) => {
    try {
      await apiFetch("/api/phyto/applications", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setModal(null);
      await loadData();
    } catch (error) {
      setAlertContext({
        type: "error",
        title: "Erreur",
        message: errorMessage(
          error,
          "Erreur lors de la création de l'intervention",
        ),
        onClose: () => setAlertContext(null),
      });
    }
  };

  const updateApplication = async (id: number, payload: ApplicationPayload) => {
    try {
      await apiFetch(`/api/phyto/applications/${id}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      setModal(null);
      await loadData();
    } catch (error) {
      setAlertContext({
        type: "error",
        title: "Erreur",
        message: errorMessage(
          error,
          "Erreur lors de la mise à jour de l'intervention",
        ),
        onClose: () => setAlertContext(null),
      });
    }
  };

  const deleteApplication = async (application: Application) => {
    setDeleteContext({
      id: application.id,
      date: application.date,
      pending: true,
    });
  };

  const confirmDeleteApplication = async (restoreStock: boolean) => {
    if (!deleteContext) return;
    const { id } = deleteContext;
    try {
      await apiFetch(
        `/api/phyto/applications/${id}?restoreStock=${restoreStock}`,
        {
          method: "DELETE",
        },
      );
      setDeleteContext(null);
      await loadData();
    } catch (error) {
      setAlertContext({
        type: "error",
        title: "Erreur",
        message: errorMessage(error, "Erreur lors de la suppression"),
        onClose: () => {
          setAlertContext(null);
          setDeleteContext(null);
        },
      });
    }
  };

  // ─── Export CSV ──────────────────────────────────────────────

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const res = await fetch("/api/phyto/export", { credentials: "include" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      // Nom de fichier avec la date du jour
      const today = new Date().toISOString().split("T")[0];
      a.download = `phyto_interventions_${today}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (error) {
      setAlertContext({
        type: "error",
        title: "Erreur export",
        message: "Impossible de générer le fichier CSV.",
        onClose: () => setAlertContext(null),
      });
    } finally {
      setExporting(false);
    }
  };

  const handleExportProductsCsv = async () => {
    setExporting(true);
    try {
      const res = await fetch("/api/phyto/products/export", {
        credentials: "include",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const today = new Date().toISOString().split("T")[0];
      a.download = `phyto_produits_${today}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (error) {
      setAlertContext({
        type: "error",
        title: "Erreur export",
        message: "Impossible de générer le fichier CSV.",
        onClose: () => setAlertContext(null),
      });
    } finally {
      setExporting(false);
    }
  };

  // ─── Filtres / tri ───────────────────────────────────────────

  const filteredProducts = useMemo(() => {
    let filtered = products;
    const query = normalizeSearch(searchProducts.trim());
    if (query) {
      filtered = filtered.filter(
        (p) =>
          normalizeSearch(p.name).includes(query) ||
          normalizeSearch(p.category).includes(query) ||
          normalizeSearch(p.notes).includes(query),
      );
    }
    const sorted = [...filtered];
    if (sortProductsBy === "category") {
      sorted.sort((a, b) => {
        const catA = (a.category || "").toLowerCase();
        const catB = (b.category || "").toLowerCase();
        if (catA !== catB) return catA.localeCompare(catB);
        return (a.name || "").localeCompare(b.name || "");
      });
    } else {
      sorted.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    }
    return sorted;
  }, [products, searchProducts, sortProductsBy]);

  const availableYears = useMemo(() => {
    const years = new Set(
      applications.map((app) => new Date(app.date).getFullYear()),
    );
    return Array.from(years).sort((a, b) => b - a);
  }, [applications]);

  const filteredApplications = useMemo(() => {
    let filtered = applications;
    const query = normalizeSearch(searchApplications.trim());
    if (query) {
      filtered = filtered.filter((app) => {
        const productNames = app.products.map((p) => p?.product_name).join(" ");
        return (
          normalizeSearch(fmtDate(app.date)).includes(query) ||
          normalizeSearch(productNames).includes(query) ||
          normalizeSearch(app.notes).includes(query)
        );
      });
    }
    if (filterApplicationsYear) {
      filtered = filtered.filter(
        (app) =>
          new Date(app.date).getFullYear() === Number(filterApplicationsYear),
      );
    }
    return [...filtered].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
    );
  }, [applications, searchApplications, filterApplicationsYear]);

  // ─── Render ──────────────────────────────────────────────────

  return (
    <Page>
      <Nav />
      <div className="mx-auto box-border flex w-[min(1480px,100%)] flex-col gap-3.5 px-[clamp(14px,3vw,40px)] pt-[18px] pb-6">
        <div className="grid grid-cols-4 gap-3 le-900:grid-cols-2">
          <div className="flex flex-col gap-1 rounded-2xl border border-solid border-panel-border bg-panel px-4 py-3 shadow-panel-soft">
            <Kicker>Produits</Kicker>
            <strong className="text-2xl tracking-[-0.02em] text-ink">{products.length}</strong>
          </div>
          <div className="flex flex-col gap-1 rounded-2xl border border-solid border-panel-border bg-panel px-4 py-3 shadow-panel-soft">
            <Kicker>Alertes stock</Kicker>
            <strong className="text-2xl tracking-[-0.02em] text-ink">{stats.lowStockCount}</strong>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 gap-3.5 le-900:flex-col">
          {/* ── Produits ── */}
          <Card as="section" className={panel}>
            <div className={panelHeader}>
              <div>
                <h2 className={panelTitle}>Produits phyto</h2>
                <span className={panelSubtitle}>Stock et notes</span>
              </div>
              <div className={headerActions}>
                {!loading && products.length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="whitespace-nowrap"
                    onClick={handleExportProductsCsv}
                    disabled={exporting}
                    title="Exporter en CSV"
                  >
                    {exporting ? "Export…" : "⬇ CSV"}
                  </Button>
                )}
                <Button
                  size="sm"
                  className="whitespace-nowrap"
                  onClick={() => setModal({ kind: "add-product" })}
                >
                  + Produit
                </Button>
              </div>
            </div>

            {!loading && products.length > 0 && (
              <div className={toolbar}>
                <input
                  type="text"
                  className={toolbarSearch}
                  placeholder="Chercher un produit..."
                  value={searchProducts}
                  onChange={(e) => setSearchProducts(e.target.value)}
                />
                <select
                  className={toolbarSelect}
                  value={sortProductsBy}
                  onChange={(e) => setSortProductsBy(e.target.value)}
                >
                  <option value="name">Trier: Nom</option>
                  <option value="category">Trier: Catégorie</option>
                </select>
              </div>
            )}

            {loading ? (
              <div className={empty}>Chargement…</div>
            ) : products.length === 0 ? (
              <div className={empty}>Aucun produit enregistré.</div>
            ) : filteredProducts.length === 0 ? (
              <div className={empty}>
                Aucun produit ne correspond à la recherche.
              </div>
            ) : (
              <div className={list}>
                {filteredProducts.map((product) => {
                  const lowStock =
                    Number(product.stock || 0) > 0 &&
                    Number(product.stock || 0) <= 5;
                  return (
                    <article key={product.id} className={cn(card, "cursor-pointer hover:translate-x-[3px] hover:bg-accent-soft")}>
                      <div className={cardTop}>
                        <div>
                          <div className={cardTitle}>{product.name}</div>
                          {categoryKey(product.category) && (
                            <div className={metaRow}>
                              <span className={categoryClass(product.category)}>
                                {product.category}
                              </span>
                            </div>
                          )}
                        </div>
                        <div
                          className={cardActions}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            className={cn(iconBtn, "hover:bg-accent-soft")}
                            onClick={() =>
                              setModal({ kind: "edit-product", product })
                            }
                            title="Modifier"
                          >
                            ✏️
                          </button>
                          <button
                            className={cn(iconBtn, "hover:bg-danger/14")}
                            onClick={() => deleteProduct(product)}
                            title="Supprimer"
                          >
                            🗑️
                          </button>
                        </div>
                      </div>
                      <div className={metaRow}>
                        <span>
                          Stock: {product.stock || 0} {product.unit || ""}
                        </span>
                      </div>
                      {lowStock && (
                        <div className="mt-2.5 w-fit rounded-full bg-warning/16 px-2.5 py-1 text-[11px] font-bold text-warning">
                          Stock bas
                        </div>
                      )}
                      {product.notes && (
                        <div className={notes}>{product.notes}</div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </Card>

          {/* ── Interventions ── */}
          <Card as="section" className={panel}>
            <div className={panelHeader}>
              <div>
                <h2 className={panelTitle}>Interventions</h2>
                <span className={panelSubtitle}>
                  Historique de tous les traitements
                </span>
              </div>
              <div className={headerActions}>
                {/* ✅ Bouton export CSV */}
                {applications.length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="whitespace-nowrap"
                    onClick={handleExportCsv}
                    disabled={exporting}
                    title="Exporter en CSV"
                  >
                    {exporting ? "Export…" : "⬇ CSV"}
                  </Button>
                )}
                <Button
                  size="sm"
                  className="whitespace-nowrap"
                  onClick={() => setModal({ kind: "add-application" })}
                  disabled={products.length === 0}
                >
                  + Intervention
                </Button>
              </div>
            </div>

            {!loading && applications.length > 0 && (
              <div className={toolbar}>
                <input
                  type="text"
                  className={toolbarSearch}
                  placeholder="Chercher une intervention..."
                  value={searchApplications}
                  onChange={(e) => setSearchApplications(e.target.value)}
                />
                <select
                  className={toolbarSelect}
                  value={filterApplicationsYear}
                  onChange={(e) => setFilterApplicationsYear(e.target.value)}
                >
                  <option value="">Toutes les années</option>
                  {availableYears.map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {products.length === 0 ? (
              <div className={emptyCenter}>
                Ajoute d'abord un produit pour enregistrer une intervention.
              </div>
            ) : loading ? (
              <div className={empty}>Chargement…</div>
            ) : applications.length === 0 ? (
              <div className={emptyCenter}>
                Aucune intervention enregistrée.
              </div>
            ) : filteredApplications.length === 0 ? (
              <div className={emptyCenter}>
                Aucune intervention ne correspond à la recherche.
              </div>
            ) : (
              <div className={list}>
                {filteredApplications.map((application) => (
                  <article key={application.id} className={card}>
                    <div className={cardTop}>
                      <div>
                        <div className={cardTitle}>
                          {fmtDate(application.date)}
                        </div>
                        <div className={metaRow}>
                          {application.products
                            .filter(hasProduct)
                            .map((p, idx) => (
                              <span
                                key={idx}
                                className={cn(badge, neutralBadge)}
                              >
                                {p.product_name || "Produit supprimé"}
                              </span>
                            ))}
                        </div>
                      </div>
                      <div className={cardActions}>
                        <button
                          className={cn(iconBtn, "hover:bg-accent-soft")}
                          onClick={() =>
                            setModal({ kind: "edit-application", application })
                          }
                          title="Modifier"
                        >
                          ✏️
                        </button>
                        <button
                          className={cn(iconBtn, "hover:bg-danger/14")}
                          onClick={() => deleteApplication(application)}
                          title="Supprimer"
                        >
                          🗑️
                        </button>
                      </div>
                    </div>
                    {application.products.filter(hasProduct).map((p, idx) => (
                      <div key={idx} className={metaRow}>
                        <span>{p.product_name}</span>
                        {p.quantity_used != null && (
                          <span className="text-xs text-muted">
                            — {p.quantity_used}{" "}
                            {products.find((pr) => pr.id === p.product_id)
                              ?.unit || ""}
                          </span>
                        )}
                      </div>
                    ))}
                    {application.notes ? (
                      <div className={notes}>{application.notes}</div>
                    ) : null}
                  </article>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* ── Modals ── */}
      {deleteContext?.pending && (
        <Modal
          title="Supprimer l'intervention"
          onClose={() => setDeleteContext(null)}
        >
          <div className={dialogBody}>
            <p className={dialogText}>
              Voulez-vous rétablir le stock des produits utilisés dans
              l'intervention du <strong>{fmtDate(deleteContext.date)}</strong> ?
            </p>
            <div className={dialogActions}>
              <Button
                variant="ghost"
                size="sm"
                className="whitespace-nowrap"
                onClick={() => setDeleteContext(null)}
              >
                Annuler
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="whitespace-nowrap text-warning!"
                onClick={() => confirmDeleteApplication(false)}
              >
                Non, garder la déduction
              </Button>
              <Button
                size="sm"
                className="whitespace-nowrap"
                onClick={() => confirmDeleteApplication(true)}
              >
                Oui, rétablir le stock
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {modal?.kind === "add-product" && (
        <Modal title="Ajouter un produit phyto" onClose={() => setModal(null)}>
          <ProductForm
            onSubmit={createProduct}
            onCancel={() => setModal(null)}
          />
        </Modal>
      )}

      {modal?.kind === "edit-product" && (
        <Modal title="Modifier le produit" onClose={() => setModal(null)}>
          <ProductForm
            initial={modal.product}
            onSubmit={(payload) => updateProduct(modal.product.id, payload)}
            onCancel={() => setModal(null)}
          />
        </Modal>
      )}

      {modal?.kind === "add-application" && (
        <Modal title="Ajouter une intervention" onClose={() => setModal(null)}>
          <ApplicationForm
            products={products}
            onSubmit={createApplication}
            onCancel={() => setModal(null)}
            onAlert={showError}
          />
        </Modal>
      )}

      {modal?.kind === "edit-application" && (
        <Modal title="Modifier l'intervention" onClose={() => setModal(null)}>
          <ApplicationForm
            initial={modal.application}
            products={products}
            onSubmit={(payload) =>
              updateApplication(modal.application.id, payload)
            }
            onCancel={() => setModal(null)}
            onAlert={showError}
          />
        </Modal>
      )}

      {alertContext?.type === "error" && (
        <Modal
          title={alertContext.title || "Erreur"}
          onClose={alertContext.onClose}
        >
          <div className={cn(dialogBody, "text-center")}>
            <p className={dialogText}>
              {alertContext.message}
            </p>
            <Button
              size="sm"
              className="whitespace-nowrap"
              onClick={alertContext.onClose}
            >
              Fermer
            </Button>
          </div>
        </Modal>
      )}

      {alertContext?.type === "confirm" && (
        <Modal
          title={alertContext.title || "Confirmation"}
          onClose={alertContext.onCancel}
        >
          <div className={dialogBody}>
            <p className={dialogText}>
              {alertContext.message}
            </p>
            <div className={dialogActions}>
              <Button
                variant="ghost"
                size="sm"
                className="whitespace-nowrap"
                onClick={alertContext.onCancel}
              >
                Annuler
              </Button>
              <Button
                size="sm"
                className="whitespace-nowrap"
                onClick={alertContext.onConfirm}
              >
                Confirmer
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </Page>
  );
}

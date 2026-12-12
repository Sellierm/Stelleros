import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import Nav from "../components/Nav";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { cn } from "../components/ui/cn";
import { Input } from "../components/ui/Input";
import { inputClass } from "../components/ui/inputClass";
import { Kicker } from "../components/ui/Kicker";
import { Page } from "../components/ui/Page";
import { useApiFetch } from "../hooks/useApiFetch";
import usePageMeta from "../hooks/usePageMeta";
import type {
  TimesheetEntry,
  TimesheetHistoryItem,
  TimesheetPayload,
  TimesheetUser,
  TimesheetUsersResponse,
} from "../types/api";
import {
  afternoonMinutes,
  changeNote,
  changeTitle,
  dayMinutes,
  describeChange,
  emptyPayload,
  endsNextDay,
  entryToPayload,
  formatChangeTime,
  formatDayLabel,
  formatDuration,
  fillMonths,
  formatMonthLabel,
  formatMonthShort,
  groupStats,
  isoDate,
  monthKey,
  monthPeriod,
  morningMinutes,
  sumStats,
  validatePayload,
  yearKey,
  yearPeriod,
  type Period,
} from "../utils/timesheet";
import { StatCard } from "./TimesheetStats";
import * as ui from "./timesheetStyles";

type PresetKey =
  "month" | "last-month" | "year" | "last-year" | "all" | "custom";

const PRESETS: { key: PresetKey; label: string }[] = [
  { key: "month", label: "Ce mois" },
  { key: "last-month", label: "Mois dernier" },
  { key: "year", label: "Cette année" },
  { key: "last-year", label: "Année dernière" },
  { key: "all", label: "Tout" },
  { key: "custom", label: "Personnalisée" },
];

function presetPeriod(key: PresetKey, now = new Date()): Period {
  switch (key) {
    case "month":
      return monthPeriod(now);
    case "last-month":
      return monthPeriod(now, -1);
    case "year":
      return yearPeriod(now);
    case "last-year":
      return yearPeriod(now, -1);
    default:
      return { from: "", to: "" };
  }
}

function periodQuery(userId: string, period: Period) {
  const params = new URLSearchParams();
  if (userId) params.set("user", userId);
  if (period.from) params.set("from", period.from);
  if (period.to) params.set("to", period.to);
  const query = params.toString();
  return query ? `?${query}` : "";
}

// ── Styles propres à la page ─────────────────────────────────────────────────

const summaryCard =
  "flex flex-col gap-1 rounded-2xl border border-solid border-panel-border bg-panel px-4 py-3 shadow-panel-soft le-640:px-3 le-640:py-2.5";
const summaryValue =
  "text-2xl tracking-[-0.02em] text-ink tabular-nums le-640:text-[19px]";

/** Champ avec son intitulé au-dessus. */
const field = "flex min-w-0 flex-col gap-1.5";
const fieldLabel =
  "text-[10px] font-extrabold tracking-[0.14em] text-accent uppercase";
const select = cn(
  inputClass,
  "w-auto! min-w-[140px] flex-[0_1_200px] cursor-pointer",
);
/** Petit bouton texte des lignes du tableau (sans couleur ni survol). */
const iconBtn =
  "cursor-pointer rounded-lg border-0 bg-transparent px-1.5 py-1 font-[inherit] text-[13px] font-bold";
const iconBtnDefault = cn(iconBtn, "text-ink hover:bg-accent-soft");
const iconBtnDanger = cn(iconBtn, "text-danger hover:bg-danger/14");

function errorMessage(error: unknown, fallback: string) {
  return (error instanceof Error && error.message) || fallback;
}

function filenameFrom(disposition: string | null, fallback: string) {
  const match = /filename="([^"]+)"/.exec(disposition ?? "");
  return match?.[1] ?? fallback;
}

// ─── Formulaire de saisie ─────────────────────────────────────

interface HalfDayFieldsProps {
  label: string;
  prefix: "morning" | "afternoon";
  form: TimesheetPayload;
  minutes: number;
  onChange: (key: keyof TimesheetPayload, value: string | boolean) => void;
}

function HalfDayFields({
  label,
  prefix,
  form,
  minutes,
  onChange,
}: HalfDayFieldsProps) {
  const start = `${prefix}_start` as const;
  const end = `${prefix}_end` as const;
  const tasks = `${prefix}_tasks` as const;
  const double = `${prefix}_double` as const;
  const set =
    (key: keyof TimesheetPayload) =>
    (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(key, e.target.value);
  const hasValue = Boolean(
    form[start] || form[end] || form[tasks] || form[double],
  );
  const nextDay = prefix === "afternoon" && endsNextDay(form[start], form[end]);

  return (
    <fieldset className="m-0 flex flex-col gap-2.5 rounded-[14px] border border-solid border-line bg-panel-soft p-3">
      <legend className="flex items-baseline gap-2.5 px-1.5 py-0 text-[13px] font-bold text-ink">
        <span>{label}</span>
        <span className="text-xs text-muted tabular-nums">
          {formatDuration(minutes)}
          {form[double] && " (x2)"}
          {nextDay && " · fin le lendemain"}
        </span>
      </legend>
      <div className="flex items-end gap-2.5">
        <label className={cn(field, "flex-1")}>
          <span className={fieldLabel}>Début</span>
          <Input
            type="time"
            step={300}
            value={form[start]}
            onChange={set(start)}
          />
        </label>
        <label className={cn(field, "flex-1")}>
          <span className={fieldLabel}>Fin</span>
          <Input type="time" step={300} value={form[end]} onChange={set(end)} />
        </label>
        <label
          className={cn(
            field,
            "h-[38px] flex-[0_0_auto] cursor-pointer items-center text-[13px] font-bold text-ink",
          )}
          title="Les heures de la demi-journée comptent double"
        >
          <input
            className="m-0 size-[18px] cursor-pointer accent-accent"
            type="checkbox"
            checked={form[double]}
            onChange={(e) => onChange(double, e.target.checked)}
          />
          <span className={fieldLabel}>x2</span>
        </label>
        {hasValue && (
          <button
            type="button"
            className="h-[38px] shrink-0 cursor-pointer rounded-[10px] border-0 bg-accent-soft px-2.5 py-0 text-muted hover:bg-danger/12 hover:text-danger"
            title={`Vider ${label.toLowerCase()}`}
            onClick={() => {
              onChange(start, "");
              onChange(end, "");
              onChange(tasks, "");
              onChange(double, false);
            }}
          >
            ✕
          </button>
        )}
      </div>
      <label className={field}>
        <span className={fieldLabel}>Travaux effectués</span>
        <textarea
          className={cn(inputClass, "resize-y font-medium!")}
          rows={2}
          maxLength={1000}
          value={form[tasks]}
          onChange={set(tasks)}
          placeholder="ex : labour, déchaumage…"
        />
      </label>
    </fieldset>
  );
}

interface EntryFormProps {
  editing: TimesheetEntry | null;
  saving: boolean;
  error: string;
  onSubmit: (payload: TimesheetPayload) => void;
  onCancel: () => void;
}

function EntryForm({
  editing,
  saving,
  error,
  onSubmit,
  onCancel,
}: EntryFormProps) {
  const [form, setForm] = useState<TimesheetPayload>(() =>
    editing ? entryToPayload(editing) : emptyPayload(isoDate(new Date())),
  );
  const [localError, setLocalError] = useState("");

  const onChange = (key: keyof TimesheetPayload, value: string | boolean) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setLocalError("");
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const message = validatePayload(form);
    if (message) {
      setLocalError(message);
      return;
    }
    onSubmit(form);
  };

  const shownError = localError || error;

  return (
    <form
      className="flex flex-col gap-3.5 px-[18px] pt-4 pb-[18px]"
      onSubmit={submit}
    >
      <label className={field}>
        <span className={fieldLabel}>Date</span>
        <Input
          type="date"
          required
          value={form.date}
          onChange={(e) => onChange("date", e.target.value)}
        />
      </label>
      <HalfDayFields
        label="Matin"
        prefix="morning"
        form={form}
        minutes={morningMinutes(form)}
        onChange={onChange}
      />
      <HalfDayFields
        label="Après-midi"
        prefix="afternoon"
        form={form}
        minutes={afternoonMinutes(form)}
        onChange={onChange}
      />
      <div className="flex items-baseline justify-between rounded-xl bg-accent-soft px-3 py-2.5 text-[13px]">
        <span>Total de la journée</span>
        <strong className="text-xl tabular-nums">
          {formatDuration(dayMinutes(form))}
        </strong>
      </div>
      {shownError && (
        <div className={ui.error} role="alert">
          {shownError}
        </div>
      )}
      <div className="flex justify-end gap-2.5">
        {editing && (
          <Button variant="ghost" onClick={onCancel}>
            Annuler
          </Button>
        )}
        <Button type="submit" disabled={saving}>
          {saving
            ? "Enregistrement…"
            : editing
              ? "Mettre à jour"
              : "Enregistrer"}
        </Button>
      </div>
    </form>
  );
}

const yearLabel = (key: string) => key;

// ─── Page ─────────────────────────────────────────────────────

export default function TimesheetPage() {
  const apiFetch = useApiFetch();
  usePageMeta("Pointage", "/assets/icons8-champ-32.png");

  const [me, setMe] = useState("");
  const [canEdit, setCanEdit] = useState(false);
  const [users, setUsers] = useState<TimesheetUser[]>([]);
  const [viewedUser, setViewedUser] = useState("");
  const [preset, setPreset] = useState<PresetKey>("year");
  const [period, setPeriod] = useState<Period>(() => presetPeriod("year"));
  const [entries, setEntries] = useState<TimesheetEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [editing, setEditing] = useState<TimesheetEntry | null>(null);
  // Change à chaque enregistrement : remonte un formulaire vierge.
  const [formKey, setFormKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  // Historique des changements sur la période, chargé à l'ouverture.
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<TimesheetHistoryItem[] | null>(null);
  const [historyError, setHistoryError] = useState("");
  // Journées de chaque compte sur la période (tableau « Par personne »).
  const [allEntries, setAllEntries] = useState<
    { user: TimesheetUser; entries: TimesheetEntry[] }[]
  >([]);

  // Tout utilisateur connecté saisit et modifie les journées des comptes
  // ayant un pointage (la liste `users`).
  const editable = canEdit && users.some((u) => u.id === viewedUser);
  const viewedName = users.find((u) => u.id === (viewedUser || me))?.name ?? "";

  useEffect(() => {
    apiFetch<TimesheetUsersResponse>("/api/timesheet/users")
      .then((res) => {
        setMe(res.me);
        setCanEdit(res.canEdit);
        setUsers(res.users);
        setViewedUser(
          (current) =>
            current ||
            (res.users.some((u) => u.id === res.me)
              ? res.me
              : (res.users[0]?.id ?? "")),
        );
        if (res.users.length === 0) setLoading(false);
      })
      .catch((error) => {
        setLoadError(
          errorMessage(error, "Impossible de charger les utilisateurs"),
        );
        setLoading(false);
      });
  }, [apiFetch]);

  const loadEntries = useCallback(async () => {
    if (!viewedUser) return;
    setLoading(true);
    setLoadError("");
    try {
      const rows = await apiFetch<TimesheetEntry[]>(
        `/api/timesheet/entries${periodQuery(viewedUser, period)}`,
      );
      setEntries(rows);
    } catch (error) {
      setLoadError(errorMessage(error, "Impossible de charger les journées"));
    } finally {
      setLoading(false);
    }
  }, [apiFetch, viewedUser, period]);

  useEffect(() => {
    loadEntries();
  }, [loadEntries]);

  const sorted = useMemo(
    () => [...entries].sort((a, b) => b.date.localeCompare(a.date)),
    [entries],
  );

  const stats = useMemo(() => {
    const total = entries.reduce((sum, e) => sum + dayMinutes(e), 0);
    const days = entries.filter((e) => dayMinutes(e) > 0).length;
    return { total, days, average: days ? total / days : 0 };
  }, [entries]);

  const byMonth = useMemo(
    () => fillMonths(groupStats(entries, monthKey)),
    [entries],
  );
  const byYear = useMemo(() => groupStats(entries, yearKey), [entries]);

  // Recharge aussi après chaque saisie (entries change).
  useEffect(() => {
    if (users.length < 2) {
      setAllEntries([]);
      return;
    }
    let cancelled = false;
    Promise.all(
      users.map((user) =>
        apiFetch<TimesheetEntry[]>(
          `/api/timesheet/entries${periodQuery(user.id, period)}`,
        ).then((rows) => ({ user, entries: rows })),
      ),
    )
      .then((rows) => {
        if (!cancelled) setAllEntries(rows);
      })
      .catch(() => {
        if (!cancelled) setAllEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [apiFetch, users, period, entries]);

  // Recharge aussi après chaque saisie (entries change).
  useEffect(() => {
    if (!showHistory || !viewedUser) return;
    let cancelled = false;
    setHistoryError("");
    apiFetch<TimesheetHistoryItem[]>(
      `/api/timesheet/history${periodQuery(viewedUser, period)}`,
    )
      .then((rows) => {
        if (!cancelled) setHistory(rows);
      })
      .catch((error) => {
        if (cancelled) return;
        setHistory(null);
        setHistoryError(
          errorMessage(error, "Impossible de charger l'historique"),
        );
      });
    return () => {
      cancelled = true;
    };
  }, [apiFetch, showHistory, viewedUser, period, entries]);

  const byUser = useMemo(
    () =>
      allEntries.map(({ user, entries: rows }) => ({
        ...sumStats(groupStats(rows, () => user.id)),
        key: user.id,
      })),
    [allEntries],
  );
  const userName = useCallback(
    (id: string) => users.find((u) => u.id === id)?.name ?? id,
    [users],
  );
  const periodLabel =
    PRESETS.find((p) => p.key === preset)?.label.toLowerCase() ?? "";

  const choosePreset = (key: PresetKey) => {
    setPreset(key);
    if (key !== "custom") setPeriod(presetPeriod(key));
  };

  const resetForm = () => {
    setEditing(null);
    setSaveError("");
    setFormKey((k) => k + 1);
  };

  const save = async (payload: TimesheetPayload) => {
    setSaving(true);
    setSaveError("");
    try {
      await apiFetch(
        editing
          ? `/api/timesheet/entries/${editing.id}`
          : "/api/timesheet/entries",
        {
          method: editing ? "PUT" : "POST",
          // Création : journée du compte affiché (ignoré en modification).
          body: JSON.stringify({ ...payload, user_id: viewedUser }),
        },
      );
      resetForm();
      await loadEntries();
    } catch (error) {
      setSaveError(errorMessage(error, "Enregistrement impossible"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (entry: TimesheetEntry) => {
    setConfirmDelete(null);
    try {
      await apiFetch(`/api/timesheet/entries/${entry.id}`, {
        method: "DELETE",
      });
      if (editing?.id === entry.id) resetForm();
      await loadEntries();
    } catch (error) {
      setLoadError(errorMessage(error, "Suppression impossible"));
    }
  };

  const startEdit = (entry: TimesheetEntry) => {
    setEditing(entry);
    setSaveError("");
    setFormKey((k) => k + 1);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const exportExcel = async () => {
    setExporting(true);
    setExportError("");
    try {
      const res = await fetch(
        `/api/timesheet/export${periodQuery(viewedUser, period)}`,
        { credentials: "include" },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filenameFrom(
        res.headers.get("content-disposition"),
        "heures.xlsx",
      );
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      setExportError("Impossible de générer le fichier Excel.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <Page>
      <Nav />
      <div className="mx-auto box-border flex w-[min(1480px,100%)] flex-col gap-3.5 px-[clamp(14px,3vw,40px)] pt-[18px] pb-6">
        <div className="grid grid-cols-3 gap-3 le-640:gap-2">
          <div className={summaryCard}>
            <Kicker>Heures sur la période</Kicker>
            <strong className={summaryValue}>
              {formatDuration(stats.total)}
            </strong>
          </div>
          <div className={summaryCard}>
            <Kicker>Jours travaillés</Kicker>
            <strong className={summaryValue}>{stats.days}</strong>
          </div>
          <div className={summaryCard}>
            <Kicker>Moyenne par jour</Kicker>
            <strong className={summaryValue}>
              {formatDuration(stats.average)}
            </strong>
          </div>
        </div>

        <div
          className={cn(
            "grid items-start gap-3.5",
            canEdit
              ? "grid-cols-[minmax(300px,380px)_minmax(0,1fr)] le-900:grid-cols-[minmax(0,1fr)]"
              : "grid-cols-[minmax(0,1fr)]",
          )}
        >
          {canEdit && (
            <Card
              as="section"
              className={cn(ui.panel, "sticky top-3.5 le-900:static")}
            >
              <div className={ui.panelHeader}>
                <div>
                  <h2 className={ui.panelTitle}>
                    {editing
                      ? `Modifier le ${formatDayLabel(editing.date)}`
                      : "Nouvelle journée"}
                  </h2>
                  <span className={ui.subtitle}>
                    {viewedName
                      ? `Heures de ${viewedName}`
                      : "Horaires du matin et de l'après-midi"}
                  </span>
                </div>
              </div>
              {editable ? (
                <EntryForm
                  key={formKey}
                  editing={editing}
                  saving={saving}
                  error={saveError}
                  onSubmit={save}
                  onCancel={resetForm}
                />
              ) : (
                <div className={ui.empty}>Aucun compte avec pointage.</div>
              )}
            </Card>
          )}

          <Card as="section" className={ui.panel}>
            <div className={ui.panelHeader}>
              <div>
                <h2 className={ui.panelTitle}>Journées</h2>
                <span className={ui.subtitle}>
                  {viewedName ? `Heures de ${viewedName}` : "Historique"}
                </span>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  variant="ghost"
                  onClick={() => setShowHistory((v) => !v)}
                  disabled={!viewedUser}
                  aria-expanded={showHistory}
                  title="Qui a saisi, modifié ou supprimé les journées de la période"
                >
                  {showHistory ? "Masquer l'historique" : "Historique"}
                </Button>
                <Button
                  variant="ghost"
                  onClick={exportExcel}
                  disabled={exporting || !viewedUser}
                  title="Exporter la période en Excel"
                >
                  {exporting ? "Export…" : "⬇ Excel"}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5 px-4 pt-3.5 pb-0.5">
              {(users.length > 1 || !canEdit) && (
                <select
                  className={select}
                  value={viewedUser}
                  onChange={(e) => {
                    setViewedUser(e.target.value);
                    resetForm();
                    setConfirmDelete(null);
                  }}
                  aria-label="Utilisateur"
                >
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                      {u.id === me ? " (moi)" : ""}
                    </option>
                  ))}
                </select>
              )}
              <select
                className={select}
                value={preset}
                onChange={(e) => choosePreset(e.target.value as PresetKey)}
                aria-label="Période"
              >
                {PRESETS.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
              {preset === "custom" && (
                <div className="flex flex-[1_1_300px] items-center gap-2 text-muted">
                  <Input
                    className="min-w-0 flex-1"
                    type="date"
                    value={period.from}
                    max={period.to || undefined}
                    onChange={(e) =>
                      setPeriod((p) => ({ ...p, from: e.target.value }))
                    }
                    aria-label="Du"
                  />
                  <span>→</span>
                  <Input
                    className="min-w-0 flex-1"
                    type="date"
                    value={period.to}
                    min={period.from || undefined}
                    onChange={(e) =>
                      setPeriod((p) => ({ ...p, to: e.target.value }))
                    }
                    aria-label="Au"
                  />
                </div>
              )}
            </div>

            {(loadError || exportError) && (
              <div className={cn(ui.error, "mx-4 mt-3 mb-0")} role="alert">
                {loadError || exportError}
              </div>
            )}

            {loading ? (
              <div className={ui.empty}>Chargement…</div>
            ) : sorted.length === 0 ? (
              <div className={ui.empty}>Aucune journée sur cette période.</div>
            ) : (
              <div className={cn(ui.tableWrap, "px-3.5 pt-3 pb-3.5")}>
                <table className={ui.table}>
                  <thead className={ui.thead}>
                    <tr>
                      <th className={ui.thLeft} rowSpan={2}>
                        Date
                      </th>
                      <th className={ui.thGroup} colSpan={3}>
                        Matin
                      </th>
                      <th className={ui.thGroup} colSpan={3}>
                        Après-midi
                      </th>
                      <th className={ui.thLeft} rowSpan={2}>
                        Total
                      </th>
                      {editable && (
                        <th
                          className={ui.thLeft}
                          rowSpan={2}
                          aria-label="Actions"
                        />
                      )}
                    </tr>
                    <tr>
                      <th className={ui.thLeft}>Horaires</th>
                      <th className={ui.thLeft}>Durée</th>
                      <th className={ui.thLeft}>Travaux</th>
                      <th className={ui.thLeft}>Horaires</th>
                      <th className={ui.thLeft}>Durée</th>
                      <th className={ui.thLeft}>Travaux</th>
                    </tr>
                  </thead>
                  <tbody className={ui.tbody}>
                    {sorted.map((entry) => {
                      const morning = morningMinutes(entry);
                      const afternoon = afternoonMinutes(entry);
                      const note = changeNote(entry);
                      return (
                        <tr
                          key={entry.id}
                          className={cn(
                            ui.row,
                            editing?.id === entry.id
                              ? ui.rowActive
                              : ui.rowIdle,
                          )}
                        >
                          <td className={ui.tdDate}>
                            {formatDayLabel(entry.date)}
                            {note && (
                              <span className="mt-0.5 block text-[11px] font-normal whitespace-normal text-muted">
                                {note}
                              </span>
                            )}
                          </td>
                          <td data-label="Matin" className={ui.tdText}>
                            {morning
                              ? `${entry.morning_start} – ${entry.morning_end}`
                              : "—"}
                          </td>
                          <td data-label="Durée" className={ui.tdNum}>
                            {morning ? formatDuration(morning) : ""}
                            {morning && entry.morning_double ? " (x2)" : ""}
                          </td>
                          <td data-label="Travaux" className={ui.tdTasks}>
                            {entry.morning_tasks}
                          </td>
                          <td data-label="Après-midi" className={ui.tdText}>
                            {afternoon
                              ? `${entry.afternoon_start} – ${entry.afternoon_end}${
                                  endsNextDay(
                                    entry.afternoon_start,
                                    entry.afternoon_end,
                                  )
                                    ? " (+1 j)"
                                    : ""
                                }`
                              : "—"}
                          </td>
                          <td data-label="Durée" className={ui.tdNum}>
                            {afternoon ? formatDuration(afternoon) : ""}
                            {afternoon && entry.afternoon_double ? " (x2)" : ""}
                          </td>
                          <td data-label="Travaux" className={ui.tdTasks}>
                            {entry.afternoon_tasks}
                          </td>
                          <td data-label="Total" className={ui.tdTotal}>
                            {formatDuration(morning + afternoon)}
                          </td>
                          {editable && (
                            <td
                              className={cn(
                                ui.td,
                                "flex justify-end gap-1 le-640:absolute le-640:top-1.5 le-640:right-1.5",
                              )}
                            >
                              {confirmDelete === entry.id ? (
                                <>
                                  <button
                                    type="button"
                                    className={iconBtnDanger}
                                    onClick={() => remove(entry)}
                                  >
                                    Supprimer
                                  </button>
                                  <button
                                    type="button"
                                    className={iconBtnDefault}
                                    onClick={() => setConfirmDelete(null)}
                                  >
                                    Non
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    className={iconBtnDefault}
                                    title="Modifier"
                                    onClick={() => startEdit(entry)}
                                  >
                                    ✏️
                                  </button>
                                  <button
                                    type="button"
                                    className={iconBtnDanger}
                                    title="Supprimer"
                                    onClick={() => setConfirmDelete(entry.id)}
                                  >
                                    🗑️
                                  </button>
                                </>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className={ui.tfoot}>
                    <tr className={cn(ui.footRow, "le-640:justify-between")}>
                      <td className={ui.tfootTd} colSpan={7}>
                        Total
                      </td>
                      <td className={ui.tfootNum}>
                        {formatDuration(stats.total)}
                      </td>
                      {editable && <td className={ui.tfootTd} />}
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {showHistory && (
              <div className="border-0 border-t border-solid border-line px-[18px] pt-3.5 pb-[18px]">
                <h3 className="mx-0 mt-0 mb-2.5 text-sm text-ink">
                  Historique des changements
                </h3>
                {historyError ? (
                  <div className={ui.error} role="alert">
                    {historyError}
                  </div>
                ) : history === null ? (
                  <div className={ui.empty}>Chargement…</div>
                ) : history.length === 0 ? (
                  <div className={ui.empty}>
                    Aucun changement enregistré sur cette période.
                  </div>
                ) : (
                  <ol className="m-0 grid list-none gap-2.5 p-0">
                    {history.map((item) => (
                      <li
                        key={item.id}
                        className={cn(
                          "rounded-md border-0 border-l-3 border-solid bg-accent-soft px-3 py-2 text-[13px]",
                          item.action === "delete"
                            ? "border-danger"
                            : "border-accent",
                        )}
                      >
                        <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-ink">
                          <strong>{changeTitle(item)}</strong>
                          <time
                            className="text-xs text-muted tabular-nums"
                            dateTime={item.at}
                          >
                            {formatChangeTime(item.at)}
                          </time>
                        </div>
                        <ul className="mx-0 mt-1 mb-0 pl-[18px] text-muted [overflow-wrap:anywhere]">
                          {describeChange(item).map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )}
          </Card>
        </div>

        {!loading && (byMonth.length > 0 || byUser.length > 0) && (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(420px,100%),1fr))] items-start gap-3.5 le-640:grid-cols-[minmax(0,1fr)]">
            {byMonth.length > 0 && (
              <StatCard
                title="Par mois"
                subtitle={viewedName ? `Heures de ${viewedName}` : ""}
                column="Mois"
                rows={byMonth}
                label={formatMonthLabel}
                tick={formatMonthShort}
                halves
              />
            )}
            {byYear.length > 1 && (
              <StatCard
                title="Par année"
                subtitle={viewedName ? `Heures de ${viewedName}` : ""}
                column="Année"
                rows={byYear}
                label={yearLabel}
                halves
              />
            )}
            {byUser.length > 0 && (
              <StatCard
                title="Par personne"
                subtitle={`Période : ${periodLabel}`}
                column="Nom"
                rows={byUser}
                label={userName}
                horizontal
              />
            )}
          </div>
        )}
      </div>
    </Page>
  );
}

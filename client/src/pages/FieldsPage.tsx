import { useEffect, useRef, useState } from "react";
import Nav from "../components/Nav";
import { useSocket } from "../contexts/SocketContext";
import usePageMeta from "../hooks/usePageMeta";
import type {
  ConfigResponse,
  GpsPoint,
  LatestPositionsResponse,
  PositionsDatesResponse,
  PositionsHistoryResponse,
} from "../types/api";
import type {
  CoverageResult,
  CoverageTrack,
  CoverageWorkerRequest,
  CoverageWorkerResponse,
  FieldRings,
  LatLngPoint,
} from "../utils/coverageCalculator";
import { buildInfoWindowContent } from "../utils/gpsInfoWindow";
import { fieldInfoLines, parseKmlPlan } from "../utils/kmlPlan";
import type { PlanField } from "../utils/kmlPlan";
import { cn } from "../components/ui/cn";

type LatLngLiteral = google.maps.LatLngLiteral;
type AdvancedMarker = google.maps.marker.AdvancedMarkerElement;
type HistoryByDevice = Record<string, { path: LatLngPoint[]; last: GpsPoint }>;

const CROP_COLORS: Record<string, string> = {
  Blé: "rgb(255, 234, 0)",
  Betteraves: "rgb(165, 39, 20)",
  Colza: "rgb(156, 39, 176)",
  Herbe: "rgb(124, 179, 66)",
  Maïs: "rgb(9, 113, 56)",
  Pdt: "rgb(2, 136, 209)",
  "Seigle/Maïs": "rgb(26, 35, 126)",
  "N/A": "rgb(66, 66, 66)",
};

const YEARS = [2022, 2023, 2024, 2025, 2026, 2027];

// ── Styles ───────────────────────────────────────────────────────────────────
// Valeurs de l'ancien FieldsPage.css, à l'identique (la charte viendra au
// commit suivant). Les règles qui ne sont pas des classes React sont dans
// champs-hors-react.css.

const PAGE =
  "box-border flex h-screen min-h-0 flex-col overflow-x-hidden text-ink [background:radial-gradient(circle_at_12%_20%,rgba(182,231,193,0.32),transparent_30%),#edf4ef] dark:[background:#13231f]";
const MAP_CAP =
  "relative isolate min-h-0 flex-[1_1_auto] overflow-hidden bg-[#edf4ef] dark:bg-[#13231f] le-700:flex-[0_0_auto] le-700:overflow-visible";
const LAYOUT_BASE =
  "relative box-border grid h-full gap-0 p-0 transition-[grid-template-columns_280ms_ease] le-700:flex le-700:h-auto le-700:flex-col le-700:gap-3 le-700:p-3";
const layoutClass = (visible: boolean) =>
  cn(
    LAYOUT_BASE,
    visible
      ? "grid-cols-[160px_minmax(0,1fr)_240px] le-900:grid-cols-[145px_minmax(0,1fr)_210px]"
      : "grid-cols-[0_minmax(0,1fr)_0] le-900:grid-cols-[0_minmax(0,1fr)_0]",
  );
const MAP_COLUMN =
  "relative min-h-0 min-w-0 overflow-hidden le-700:order-1 le-700:h-[58vh] le-700:min-h-[350px]";

// Panneaux latéraux : base commune, puis état visible ou masqué (le mobile
// suit le même principe ; un même utilitaire n'est jamais posé deux fois).
const PANEL_BASE =
  "relative z-2 box-border h-full max-h-none self-stretch border-0 border-solid bg-[rgba(255,255,255,0.88)] p-3.5 backdrop-blur-[18px] transition-[opacity_220ms_ease,translate_280ms_ease] dark:bg-[rgba(21,39,34,0.88)] dark:border-[rgba(196,235,218,0.16)] le-700:transition-[opacity_220ms_ease,translate_280ms_ease,height_280ms_ease,margin_280ms_ease] ";
const PANEL_MOBILE_VISIBLE =
  "le-700:h-auto le-700:w-[calc(100%_-_24px)] le-700:m-3 le-700:rounded-[22px] le-700:border le-700:border-solid le-700:border-[rgba(255,255,255,0.72)] le-700:dark:border-[rgba(196,235,218,0.16)]";
const PANEL_MOBILE_HIDDEN =
  "le-700:h-0 le-700:w-0 le-700:min-h-0 le-700:m-0 le-700:p-0 le-700:border-0 le-700:translate-x-0 le-700:-translate-y-3";
const LEGEND_PANEL = cn(
  PANEL_BASE,
  "border-r border-[rgba(255,255,255,0.72)] le-700:order-2 le-700:grid le-700:grid-cols-[repeat(2,minmax(0,1fr))] le-700:gap-0.5 le-420:grid-cols-1",
);
const INFO_PANEL = cn(
  PANEL_BASE,
  "flex flex-col border-l border-[rgba(255,255,255,0.72)] [scrollbar-width:thin] le-700:order-3 le-700:grid le-700:grid-cols-[repeat(2,minmax(0,1fr))] le-700:gap-3 le-420:block",
);
const legendPanelClass = (visible: boolean) =>
  cn(
    LEGEND_PANEL,
    visible
      ? cn("overflow-y-auto", PANEL_MOBILE_VISIBLE)
      : cn("pointer-events-none overflow-hidden opacity-0 -translate-x-6", PANEL_MOBILE_HIDDEN),
  );
const infoPanelClass = (visible: boolean) =>
  cn(
    INFO_PANEL,
    visible
      ? cn("overflow-y-auto", PANEL_MOBILE_VISIBLE)
      : cn("pointer-events-none overflow-hidden opacity-0 translate-x-6", PANEL_MOBILE_HIDDEN),
  );

const H2_BASE =
  "m-0 flex items-center justify-between font-['Montserrat',sans-serif] text-[11px] font-extrabold tracking-[0.14em] text-ink uppercase";
const H2_LEGEND = cn(
  H2_BASE,
  "mb-3.5 le-700:col-span-full le-420:col-auto after:size-[7px] after:rounded-full after:bg-[#4cc58e] after:shadow-[0_0_0_5px_rgba(76,197,142,0.14)] after:content-['']",
);
const H2_INFO = cn(
  H2_BASE,
  "mb-2.5 after:content-['·'] after:text-[18px] after:font-normal after:tracking-normal after:text-[#1e8f72]",
);

// Chaque bloc de la colonne d'info (direct enfant de #infoPanel).
const INFO_BLOCK =
  "mb-[18px] border-0 border-b border-solid border-[rgba(23,49,42,0.1)] pb-3.5 last:mb-0 last:border-b-0 last:pb-0 dark:border-[rgba(196,235,218,0.12)] le-700:m-0 le-700:pb-3 le-700:last:pb-0 le-420:mb-3.5 le-420:last:mb-0";

const LEGEND_LIN =
  "my-0.5 flex min-h-[31px] cursor-pointer items-center gap-2.5 rounded-[10px] px-2 py-1 transition-[background_160ms_ease,translate_160ms_ease,opacity_160ms_ease] hover:translate-x-[3px] hover:bg-[rgba(30,143,114,0.1)] le-700:m-0";
const LEGEND_LIN_SELECTED = "translate-x-[3px] bg-[rgba(30,143,114,0.1)]";
const LEGEND_P = "m-0 p-0 text-[12px] font-semibold text-ink";
const PDT_INFO =
  "m-0 -mt-[2%] p-0 text-[10px] font-semibold italic text-muted";
const SWATCH =
  "box-border flex-[0_0_13px] size-[13px] rounded-full border-2 border-solid border-[rgba(255,255,255,0.85)] shadow-[0_0_0_1px_rgba(23,49,42,0.15)] dark:shadow-[0_0_0_1px_rgba(0,0,0,0.4)]";

const TOGGLE =
  "absolute top-3.5 left-1/2 le-700:top-3 z-3 -translate-x-1/2 cursor-pointer rounded-b-[10px] border border-solid border-[rgba(255,255,255,0.72)] bg-[rgba(255,255,255,0.9)] px-3.5 py-[9px] font-[inherit] text-[11px] font-bold text-ink shadow-[0_12px_30px_rgba(22,56,45,0.14)] hover:bg-[#1e8f72] hover:text-white focus-visible:bg-[#1e8f72] focus-visible:text-white dark:border-[rgba(196,235,218,0.22)] dark:bg-[#1f3a32] dark:text-[#e2f0e9] dark:shadow-[0_12px_30px_rgba(0,0,0,0.32)] dark:hover:bg-[#12614e] dark:focus-visible:bg-[#12614e] dark:hover:text-white dark:focus-visible:text-white";

const FILTERS =
  "absolute bottom-3.5 left-1/2 z-3 box-border flex w-[min(360px,calc(100%_-_24px))] min-w-[240px] -translate-x-1/2 gap-2 rounded-[14px] border border-solid border-[rgba(255,255,255,0.72)] bg-[rgba(255,255,255,0.78)] p-1.5 shadow-[0_12px_30px_rgba(22,56,45,0.14)] dark:border-[rgba(196,235,218,0.16)] dark:bg-[rgba(21,39,34,0.78)] dark:shadow-[0_12px_30px_rgba(0,0,0,0.32)] le-900:w-[min(310px,calc(100%_-_28px))] le-900:min-w-0 le-700:bottom-3 le-700:w-[calc(100%_-_32px)] le-700:p-[5px]";
const FILTER_SELECT =
  "min-w-0 flex-1 cursor-pointer rounded-[12px] border border-solid border-[rgba(255,255,255,0.72)] bg-[rgba(255,255,255,0.9)] py-[11px] pr-8 pl-[13px] font-[inherit] text-[12px] font-bold text-ink shadow-[0_12px_30px_rgba(22,56,45,0.14)] focus:border-[#1e8f72] focus:outline-3 focus:outline-solid focus:outline-[rgba(30,143,114,0.16)] dark:border-[rgba(196,235,218,0.16)] dark:bg-[rgba(15,29,25,0.88)] le-700:py-2.5";

const INFO_LIN =
  "my-1 flex min-h-[28px] w-full items-center justify-between gap-3";
const P_BASE = "m-0 text-[12px] leading-[1.45] [overflow-wrap:anywhere]";
const INFO_P = cn(P_BASE, "font-semibold text-ink");
const LABEL = cn(P_BASE, "font-normal text-muted");
const MUTED_P = cn(P_BASE, "font-medium text-muted!");
const ERROR_P = cn(
  "m-0 text-[11px] leading-[1.45] font-semibold text-[#b5443a]! [overflow-wrap:anywhere]",
);
const WARNING_P = cn(
  "m-0 text-[11px] leading-[1.45] font-semibold text-[#a66b20]! [overflow-wrap:anywhere]",
);
const INPUT =
  "box-border w-[72px] rounded-[9px] border border-solid border-[rgba(30,143,114,0.24)] bg-[rgba(255,255,255,0.7)] px-2 py-[7px] font-[inherit] text-right text-[16px] font-normal text-ink focus:border-[#1e8f72] focus:outline-3 focus:outline-solid focus:outline-[rgba(30,143,114,0.16)] dark:bg-[rgba(15,29,25,0.88)]";

const BTN_PRIMARY =
  "box-border w-full cursor-pointer rounded-[11px] border-0 bg-[#1e8f72] px-3.5 py-2.5 font-[inherit] text-[12px] font-bold text-white shadow-[0_8px_16px_rgba(30,143,114,0.22)] transition-[transform_160ms_ease,box-shadow_160ms_ease,background_160ms_ease] enabled:hover:-translate-y-px enabled:hover:bg-[#12614e] disabled:cursor-not-allowed disabled:opacity-[0.48]";

const TABLE =
  "mt-1.5 mb-0.5 w-full border-collapse text-[12px] text-ink [font-variant-numeric:tabular-nums]";
const TH =
  "p-0 pb-1 text-right font-semibold text-muted first:pr-2 first:text-left first:[overflow-wrap:anywhere]";
const TD =
  "border-0 border-t border-solid border-[rgba(30,143,114,0.14)] p-0 py-1 text-right first:pr-2 first:text-left first:[overflow-wrap:anywhere]";
const ROW_CLICKABLE =
  "cursor-pointer transition-[background_160ms_ease] hover:bg-[rgba(30,143,114,0.1)] focus-visible:bg-[rgba(30,143,114,0.1)] focus-visible:outline-none";
const ROW_SELECTED =
  "bg-[rgba(30,143,114,0.18)] font-semibold [&>td:first-child]:pl-1.5 [&>td:first-child]:shadow-[inset_3px_0_0_#1e8f72]";

const DEVICE_GRID = "grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2";
const DEVICE_BTN =
  "box-border min-w-0 cursor-pointer rounded-[11px] border-0 bg-[#215f52] px-2 py-2.5 font-[inherit] text-[11px] font-bold text-white shadow-[0_7px_14px_rgba(33,95,82,0.18)] transition-[transform_160ms_ease,box-shadow_160ms_ease,background_160ms_ease] hover:-translate-y-px hover:bg-[#12614e]";
const DEVICE_SPAN = "block overflow-hidden text-ellipsis whitespace-nowrap";
const DEVICE_SPEED = cn(DEVICE_SPAN, "text-[0.75em] opacity-80");
const DEVICE_SOURCE = cn(DEVICE_SPAN, "text-[0.7em] opacity-[0.65]");

// Date du jour (AAAA-MM-JJ) à l'heure de Paris, comme le serveur et gps_days.
// toISOString() donnerait la date UTC, fausse entre minuit et 1 h (2 h en été).
const PARIS_DATE_FORMAT = new Intl.DateTimeFormat("fr-CA", {
  timeZone: "Europe/Paris",
});
const todayParis = () => PARIS_DATE_FORMAT.format(new Date());

// Fréquence de rafraîchissement du panneau latéral en temps réel
const GPS_PANEL_REFRESH_MS = 1000;
// Détail par parcelle : en dessous (0,01 ha), simple passage en bordure.
const MIN_LISTED_COVERAGE_M2 = 100;

// Pour l'affichage seulement : écarte les points à moins d'environ 1 m du
// précédent (tracteur à l'arrêt, dérive GPS). Le calcul de surface garde tout.
const DISPLAY_MIN_STEP_DEG = 1e-5;
const simplifyDisplayPath = (path: LatLngPoint[]) => {
  const simplified: LatLngLiteral[] = [];
  let previous: LatLngLiteral | null = null;
  for (const { lat, lng } of path) {
    if (
      previous &&
      Math.abs(lat - previous.lat) < DISPLAY_MIN_STEP_DEG &&
      Math.abs(lng - previous.lng) < DISPLAY_MIN_STEP_DEG * 1.5
    ) {
      continue;
    }
    previous = { lat, lng };
    simplified.push(previous);
  }
  const last = path[path.length - 1];
  if (previous && (previous.lat !== last.lat || previous.lng !== last.lng)) {
    simplified.push({ lat: last.lat, lng: last.lng });
  }
  return simplified;
};

// Style des parcelles selon la sélection (clic sur une parcelle ou sur une
// culture de la légende) : quatre niveaux d'opacité.
const FIELD_STYLES = {
  // Rien de sélectionné.
  none: { fillOpacity: 0.5, strokeWeight: 1, zIndex: 1 },
  // Non sélectionnée, autre culture.
  other: { fillOpacity: 0.2, strokeWeight: 1, zIndex: 1 },
  // Non sélectionnée, même culture que la parcelle sélectionnée.
  sameCrop: { fillOpacity: 0.6, strokeWeight: 2, zIndex: 2 },
  // Parcelle cliquée, ou parcelles de la culture choisie dans la légende.
  selected: { fillOpacity: 0.85, strokeWeight: 3, zIndex: 3 },
};

interface FieldSelection {
  crop: string | null;
  // Indices des Placemark dans le plan KML (tous leurs polygones ensemble) :
  // une parcelle cliquée sur la carte, ou les contours regroupés d'une ligne
  // du détail de couverture. Vide si aucune parcelle n'est sélectionnée.
  fieldIds: number[];
}

const sameFieldIds = (a: number[], b: number[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

const getFieldOverlayStyle = (
  fieldId: number,
  culture: string,
  selection: FieldSelection,
) => {
  const { crop, fieldIds: selectedIds } = selection;
  let level: keyof typeof FIELD_STYLES = "other";
  if (crop === null && selectedIds.length === 0) level = "none";
  else if (
    selectedIds.length > 0 ? selectedIds.includes(fieldId) : culture === crop
  ) {
    level = "selected";
  } else if (crop !== null && culture === crop) level = "sameCrop";
  return { strokeOpacity: 1, ...FIELD_STYLES[level] };
};

export default function FieldsPage() {
  const socket = useSocket();
  const mapRef = useRef<HTMLDivElement>(null);
  const [year, setYear] = useState(new Date().getFullYear());
  const yearRef = useRef(year);
  const [selectedDate, setSelectedDate] = useState("");
  const selectedDateRef = useRef(selectedDate);
  const [availableDates, setAvailableDates] = useState<string[]>([]);

  // Synchronise yearRef.current with year
  useEffect(() => {
    yearRef.current = year;
  }, [year]);

  useEffect(() => {
    selectedDateRef.current = selectedDate;
  }, [selectedDate]);

  const [mapsKey, setMapsKey] = useState("");
  const [mapInfo, setMapInfo] = useState(["", ""]);
  const [totalHa, setTotalHa] = useState<string | null>(null);
  const [cropTotals, setCropTotals] = useState<Record<string, number>>({});
  const [selectedCrop, setSelectedCrop] = useState<string | null>(null);
  const [selectedFieldIds, setSelectedFieldIds] = useState<number[]>([]);
  const [gpsPositions, setGpsPositions] = useState<Record<string, GpsPoint>>(
    {},
  );
  const [showPdtInfo, setShowPdtInfo] = useState(false);
  const [arePanelsVisible, setArePanelsVisible] = useState(true);
  const [implementWidths, setImplementWidths] = useState<
    Record<string, CoverageTrack["widthM"]>
  >({});
  const [availableTrackDevices, setAvailableTrackDevices] = useState<string[]>(
    [],
  );
  const [coverageResult, setCoverageResult] = useState<CoverageResult | null>(
    null,
  );
  const [coverageError, setCoverageError] = useState("");
  const [calculatingCoverage, setCalculatingCoverage] = useState(false);

  const mapInstanceRef = useRef<google.maps.Map | null>(null);
  const gpsMarkersRef = useRef<AdvancedMarker[]>([]);
  const markerPositionsRef = useRef<Record<string, LatLngLiteral>>({});
  const gpsPolylinesRef = useRef<google.maps.Polyline[]>([]);
  const gpsSignaturesRef = useRef<Record<string, string>>({});
  const gpsPollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  const pendingGpsPositionsRef = useRef<Record<string, GpsPoint>>({});
  const activeDeviceIdRef = useRef<string | null>(null);
  const activeInfoWindowRef = useRef<google.maps.InfoWindow | null>(null);
  const markerByDeviceRef = useRef<Record<string, AdvancedMarker>>({});
  const infoWindowByDeviceRef = useRef<Record<string, google.maps.InfoWindow>>(
    {},
  );
  const fieldPolygonsRef = useRef<FieldRings[]>([]);
  const planFieldsRef = useRef<PlanField[]>([]);
  const fieldOverlaysRef = useRef<
    { overlay: google.maps.Polygon; culture: string; fieldId: number }[]
  >([]);
  const trackPointsByDeviceRef = useRef<Record<string, LatLngPoint[]>>({});
  const historyRequestIdRef = useRef(0);
  const coverageWorkerRef = useRef<Worker | null>(null);
  const historyCacheRef = useRef(new Map<string, HistoryByDevice>());

  const selectionRef = useRef<FieldSelection>({
    crop: selectedCrop,
    fieldIds: selectedFieldIds,
  });

  useEffect(() => {
    const selection = { crop: selectedCrop, fieldIds: selectedFieldIds };
    selectionRef.current = selection;
    fieldOverlaysRef.current.forEach(({ overlay, culture, fieldId }) => {
      overlay.setOptions(getFieldOverlayStyle(fieldId, culture, selection));
    });
  }, [selectedCrop, selectedFieldIds]);

  usePageMeta("Champs", "/assets/icons8-champ-32.png");

  useEffect(() => {
    fetch("/api/config", { credentials: "include" })
      .then((r) => r.json() as Promise<ConfigResponse>)
      .then((d) => setMapsKey(d.googleMapsApiKey ?? ""));
  }, []);

  useEffect(() => {
    fetch("/api/positions-dates", { credentials: "include" })
      .then((r) => r.json() as Promise<PositionsDatesResponse>)
      .then((data) => {
        if (!data.success || !Array.isArray(data.dates)) return;
        setAvailableDates(data.dates);
        const today = todayParis();
        const initialDate = data.dates.includes(today)
          ? today
          : data.dates[0] || "";
        setSelectedDate(initialDate);
        selectedDateRef.current = initialDate;
      })
      .catch((err) => console.error("Error loading GPS dates:", err));
  }, []);

  useEffect(() => {
    if (!socket) return;
    socket.on("getPlan", (src) => initGoogleMap(src));
    return () => {
      socket.off("getPlan");
    };
  }, [socket, mapsKey]);

  // ── WebSocket : mise à jour temps réel des positions GPS ──────────────────
  useEffect(() => {
    console.log("year:", year, "current:", new Date().getFullYear());
    const isCurrentYear = year === new Date().getFullYear();
    const isToday = selectedDate === todayParis();
    if (!socket) return;

    if (!isCurrentYear || !isToday) return;

    const handleLocationUpdate = (point: GpsPoint) => {
      const map = mapInstanceRef.current;
      if (!map) return;

      const deviceId = String(point.device_id);
      const lat = point.latitude;
      const lng = point.longitude;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

      // À 10 Hz, les points peuvent arriver dans le désordre : on ignore
      // ceux plus anciens que le dernier affiché pour ce device.
      const ts = Number(point.timestamp);
      const lastTs = Number(gpsSignaturesRef.current[deviceId]?.split("|")[0]);
      if (Number.isFinite(ts) && Number.isFinite(lastTs) && ts < lastTs) return;

      const newPos = { lat, lng };

      // Mettre à jour la signature pour éviter les re-rendus inutiles
      gpsSignaturesRef.current[deviceId] =
        String(point.timestamp) + "|" + lat + "|" + lng;

      markerPositionsRef.current[deviceId] = newPos;

      // Mettre à jour ou créer le marqueur
      if (markerByDeviceRef.current[deviceId]) {
        // Marqueur existant — juste déplacer
        markerByDeviceRef.current[deviceId].position = newPos;

        // Mettre à jour l'infoWindow si ouverte
        if (
          activeDeviceIdRef.current === deviceId &&
          infoWindowByDeviceRef.current[deviceId]
        ) {
          infoWindowByDeviceRef.current[deviceId].setContent(
            buildInfoWindowContent(deviceId, point),
          );
        }
      } else {
        // Nouveau marqueur
        createMarker(map, deviceId, newPos, point);
      }

      // Ajouter le point à la polyligne existante
      appendToPolyline(map, deviceId, newPos);

      // Le panneau latéral est rafraîchi par l'intervalle ci-dessous : à
      // 10 Hz (et en rafale au rattrapage), un rendu par point est inutile.
      pendingGpsPositionsRef.current[deviceId] = point;
    };

    const flushGpsPositions = () => {
      const pending = pendingGpsPositionsRef.current;
      if (Object.keys(pending).length === 0) return;
      pendingGpsPositionsRef.current = {};
      setGpsPositions((prev) => ({ ...prev, ...pending }));
    };

    socket.on("location_update", handleLocationUpdate);
    const flushInterval = setInterval(flushGpsPositions, GPS_PANEL_REFRESH_MS);
    return () => {
      socket.off("location_update", handleLocationUpdate);
      clearInterval(flushInterval);
      pendingGpsPositionsRef.current = {};
    };
  }, [socket, year, selectedDate]); // eslint-disable-line

  useEffect(() => {
    document.body.classList.add("body-overflow-hidden");
    return () => document.body.classList.remove("body-overflow-hidden");
  }, []);

  const changeYear = (y: number) => {
    setYear(y);
    yearRef.current = y; // Update synchronously!
    if (socket) socket.emit("askPlan", y);
    const yearDates = availableDates.filter((date) => date.startsWith(`${y}-`));
    const nextDate = yearDates.includes(selectedDateRef.current)
      ? selectedDateRef.current
      : yearDates[0] || "";
    changeDate(nextDate);
  };

  const changeDate = (date: string) => {
    setSelectedDate(date);
    selectedDateRef.current = date;
    cancelCoverage();
    setCoverageResult(null);
    setCoverageError("");
  };

  // Seul point de chargement de l'historique lors d'un changement de date.
  useEffect(() => {
    if (!selectedDate || !mapInstanceRef.current) return;
    void loadPositionHistory(mapInstanceRef.current, selectedDate);
  }, [selectedDate]);

  useEffect(() => {
    if (socket && mapsKey) socket.emit("askPlan", year);
  }, [socket, mapsKey]); // eslint-disable-line

  const getTrailColor = (deviceId: string) => {
    const palette = [
      "#ff6b00",
      "#1976d2",
      "#2e7d32",
      "#8e24aa",
      "#d81b60",
      "#00838f",
    ];
    const str = String(deviceId || "0");
    const hash = str.split("").reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    return palette[hash % palette.length];
  };

  // ── Polyligne : map par device pour pouvoir étendre en temps réel ─────────
  const polylinesMapRef = useRef<Record<string, google.maps.Polyline>>({});

  const appendToPolyline = (
    map: google.maps.Map,
    deviceId: string,
    newPos: LatLngLiteral,
  ) => {
    if (!polylinesMapRef.current[deviceId]) {
      const polyline = new google.maps.Polyline({
        path: [newPos],
        geodesic: false,
        strokeColor: getTrailColor(deviceId),
        strokeOpacity: 0.85,
        strokeWeight: 3,
        map,
      });
      polylinesMapRef.current[deviceId] = polyline;
      gpsPolylinesRef.current.push(polyline);
    } else {
      const path = polylinesMapRef.current[deviceId].getPath();
      path.push(new google.maps.LatLng(newPos.lat, newPos.lng));
    }
  };

  const fetchPositionHistory = async (
    date: string,
  ): Promise<HistoryByDevice | null> => {
    const cached = historyCacheRef.current.get(date);
    if (cached) return cached;

    const res = await fetch(
      `/api/positions-history?date=${encodeURIComponent(date)}`,
      { credentials: "include" },
    );
    const data = (await res.json()) as PositionsHistoryResponse;
    if (!data.success) return null;

    const historyByDevice: HistoryByDevice = {};
    for (const [deviceId, { track = [], last }] of Object.entries(
      data.positions || {},
    )) {
      const path = track
        .map(([lat, lng, t, accuracy, source]) => ({
          lat,
          lng,
          t,
          accuracy,
          source,
        }))
        .filter(
          (point) => Number.isFinite(point.lat) && Number.isFinite(point.lng),
        );
      if (path.length > 0) historyByDevice[deviceId] = { path, last };
    }

    // Les journées passées ne changent plus : on les garde en mémoire.
    if (date < todayParis()) {
      historyCacheRef.current.set(date, historyByDevice);
    }
    return historyByDevice;
  };

  // Réutilise le marqueur existant du tracteur plutôt que de le recréer.
  const placeMarker = (
    map: google.maps.Map,
    deviceId: string,
    position: LatLngLiteral,
    point: GpsPoint,
  ) => {
    const marker = markerByDeviceRef.current[deviceId];
    if (!marker) {
      createMarker(map, deviceId, position, point);
      return;
    }
    marker.position = position;
    marker.map = map;
    infoWindowByDeviceRef.current[deviceId]?.setContent(
      buildInfoWindowContent(deviceId, point),
    );
  };

  const removeMarkersExcept = (deviceIds: Set<string>) => {
    for (const [deviceId, marker] of Object.entries(
      markerByDeviceRef.current,
    )) {
      if (deviceIds.has(deviceId)) continue;
      marker.map = null;
      infoWindowByDeviceRef.current[deviceId]?.close();
      delete markerByDeviceRef.current[deviceId];
      delete infoWindowByDeviceRef.current[deviceId];
    }
    gpsMarkersRef.current = gpsMarkersRef.current.filter((marker) =>
      Object.values(markerByDeviceRef.current).includes(marker),
    );
  };

  const loadPositionHistory = async (
    map: google.maps.Map,
    date = selectedDateRef.current,
  ) => {
    if (!map || !date) return;

    const requestId = ++historyRequestIdRef.current;

    try {
      const historyByDevice = await fetchPositionHistory(date);
      if (requestId !== historyRequestIdRef.current) return;
      if (!historyByDevice || !map) return;

      // Vider les polylignes existantes
      gpsPolylinesRef.current.forEach((line) => line.setMap(null));
      gpsPolylinesRef.current = [];
      polylinesMapRef.current = {};

      trackPointsByDeviceRef.current = {};
      removeMarkersExcept(new Set(Object.keys(historyByDevice)));

      const historicalPositions: Record<string, GpsPoint> = {};
      for (const [deviceId, { path, last }] of Object.entries(
        historyByDevice,
      )) {
        trackPointsByDeviceRef.current[deviceId] = path;

        const lastPosition = {
          lat: path[path.length - 1].lat,
          lng: path[path.length - 1].lng,
        };
        historicalPositions[deviceId] = last;
        markerPositionsRef.current[deviceId] = lastPosition;
        placeMarker(map, deviceId, lastPosition, last);

        const polyline = new google.maps.Polyline({
          path: simplifyDisplayPath(path),
          geodesic: false,
          strokeColor: getTrailColor(deviceId),
          strokeOpacity: 0.85,
          strokeWeight: 3,
          map,
        });

        polylinesMapRef.current[deviceId] = polyline;
        gpsPolylinesRef.current.push(polyline);
      }
      setAvailableTrackDevices(Object.keys(trackPointsByDeviceRef.current));
      setGpsPositions((previous) => ({ ...previous, ...historicalPositions }));
    } catch (err) {
      if (requestId === historyRequestIdRef.current) {
        console.error("Error loading GPS history:", err);
      }
    }
  };

  const createMarker = (
    map: google.maps.Map,
    deviceId: string,
    position: LatLngLiteral,
    pos: GpsPoint,
  ) => {
    const tractorIcon = document.createElement("img");
    if (deviceId === "7724") tractorIcon.src = "/assets/tracteur_red.png";
    else if (deviceId === "6290") tractorIcon.src = "/assets/tracteur.png";
    else tractorIcon.src = "/assets/tracteur.png";
    tractorIcon.style.width = "40px";
    tractorIcon.style.height = "40px";
    tractorIcon.style.cursor = "pointer";

    const marker = new google.maps.marker.AdvancedMarkerElement({
      position,
      map,
      title: `Device: ${deviceId}`,
      content: tractorIcon,
    });

    const infoWindow = new google.maps.InfoWindow({
      content: buildInfoWindowContent(deviceId, pos),
    });

    marker.addListener("click", () => {
      if (activeInfoWindowRef.current) activeInfoWindowRef.current.close();
      infoWindow.open({ anchor: marker, map: marker.map });
      activeInfoWindowRef.current = infoWindow;
      activeDeviceIdRef.current = deviceId;
    });

    gpsMarkersRef.current.push(marker);
    markerByDeviceRef.current[deviceId] = marker;
    infoWindowByDeviceRef.current[deviceId] = infoWindow;
  };

  const loadGPSPositions = async (
    map: google.maps.Map,
    forceRefresh = false,
  ) => {
    try {
      if (yearRef.current !== new Date().getFullYear()) return false;

      const res = await fetch("/api/latest-positions", {
        credentials: "include",
      });
      const data = (await res.json()) as LatestPositionsResponse;

      // Double check in case year changed during fetch
      if (yearRef.current !== new Date().getFullYear()) return false;

      if (!data.success || !map) return false;

      const positions = data.positions || {};
      const nextSignatures: Record<string, string> = {};
      for (const deviceId in positions) {
        const pos = positions[deviceId];
        nextSignatures[deviceId] =
          String(pos.timestamp || "") +
          "|" +
          String(pos.latitude || "") +
          "|" +
          String(pos.longitude || "");
      }

      const prevKeys = Object.keys(gpsSignaturesRef.current);
      const nextKeys = Object.keys(nextSignatures);
      const hasChanges =
        prevKeys.length !== nextKeys.length ||
        nextKeys.some(
          (deviceId) =>
            gpsSignaturesRef.current[deviceId] !== nextSignatures[deviceId],
        );

      if (!hasChanges && !forceRefresh) return false;

      gpsSignaturesRef.current = nextSignatures;

      // Vider les anciens marqueurs
      activeInfoWindowRef.current?.close();
      gpsMarkersRef.current.forEach((m) => {
        m.map = null;
      });
      gpsMarkersRef.current = [];
      markerByDeviceRef.current = {};
      infoWindowByDeviceRef.current = {};

      const newGps: Record<string, GpsPoint> = {};
      for (const deviceId in positions) {
        const pos = positions[deviceId];
        const position = { lat: pos.latitude, lng: pos.longitude };
        markerPositionsRef.current[deviceId] = position;
        newGps[deviceId] = pos;
        createMarker(map, deviceId, position, pos);
      }

      // Restaurer l'infoWindow active si elle était ouverte
      const activeId = activeDeviceIdRef.current;
      if (
        activeId &&
        markerByDeviceRef.current[activeId] &&
        infoWindowByDeviceRef.current[activeId]
      ) {
        infoWindowByDeviceRef.current[activeId].open(
          map,
          markerByDeviceRef.current[activeId],
        );
        activeInfoWindowRef.current = infoWindowByDeviceRef.current[activeId];
      } else if (activeInfoWindowRef.current) {
        activeInfoWindowRef.current.close();
        activeInfoWindowRef.current = null;
        activeDeviceIdRef.current = null;
      }

      setGpsPositions(newGps);
      return true;
    } catch (err) {
      console.error("Error loading GPS positions:", err);
      return false;
    }
  };

  const initGoogleMap = (src: string | null) => {
    if (!mapsKey) return;

    const loadMap = () => {
      if (!mapRef.current) return;

      const map = new google.maps.Map(mapRef.current, {
        center: new google.maps.LatLng(50.39977, 3.040901),
        zoom: 14,
        mapTypeId: "satellite",
        streetViewControl: false,
        mapId: "FARM_GPS_MAP",
        tilt: 0,
      });
      mapInstanceRef.current = map;

      const loadKml = async () => {
        try {
          if (!src) throw new Error("No KML plan for this year");

          const response = await fetch(src);
          if (!response.ok) {
            throw new Error(`KML request failed with HTTP ${response.status}`);
          }

          const kmlText = await response.text();
          const { fields, totalHa, cropTotals, fieldPolygons } =
            parseKmlPlan(kmlText);

          fieldOverlaysRef.current.forEach(({ overlay }) =>
            overlay.setMap(null),
          );
          fieldOverlaysRef.current = [];
          // Les indices de parcelle changent avec le plan.
          selectionRef.current = { ...selectionRef.current, fieldIds: [] };
          setSelectedFieldIds([]);
          planFieldsRef.current = fields;

          for (const field of fields) {
            const { index: i, culture: cultureName } = field;
            for (const { outer: points, holes } of field.polygons) {
              const overlay = new google.maps.Polygon({
                paths: [points, ...holes],
                map,
                strokeColor: CROP_COLORS[cultureName] || "#ffffff",
                fillColor: CROP_COLORS[cultureName] || "#ffffff",
                clickable: true,
                ...getFieldOverlayStyle(i, cultureName, selectionRef.current),
              });
              overlay.addListener("click", () => {
                // Second clic sur la parcelle sélectionnée : désélection.
                if (sameFieldIds(selectionRef.current.fieldIds, [i])) {
                  clearFieldSelection();
                  return;
                }
                selectFields([i]);
              });
              fieldOverlaysRef.current.push({
                overlay,
                culture: cultureName,
                fieldId: i,
              });
            }
          }
          setTotalHa(totalHa.toFixed(2));
          setCropTotals(cropTotals);
          fieldPolygonsRef.current = fieldPolygons;
          if (fieldPolygons.length > 0) {
            const bounds = new google.maps.LatLngBounds();
            fieldPolygons.forEach(({ outer }) =>
              outer.forEach((point) => bounds.extend(point)),
            );
            map.fitBounds(bounds);
          }
        } catch (error) {
          console.error("Error loading KML layer:", error);
        }
      };

      void loadKml();

      // ── Chargement initial conditionné à l'année courante ──────────────
      const isCurrentYear = yearRef.current === new Date().getFullYear();
      if (isCurrentYear) {
        loadGPSPositions(map, true).then(() => {
          if (selectedDateRef.current) {
            loadPositionHistory(map, selectedDateRef.current);
          }
        });
      } else if (selectedDateRef.current) {
        loadPositionHistory(map, selectedDateRef.current);
      }

      // Polling de fallback toutes les 30s
      if (gpsPollIntervalRef.current) clearInterval(gpsPollIntervalRef.current);
      gpsPollIntervalRef.current = setInterval(async () => {
        // Ne rien faire si l'année sélectionnée n'est pas l'année courante
        if (
          yearRef.current !== new Date().getFullYear() ||
          selectedDateRef.current !== todayParis()
        )
          return;
        const changed = await loadGPSPositions(map);
        if (changed) loadPositionHistory(map);
      }, 30000);
    };

    if (window.google && window.google.maps) {
      loadMap();
    } else {
      const script = document.createElement("script");
      script.src = `https://maps.googleapis.com/maps/api/js?key=${mapsKey}&libraries=marker&callback=__farmMapsLoaded`;
      script.async = true;
      window.__farmMapsLoaded = () => loadMap();
      document.head.appendChild(script);
    }
  };

  useEffect(() => {
    return () => {
      if (gpsPollIntervalRef.current) clearInterval(gpsPollIntervalRef.current);
      gpsPolylinesRef.current.forEach((line) => line.setMap(null));
    };
  }, []);

  const centerOnDevice = (deviceId: string) => {
    if (mapInstanceRef.current && markerPositionsRef.current[deviceId]) {
      mapInstanceRef.current.setCenter(markerPositionsRef.current[deviceId]);
      const marker = markerByDeviceRef.current[deviceId];
      const infoWindow = infoWindowByDeviceRef.current[deviceId];
      if (marker && infoWindow) {
        if (activeInfoWindowRef.current) activeInfoWindowRef.current.close();
        infoWindow.open(mapInstanceRef.current, marker);
        activeInfoWindowRef.current = infoWindow;
        activeDeviceIdRef.current = deviceId;
      }
    }
  };

  const formatSpeed = (pos: GpsPoint) => {
    if (pos.speed == null) return null;
    return `${(pos.speed * 3.6).toFixed(1)} km/h`;
  };

  const getImplementWidth = (deviceId: string) =>
    implementWidths[deviceId] ?? 3;

  const setDeviceWidth = (deviceId: string, value: string) => {
    setImplementWidths((previous) => ({ ...previous, [deviceId]: value }));
  };

  const cancelCoverage = () => {
    if (!coverageWorkerRef.current) return;
    coverageWorkerRef.current.terminate();
    coverageWorkerRef.current = null;
    setCalculatingCoverage(false);
  };

  useEffect(() => cancelCoverage, []); // eslint-disable-line

  const calculateCoverage = () => {
    setCoverageError("");
    setCoverageResult(null);

    if (!fieldPolygonsRef.current.length) {
      setCoverageError("Aucun contour de champ chargé pour cette année");
      return;
    }
    if (!availableTrackDevices.length) {
      setCoverageError("Aucune trace GPS disponible pour cette date");
      return;
    }

    const tracksWithWidth = availableTrackDevices.map(
      (deviceId): CoverageTrack => ({
        deviceId,
        points: trackPointsByDeviceRef.current[deviceId],
        widthM: getImplementWidth(deviceId),
      }),
    );

    cancelCoverage();
    setCalculatingCoverage(true);
    const worker = new Worker(
      new URL("../utils/coverageWorker.ts", import.meta.url),
      { type: "module" },
    );
    coverageWorkerRef.current = worker;
    const finish = () => {
      worker.terminate();
      if (coverageWorkerRef.current === worker) {
        coverageWorkerRef.current = null;
      }
      setCalculatingCoverage(false);
    };
    worker.onmessage = ({ data }: MessageEvent<CoverageWorkerResponse>) => {
      if ("error" in data) setCoverageError(data.error);
      else setCoverageResult(data.result);
      finish();
    };
    worker.onerror = (event) => {
      setCoverageError(event.message || "Erreur de calcul");
      finish();
    };
    worker.postMessage({
      fieldPolygons: fieldPolygonsRef.current,
      tracks: tracksWithWidth,
    } satisfies CoverageWorkerRequest);
  };

  const clearFieldSelection = () => {
    setSelectedFieldIds([]);
    setSelectedCrop(null);
    setMapInfo(["", ""]);
  };

  // Met en avant des parcelles du plan (même rendu qu'un clic sur la carte) ;
  // la première donne les infos affichées et la culture.
  const selectFields = (fieldIds: number[]) => {
    const field = planFieldsRef.current.find(
      ({ index }) => index === fieldIds[0],
    );
    if (!field) return;
    setMapInfo(fieldInfoLines(field));
    setSelectedFieldIds(fieldIds);
    setSelectedCrop(field.culture !== "N/A" ? field.culture : null);
  };

  // Clic sur une ligne du détail de couverture : met la parcelle en avant et
  // déplace la carte si elle n'est pas entièrement visible.
  const toggleCoveredField = (fieldIds: number[]) => {
    if (fieldIds.length === 0) return;
    if (sameFieldIds(selectionRef.current.fieldIds, fieldIds)) {
      clearFieldSelection();
      return;
    }
    selectFields(fieldIds);
    const map = mapInstanceRef.current;
    if (!map) return;
    const bounds = new google.maps.LatLngBounds();
    fieldOverlaysRef.current.forEach(({ overlay, fieldId }) => {
      if (!fieldIds.includes(fieldId)) return;
      overlay
        .getPath()
        .forEach((point: google.maps.LatLng) => bounds.extend(point));
    });
    if (bounds.isEmpty()) return;
    const visible = map.getBounds();
    if (
      !visible?.contains(bounds.getNorthEast()) ||
      !visible.contains(bounds.getSouthWest())
    ) {
      map.panToBounds(bounds);
    }
  };

  const coveredFields = (coverageResult?.fields ?? []).filter(
    (field) => field.coveredM2 >= MIN_LISTED_COVERAGE_M2,
  );

  return (
    <div className={PAGE}>
      <Nav />
      <div id="mapCap" className={MAP_CAP}>
        <div className={layoutClass(arePanelsVisible)}>
          <div id="legend" className={legendPanelClass(arePanelsVisible)}>
            <h2 className={H2_LEGEND}>Légende</h2>
            {Object.entries(CROP_COLORS).map(([name, color]) => (
              <div
                className={cn(
                  LEGEND_LIN,
                  selectedCrop === name && LEGEND_LIN_SELECTED,
                  selectedCrop === name ? "font-bold" : "font-normal",
                  selectedCrop && selectedCrop !== name && "opacity-50",
                )}
                key={name}
                id={name === "Pdt" ? "pdt" : undefined}
                onMouseEnter={
                  name === "Pdt" ? () => setShowPdtInfo(true) : undefined
                }
                onMouseLeave={
                  name === "Pdt" ? () => setShowPdtInfo(false) : undefined
                }
                onClick={() => {
                  setSelectedFieldIds([]);
                  setSelectedCrop((prev) => (prev === name ? null : name));
                }}
              >
                <div className={SWATCH} style={{ backgroundColor: color }} />
                <p className={LEGEND_P}>{name === "Pdt" ? "Pdt*" : name}</p>
              </div>
            ))}
            {showPdtInfo && (
              <div className={LEGEND_LIN}>
                <p id="info" className={PDT_INFO}>
                  *Pdt: Pomme de terre
                </p>
              </div>
            )}
          </div>

          <div className={MAP_COLUMN}>
            <div id="map" ref={mapRef} />
            <div className={FILTERS}>
              <select
                id="year"
                className={FILTER_SELECT}
                value={year}
                onChange={(e) => changeYear(parseInt(e.target.value))}
              >
                {YEARS.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <select
                id="gps-date"
                className={FILTER_SELECT}
                value={selectedDate}
                onChange={(e) => changeDate(e.target.value)}
                disabled={
                  !availableDates.filter((date) => date.startsWith(`${year}-`))
                    .length
                }
              >
                {!availableDates.filter((date) => date.startsWith(`${year}-`))
                  .length && <option value="">Aucune trace</option>}
                {availableDates
                  .filter((date) => date.startsWith(`${year}-`))
                  .map((date) => (
                    <option key={date} value={date}>
                      {date}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <button
            className={TOGGLE}
            type="button"
            aria-label={
              arePanelsVisible
                ? "Masquer les panneaux"
                : "Afficher les panneaux"
            }
            aria-expanded={arePanelsVisible}
            onClick={() => setArePanelsVisible((visible) => !visible)}
          >
            {arePanelsVisible
              ? "⟨ Masquer les panneaux ⟩"
              : "⟨ Afficher les panneaux ⟩"}
          </button>

          <div id="infoPanel" className={infoPanelClass(arePanelsVisible)}>
            <div id="capture" className={INFO_BLOCK}>
              <h2 className={H2_INFO}>Info</h2>
              <div className={INFO_LIN}>
                <p className={INFO_P}>{mapInfo[0]}</p>
              </div>
              <div className={INFO_LIN}>
                <p className={INFO_P}>{mapInfo[1]}</p>
              </div>
            </div>
            <div id="newCapture" className={INFO_BLOCK}>
              <h2 className={H2_INFO}>Données</h2>
              <div className={INFO_LIN}>
                <p className={INFO_P}>
                  Total (Ha) : {totalHa !== null ? totalHa : ""}
                </p>
              </div>
              {selectedCrop && (
                <div className={INFO_LIN}>
                  <p className={INFO_P}>
                    {selectedCrop} (Ha) :{" "}
                    {cropTotals[selectedCrop]
                      ? cropTotals[selectedCrop].toFixed(2)
                      : "0.00"}
                  </p>
                </div>
              )}
            </div>
            <div id="coverageCalc" className={cn(INFO_BLOCK, "le-700:col-span-full")}>
              <h2 className={H2_INFO}>Surface couverte</h2>
              {availableTrackDevices.length === 0 ? (
                <div className={INFO_LIN}>
                  <p className={MUTED_P}>Aucune trace pour cette date</p>
                </div>
              ) : (
                availableTrackDevices.map((deviceId) => (
                  <div className={INFO_LIN} key={deviceId}>
                    <label htmlFor={`width-${deviceId}`} className={LABEL}>
                      Largeur {deviceId} (m)
                    </label>
                    <input
                      id={`width-${deviceId}`}
                      className={INPUT}
                      type="number"
                      min="0.1"
                      max="30"
                      step="0.1"
                      value={getImplementWidth(deviceId)}
                      onChange={(event) =>
                        setDeviceWidth(deviceId, event.target.value)
                      }
                    />
                  </div>
                ))
              )}
              <div className={INFO_LIN}>
                <button
                  className={BTN_PRIMARY}
                  onClick={calculateCoverage}
                  disabled={
                    calculatingCoverage || availableTrackDevices.length === 0
                  }
                >
                  {calculatingCoverage ? "Calcul..." : "Calculer"}
                </button>
              </div>
              {coverageError && (
                <div className={INFO_LIN}>
                  <p className={ERROR_P}>{coverageError}</p>
                </div>
              )}
              {coverageResult?.warnings.map((warning) => (
                <div className={INFO_LIN} key={warning}>
                  <p className={WARNING_P}>{warning}</p>
                </div>
              ))}
              {coverageResult && (
                <div className={INFO_LIN}>
                  <p className={INFO_P}>
                    {coverageResult.totalAreaHa.toFixed(2)} Ha couverts
                  </p>
                </div>
              )}
              {coveredFields.length > 0 && (
                <table className={TABLE}>
                  <thead>
                    <tr>
                      <th scope="col" className={TH}>
                        Parcelle
                      </th>
                      <th scope="col" className={TH}>
                        Ha
                      </th>
                      <th scope="col" className={TH}>
                        % parcelle
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {coveredFields.map(
                      ({ name, areaM2, coveredM2, fieldIds }) => {
                        const clickable = fieldIds.length > 0;
                        const selected = fieldIds.some((id) =>
                          selectedFieldIds.includes(id),
                        );
                        return (
                          <tr
                            key={name}
                            className={cn(
                              clickable && ROW_CLICKABLE,
                              selected && ROW_SELECTED,
                            )}
                            tabIndex={clickable ? 0 : undefined}
                            title={
                              clickable
                                ? "Mettre la parcelle en avant sur la carte"
                                : undefined
                            }
                            onClick={() => toggleCoveredField(fieldIds)}
                            onKeyDown={(event) => {
                              if (event.key !== "Enter" && event.key !== " ") {
                                return;
                              }
                              event.preventDefault();
                              toggleCoveredField(fieldIds);
                            }}
                          >
                            <td className={TD}>{name}</td>
                            <td className={TD}>
                              {(coveredM2 / 10000).toFixed(2)}
                            </td>
                            <td className={TD}>
                              {areaM2 > 0
                                ? Math.min(
                                    100,
                                    Math.round((100 * coveredM2) / areaM2),
                                  )
                                : "–"}
                            </td>
                          </tr>
                        );
                      },
                    )}
                  </tbody>
                </table>
              )}
            </div>
            <div id="gpsDevices" className={cn(INFO_BLOCK, "le-700:col-span-full")}>
              <h2 className={H2_INFO}>GPS</h2>
              <div id="deviceButtons" className={DEVICE_GRID}>
                {Object.keys(gpsPositions).map((id) => {
                  const pos = gpsPositions[id];
                  const speed = formatSpeed(pos);
                  return (
                    <button
                      key={id}
                      className={DEVICE_BTN}
                      onClick={() => centerOnDevice(id)}
                      title={speed ? `Vitesse: ${speed}` : ""}
                    >
                      📍 {id}
                      {speed && <span className={DEVICE_SPEED}>{speed}</span>}
                      {pos.source && (
                        <span className={DEVICE_SOURCE}>{pos.source}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

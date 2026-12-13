import {
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { Chart, ChartConfiguration } from "chart.js";
import Nav from "../components/Nav";
import { useSocket } from "../contexts/SocketContext";
import usePageMeta from "../hooks/usePageMeta";
import type { DayWindow, SencropRawRow, WeatherSummary } from "../types/api";
import { cn } from "../components/ui/cn";

// Les créneaux sans mesure restent à undefined (trou dans la courbe).
type ChartValues = (number | undefined)[];
type SencropChartConfig = ChartConfiguration<
  "line" | "bar",
  ChartValues,
  string
>;
type SencropChart = Chart<"line" | "bar", ChartValues, string>;

// ── Styles ───────────────────────────────────────────────────────────────────
// Couleurs de la charte (theme.css) : le thème sombre suit tout seul.

/** Panneau translucide (graphiques, paramètres, dates). */
const panel =
  "box-border rounded-[22px] border border-solid border-panel-border bg-panel shadow-panel backdrop-blur-[16px]";

/** Intitulé en capitales. */
const kicker =
  "text-[10px] font-extrabold tracking-[0.16em] text-accent uppercase";

/** Pastille d'icône verte. */
const iconBadge = "grid place-items-center bg-accent-soft text-accent";

const summaryCard =
  "flex min-w-0 items-center gap-[11px] rounded-2xl border border-solid border-panel-border bg-panel-soft px-2.5 py-[7px] shadow-panel-soft";
const summaryLabel = "block truncate text-[10px] font-bold text-muted";
const summaryValue = "mt-[3px] block text-[15px] text-ink";

/**
 * Applique les couleurs du thème courant (variables CSS de theme.css) au titre,
 * à la légende et aux axes d'un graphique, puis le redessine.
 */
function applyChartTheme(chart: SencropChart) {
  const css = getComputedStyle(document.documentElement);
  const ink = css.getPropertyValue("--app-ink").trim();
  const muted = css.getPropertyValue("--app-muted").trim();
  const line = css.getPropertyValue("--app-line").trim();
  const { plugins, scales } = chart.options;
  if (plugins?.title) plugins.title.color = ink;
  if (plugins?.legend?.labels) plugins.legend.labels.color = muted;
  for (const scale of Object.values(scales ?? {})) {
    if (!scale) continue;
    if (scale.ticks) scale.ticks.color = muted;
    if (scale.grid) scale.grid.color = line;
  }
  chart.update("none");
}

/** Chart.js fixe la taille du canevas en style en ligne : !important. */
const chartCanvas = "h-full! w-full!";

const controlLabel = "mb-[3px] block";
const controlText = "m-0 text-[11px] font-bold text-muted";

/** Listes déroulantes et champs date. */
const field = cn(
  "box-border w-full cursor-pointer rounded-[11px] border border-solid border-input-border bg-input px-[9px] py-[7px]",
  "text-left font-[inherit] text-[12px] font-bold text-ink",
  "transition-[border-color,box-shadow] duration-160",
  "focus:border-accent focus:ring-3 focus:ring-accent/16 focus:outline-none",
  "[&::-webkit-date-and-time-value]:m-0 [&::-webkit-date-and-time-value]:text-left",
);

function toDateInputValue(date: Date) {
  const local = new Date(date);
  local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
  return local.toJSON().slice(0, 10);
}

const today = toDateInputValue(new Date());

// [début, fin[ en minuits locaux couvrant `days` jours jusqu'à `value` inclus.
function localDayWindow(value: string, days: number): DayWindow {
  const start = new Date(`${value}T00:00:00`);
  start.setDate(start.getDate() - (days - 1));
  const end = new Date(`${value}T00:00:00`);
  end.setDate(end.getDate() + 1);
  return [start.toISOString(), end.toISOString()];
}

function formatShortDate(value: string) {
  const [, month, day] = value.split("-");
  return `${day}/${month}`;
}

export default function SencropPage() {
  const socket = useSocket();
  const chart1Ref = useRef<HTMLCanvasElement>(null);
  const chart2Ref = useRef<HTMLCanvasElement>(null);
  const chartInst1 = useRef<SencropChart | null>(null);
  const chartInst2 = useRef<SencropChart | null>(null);
  const day1Ref = useRef(today);
  const day2Ref = useRef(today);
  const summaryRequestRef = useRef(0);

  const [loading1, setLoading1] = useState(false);
  const [loading2, setLoading2] = useState(false);
  const [weatherSummary, setWeatherSummary] = useState<WeatherSummary | null>(
    null,
  );

  usePageMeta(
    "Sencrop",
    "/assets/icons8-weather-station-wind-windows-10-32.png",
  );

  // Controls
  const [day1, setDay1] = useState(today);
  const [data1, setData1] = useState("TEMPERATURE");
  const [freq1, setFreq1] = useState("HOUR");

  const [day2, setDay2] = useState(today);
  const [data2, setData2] = useState("WIND_SPEED");
  const [freq2, setFreq2] = useState("HOUR");

  useEffect(() => {
    day1Ref.current = day1;
  }, [day1]);

  useEffect(() => {
    day2Ref.current = day2;
  }, [day2]);

  // ── Emit functions ──────────────────────────────────────────────────────────

  const emitR = (d = day1, dt = data1, f = freq1) => {
    if (!socket) return;
    setLoading1(true);
    if (chartInst1.current) {
      chartInst1.current.destroy();
      chartInst1.current = null;
    }

    const askedDay = new Date(d);
    askedDay.setHours(0);
    askedDay.setDate(askedDay.getDate() + 1);

    let measures = dt;
    if (f === "HOUR") {
      if (dt === "TEMPERATURE") measures += ",TEMPERATURE_MIN,TEMPERATURE_MAX";
      socket.emit("askDataR1", askedDay.toISOString(), measures);
    } else {
      socket.emit("askDataR2", askedDay.toISOString(), measures);
    }
  };

  const emitW = (d = day2, dt = data2, f = freq2) => {
    if (!socket) return;
    setLoading2(true);
    if (chartInst2.current) {
      chartInst2.current.destroy();
      chartInst2.current = null;
    }

    const askedDay = new Date(d);
    askedDay.setHours(0);
    askedDay.setDate(askedDay.getDate() + 1);

    if (f === "HOUR") socket.emit("askDataW1", askedDay.toISOString(), dt);
    else socket.emit("askDataW2", askedDay.toISOString(), dt);
  };

  // Pluie : 7 jours jusqu'à la date Raincrop incluse. Température : moyenne
  // de la date Raincrop. Vent : moyenne de la date Windcrop.
  const emitWeatherSummary = (rainDay = day1, windDay = day2) => {
    if (!socket) return;
    summaryRequestRef.current += 1;
    setWeatherSummary(null);
    socket.emit("askWeatherSummary", {
      requestId: summaryRequestRef.current,
      rain: localDayWindow(rainDay, 7),
      temperature: localDayWindow(rainDay, 1),
      wind: localDayWindow(windDay, 1),
    });
  };

  // Bascule clair / sombre (classe `dark-theme` sur <html>) : on recolore.
  useEffect(() => {
    const observer = new MutationObserver(() => {
      for (const chart of [chartInst1.current, chartInst2.current]) {
        if (chart) applyChartTheme(chart);
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);

  // ── Socket listeners ────────────────────────────────────────────────────────

  useEffect(() => {
    if (!socket) return;

    const drawChart = (
      canvasRef: RefObject<HTMLCanvasElement | null>,
      instRef: RefObject<SencropChart | null>,
      config: SencropChartConfig,
    ) => {
      import("chart.js/auto").then(({ default: Chart }) => {
        if (instRef.current) instRef.current.destroy();
        if (!canvasRef.current) return;
        const chart = new Chart(canvasRef.current, config);
        instRef.current = chart;
        applyChartTheme(chart);
      });
    };

    const buildHoursLabels = () => {
      const labels = [];
      for (let h = 0; h < 24; h++) labels.push(h + "h");
      return labels;
    };

    const buildMinLabels = (step: number) => {
      const labels = [];
      let h = 0,
        m = 0;
      while (h < 24) {
        labels.push(`${h}:${String(m).padStart(2, "0")}`);
        m += step;
        if (m >= 60) {
          h++;
          m = 0;
        }
      }

      return labels;
    };

    const getTodayCutoff = (step: number) => {
      const now = new Date();
      const cutoff = new Date(now);
      cutoff.setSeconds(0, 0);
      cutoff.setMinutes(Math.floor(now.getMinutes() / step) * step);
      return cutoff;
    };

    const toMinuteOfDay = (date: Date) =>
      date.getHours() * 60 + date.getMinutes();

    const isTodayInput = (value: string) => value === today;

    // ─ R1 (raincrop hourly) ─
    socket.on("getDataR1", (data, measures) => {
      setLoading1(false);
      const labels = buildHoursLabels();

      if (measures === "TEMPERATURE,TEMPERATURE_MIN,TEMPERATURE_MAX") {
        const temps: ChartValues = [],
          mins: ChartValues = [],
          maxs: ChartValues = [];
        data.forEach((r) => {
          temps.push(r.TEMPERATURE?.value);
          mins.push(r.TEMPERATURE_MIN?.value);
          maxs.push(r.TEMPERATURE_MAX?.value);
        });
        drawChart(chart1Ref, chartInst1, {
          type: "line",
          data: {
            labels,
            datasets: [
              {
                label: "Température (°C)",
                data: temps,
                backgroundColor: "rgba(240,99,132,1)",
                borderColor: "rgba(240,99,132,1)",
                pointHitRadius: 3,
                pointRadius: 1.5,
                borderWidth: 2.5,
              },
              {
                label: "Min/Max (°C)",
                data: mins,
                backgroundColor: "rgba(251,192,147,1)",
                pointRadius: 0,
                borderWidth: 0,
              },
              {
                label: "Min/Max (°C)",
                data: maxs,
                fill: "-1",
                backgroundColor: "rgba(251,192,147,1)",
                pointRadius: 0,
                borderWidth: 0,
              },
            ],
          },
          options: {
            animation: { duration: 0 },
            plugins: {
              title: { display: true, text: "Raincrop EARL" },
              legend: { labels: { filter: (item) => item.datasetIndex !== 2 } },
            },
          },
        });
      } else if (measures === "RELATIVE_HUMIDITY") {
        const vals = data.map((r) => r.RELATIVE_HUMIDITY?.value);
        drawChart(chart1Ref, chartInst1, {
          type: "line",
          data: {
            labels,
            datasets: [
              {
                label: "Hygrométrie (%)",
                data: vals,
                backgroundColor: "rgba(9,106,9,1)",
                borderColor: "rgba(9,106,9,1)",
                pointRadius: 1.5,
                borderWidth: 2.5,
              },
            ],
          },
          options: {
            animation: { duration: 0 },
            plugins: { title: { display: true, text: "Raincrop EARL" } },
          },
        });
      } else if (measures === "WET_TEMPERATURE") {
        const vals = data.map((r) => r.WET_TEMPERATURE?.value);
        drawChart(chart1Ref, chartInst1, {
          type: "line",
          data: {
            labels,
            datasets: [
              {
                label: "Température humide (°C)",
                data: vals,
                backgroundColor: "rgba(119,181,254,1)",
                borderColor: "rgba(119,181,254,1)",
                pointRadius: 1.5,
                borderWidth: 2.5,
              },
            ],
          },
          options: {
            animation: { duration: 0 },
            plugins: { title: { display: true, text: "Raincrop EARL" } },
          },
        });
      } else if (measures === "RAIN_FALL") {
        const vals = data.map((r) => r.RAIN_FALL?.value);
        drawChart(chart1Ref, chartInst1, {
          type: "bar",
          data: {
            labels,
            datasets: [
              {
                label: "Pluviométrie (mm)",
                data: vals,
                backgroundColor: "rgba(25,99,132,1)",
                borderColor: "rgba(25,99,132,1)",
              },
            ],
          },
          options: {
            animation: { duration: 0 },
            plugins: { title: { display: true, text: "Raincrop EARL" } },
            scales: { y: { beginAtZero: true } },
          },
        });
      }
    });

    // ─ R2 (raincrop 15min) ─
    socket.on("getDataR2", (data, measures) => {
      setLoading1(false);
      if (!Array.isArray(data)) return;
      const labels = buildMinLabels(15);
      const cutoff = isTodayInput(day1Ref.current) ? getTodayCutoff(15) : null;
      const cutoffMinute = cutoff ? toMinuteOfDay(cutoff) : null;

      const labelIndexMap = Object.fromEntries(
        labels.map((label, index): [string, number] => [label, index]),
      );
      const vals: ChartValues = new Array(labels.length).fill(undefined);
      data.forEach((row: SencropRawRow) => {
        const d = new Date(row.date);
        if (toDateInputValue(d) !== day1Ref.current) return;
        const rem = d.getMinutes() % 15;
        d.setMinutes(d.getMinutes() - rem, 0, 0);
        if (cutoffMinute != null && toMinuteOfDay(d) > cutoffMinute) return;
        const key = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
        const idx = labelIndexMap[key];
        if (idx !== undefined && row.value != null) vals[idx] = row.value;
      });
      const label =
        measures === "RAIN_FALL"
          ? "Pluviométrie (mm)"
          : measures === "RELATIVE_HUMIDITY"
            ? "Hygrométrie (%)"
            : measures === "WET_TEMPERATURE"
              ? "Température humide (°C)"
              : "Température (°C)";
      const type = measures === "RAIN_FALL" ? "bar" : "line";
      const color =
        measures === "RAIN_FALL"
          ? "rgba(25,99,132,1)"
          : measures === "RELATIVE_HUMIDITY"
            ? "rgba(9,106,9,1)"
            : measures === "WET_TEMPERATURE"
              ? "rgba(119,181,254,1)"
              : "rgba(240,99,132,1)";
      drawChart(chart1Ref, chartInst1, {
        type,
        data: {
          labels,
          datasets: [
            {
              label,
              data: vals,
              backgroundColor: color,
              borderColor: color,
              pointRadius: 1,
              borderWidth: 2.5,
            },
          ],
        },
        options: {
          animation: { duration: 0 },
          plugins: { title: { display: true, text: "Raincrop EARL" } },
          scales: type === "bar" ? { y: { beginAtZero: true } } : {},
        },
      });
    });

    // ─ W1 (windcrop hourly) ─
    socket.on("getDataW1", (data, measures) => {
      setLoading2(false);
      const labels = buildHoursLabels();
      let vals: ChartValues,
        label: string,
        color: string,
        opts: SencropChartConfig["options"] = {};
      if (measures === "WIND_SPEED") {
        vals = data.map((r) => r.WIND_SPEED?.value);
        label = "Vitesse (km/h)";
        color = "rgba(127,127,127,1)";
      } else if (measures === "WIND_GUST") {
        vals = data.map((r) => r.WIND_GUST?.value);
        label = "Rafales (km/h)";
        color = "rgba(153,50,204,1)";
      } else {
        vals = data.map((r) => r.WIND_DIRECTION?.value);
        label = "Angle (°)";
        color = "rgba(127,127,127,1)";
        opts = { scales: { y: { min: 0, max: 359 } } };
      }
      drawChart(chart2Ref, chartInst2, {
        type: "line",
        data: {
          labels,
          datasets: [
            {
              label,
              data: vals,
              backgroundColor: color,
              borderColor: color,
              pointHitRadius: 3,
              pointRadius: 1.5,
              borderWidth: 2.5,
            },
          ],
        },
        options: {
          animation: { duration: 0 },
          plugins: { title: { display: true, text: "Windcrop EARL" } },
          ...opts,
        },
      });
    });

    socket.on("getWeatherSummary", (summary) => {
      // Ignore une réponse arrivée après un changement de date plus récent.
      if (summary?.requestId !== summaryRequestRef.current) return;
      setWeatherSummary(summary);
    });

    // ─ W2 (windcrop 10min) ─
    socket.on("getDataW2", (data, measures) => {
      setLoading2(false);
      if (!Array.isArray(data)) return;
      const labels = buildMinLabels(10);
      const cutoff = isTodayInput(day2Ref.current) ? getTodayCutoff(10) : null;
      const cutoffMinute = cutoff ? toMinuteOfDay(cutoff) : null;

      const labelIndexMap = Object.fromEntries(
        labels.map((label, index): [string, number] => [label, index]),
      );
      const vals: ChartValues = new Array(labels.length).fill(undefined);
      data.forEach((row: SencropRawRow) => {
        const d = new Date(row.date);
        if (toDateInputValue(d) !== day2Ref.current) return;
        const rem = d.getMinutes() % 10;
        d.setMinutes(d.getMinutes() - rem, 0, 0);
        if (cutoffMinute != null && toMinuteOfDay(d) > cutoffMinute) return;
        const key = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
        const idx = labelIndexMap[key];
        if (idx !== undefined && row.value != null) vals[idx] = row.value;
      });
      const label =
        measures === "WIND_SPEED" ? "Vitesse (km/h)" : "Rafales (km/h)";
      const color =
        measures === "WIND_GUST" ? "rgba(153,50,204,1)" : "rgba(127,127,127,1)";
      drawChart(chart2Ref, chartInst2, {
        type: "line",
        data: {
          labels,
          datasets: [
            {
              label,
              data: vals,
              backgroundColor: color,
              borderColor: color,
              pointRadius: 1,
              borderWidth: 2.5,
            },
          ],
        },
        options: {
          animation: { duration: 0 },
          plugins: { title: { display: true, text: "Windcrop EARL" } },
        },
      });
    });

    return () => {
      socket.off("getDataR1");
      socket.off("getDataR2");
      socket.off("getDataW1");
      socket.off("getDataW2");
      socket.off("getWeatherSummary");
    };
  }, [socket]);

  // Initial load
  useEffect(() => {
    if (socket) {
      emitR();
      emitW();
      emitWeatherSummary();
    }
  }, [socket]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cleanup charts on unmount
  useEffect(() => {
    return () => {
      if (chartInst1.current) chartInst1.current.destroy();
      if (chartInst2.current) chartInst2.current.destroy();
    };
  }, []);

  return (
    <div className="flex h-screen min-h-0 flex-col overflow-hidden bg-app-page text-ink le-1000:h-auto le-1000:min-h-screen le-1000:overflow-y-auto">
      <Nav />
      <main className="mx-auto box-border flex h-full min-h-0 w-full max-w-[1480px] min-w-0 flex-auto flex-col px-[clamp(18px,4vw,64px)] pt-2.5 pb-3 le-1000:h-auto le-1000:min-h-[calc(100vh-56px)] le-1000:py-3.5 le-640:px-3.5 le-640:py-3">
        <section className="grid min-h-0 flex-auto grid-cols-2 gap-3 le-1000:grid-cols-[1fr] le-1000:grid-rows-2" aria-label="Graphiques météo">
          <article className={cn(panel, "flex min-h-0 min-w-0 flex-col px-4 pt-3.5 pb-3 le-640:min-h-[280px] le-640:px-3.5 le-640:pt-4")}>
            <div className="mb-1 flex items-start justify-between gap-4">
              <div>
                <span className={kicker}>RAIN CROP</span>
              </div>
              <span className={cn(iconBadge, "size-7 rounded-xl text-[20px]")}>☁</span>
            </div>
            <div className="relative min-h-0 flex-1 le-640:min-h-[220px]">
              {loading1 && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <img src="/assets/loading.gif" alt="loading" className="size-[72px] object-contain" />
                </div>
              )}
              <canvas ref={chart1Ref} className={cn(chartCanvas, loading1 && "invisible")} />
            </div>
          </article>
          <article className={cn(panel, "flex min-h-0 min-w-0 flex-col px-4 pt-3.5 pb-3 le-640:min-h-[280px] le-640:px-3.5 le-640:pt-4")}>
            <div className="mb-1 flex items-start justify-between gap-4">
              <div>
                <span className={kicker}>WIND CROP</span>
              </div>
              <span className={cn(iconBadge, "size-7 rounded-xl text-[20px]")}>↝</span>
            </div>
            <div className="relative min-h-0 flex-1 le-640:min-h-[220px]">
              {loading2 && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <img src="/assets/loading.gif" alt="loading" className="size-[72px] object-contain" />
                </div>
              )}
              <canvas ref={chart2Ref} className={cn(chartCanvas, loading2 && "invisible")} />
            </div>
          </article>
        </section>

        <section className="mt-2 grid grid-cols-3 gap-2 le-640:grid-cols-[1fr]" aria-label="Résumé météo">
          <article className={summaryCard}>
            <span className={cn(iconBadge, "size-6 flex-[0_0_24px] rounded-[10px] text-[12px] font-extrabold")}>雨</span>
            <div className="min-w-0">
              <span className={summaryLabel}>Total pluie · 7 jours</span>
              <strong className={summaryValue}>
                {weatherSummary?.rainfallMm != null
                  ? `${weatherSummary.rainfallMm.toFixed(1)} mm`
                  : "—"}
              </strong>
            </div>
          </article>
          <article className={summaryCard}>
            <span className={cn(iconBadge, "size-6 flex-[0_0_24px] rounded-[10px] text-[12px] font-extrabold")}>°C</span>
            <div className="min-w-0">
              <span className={summaryLabel}>Température moyenne · {formatShortDate(day1)}</span>
              <strong className={summaryValue}>
                {weatherSummary?.averageTemperature != null
                  ? `${weatherSummary.averageTemperature.toFixed(1)} °C`
                  : "—"}
              </strong>
            </div>
          </article>
          <article className={summaryCard}>
            <span className={cn(iconBadge, "size-6 flex-[0_0_24px] rounded-[10px] text-[12px] font-extrabold")}>↝</span>
            <div className="min-w-0">
              <span className={summaryLabel}>Vent moyen · {formatShortDate(day2)}</span>
              <strong className={summaryValue}>
                {weatherSummary?.averageWind != null
                  ? `${weatherSummary.averageWind.toFixed(1)} km/h`
                  : "—"}
              </strong>
            </div>
          </article>
        </section>

        <section
          className={cn(panel, "mt-2 grid flex-[0_0_auto] grid-cols-2 gap-3 px-3.5 py-2 le-820:grid-cols-[1fr] le-640:gap-3.5 le-640:p-4")}
          aria-label="Paramètres des graphiques"
        >
          <div className="min-w-0">
            <span className={kicker}>Raincrop</span>
            <div className="mt-[5px] grid grid-cols-2 gap-2">
              <div className="min-w-0">
                <label htmlFor="data1" className={controlLabel}>
                  <p className={controlText}>Type de donnée :</p>
                </label>
                <select
                  className={field}
                  id="data1"
                  value={data1}
                  onChange={(e) => {
                    setData1(e.target.value);
                    emitR(day1, e.target.value, freq1);
                  }}
                >
                  <option value="TEMPERATURE">Température</option>
                  <option value="RAIN_FALL">Pluviométrie</option>
                  <option value="RELATIVE_HUMIDITY">Hygrométrie</option>
                  <option value="WET_TEMPERATURE">Température humide</option>
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="frequency1" className={controlLabel}>
                  <p className={controlText}>Fréquence :</p>
                </label>
                <select
                  className={field}
                  id="frequency1"
                  value={freq1}
                  onChange={(e) => {
                    setFreq1(e.target.value);
                    emitR(day1, data1, e.target.value);
                  }}
                >
                  <option value="HOUR">Heure</option>
                  <option value="QUARTER">Quart d'heure</option>
                </select>
              </div>
            </div>
          </div>
          <div className="min-w-0">
            <span className={kicker}>Windcrop</span>
            <div className="mt-[5px] grid grid-cols-2 gap-2">
              <div className="min-w-0">
                <label htmlFor="data2" className={controlLabel}>
                  <p className={controlText}>Type de donnée :</p>
                </label>
                <select
                  className={field}
                  id="data2"
                  value={data2}
                  onChange={(e) => {
                    setData2(e.target.value);
                    emitW(day2, e.target.value, freq2);
                  }}
                >
                  <option value="WIND_SPEED">Vitesse</option>
                  <option value="WIND_GUST">Rafales</option>
                  <option value="WIND_DIRECTION">Angle</option>
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="frequency2" className={controlLabel}>
                  <p className={controlText}>Fréquence :</p>
                </label>
                <select
                  className={field}
                  id="frequency2"
                  value={freq2}
                  onChange={(e) => {
                    setFreq2(e.target.value);
                    emitW(day2, data2, e.target.value);
                  }}
                >
                  <option value="HOUR">Heure</option>
                  <option value="TEN">Dizaine de minutes</option>
                </select>
              </div>
            </div>
          </div>
        </section>

        <section className={cn(panel, "mt-2 grid flex-[0_0_auto] grid-cols-2 gap-3 px-3.5 py-2 le-640:grid-cols-[1fr] le-640:gap-4 le-640:p-4")} aria-label="Dates des relevés">
          <div className="min-w-0">
            <label htmlFor="day1" className={controlLabel}>
              <p className={controlText}>Date :</p>
            </label>
            <input
              className={field}
              id="day1"
              type="date"
              max={today}
              min="2020-11-07"
              value={day1}
              onClick={(event) => {
                if (typeof event.currentTarget.showPicker === "function") {
                  event.currentTarget.showPicker();
                }
              }}
              onChange={(e) => {
                setDay1(e.target.value);
                emitR(e.target.value, data1, freq1);
                emitWeatherSummary(e.target.value, day2);
              }}
            />
          </div>
          <div className="min-w-0">
            <label htmlFor="day2" className={controlLabel}>
              <p className={controlText}>Date :</p>
            </label>
            <input
              className={field}
              id="day2"
              type="date"
              max={today}
              min="2020-11-07"
              value={day2}
              onClick={(event) => {
                if (typeof event.currentTarget.showPicker === "function") {
                  event.currentTarget.showPicker();
                }
              }}
              onChange={(e) => {
                setDay2(e.target.value);
                emitW(e.target.value, data2, freq2);
                emitWeatherSummary(day1, e.target.value);
              }}
            />
          </div>
        </section>
      </main>
    </div>
  );
}

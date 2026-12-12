import { useEffect, useRef, useState } from "react";
import type { Chart } from "chart.js";
import Nav from "../components/Nav";
import usePageMeta from "../hooks/usePageMeta";
import type { DailyForecast, ForecastResponse } from "../types/api";
import { Card } from "../components/ui/Card";
import { cn } from "../components/ui/cn";
import { Kicker } from "../components/ui/Kicker";
import { Page } from "../components/ui/Page";

// Seule la destruction des graphiques est utile une fois créés.
type ChartHandle = Pick<Chart, "destroy">;

const DAYS = ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"];
const MONTHS = [
  "Janvier",
  "Février",
  "Mars",
  "Avril",
  "Mai",
  "Juin",
  "Juillet",
  "Août",
  "Septembre",
  "Octobre",
  "Novembre",
  "Décembre",
];
const DIRECTIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtTime(dt: number) {
  const d = new Date(dt * 1000);
  const h = d.getHours();
  return h === 0 ? d.getDate() + " " + MONTHS[d.getMonth()] : h + "h";
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

// ── Styles partagés ───────────────────────────────────────────────────────────

/** Orange de la courbe de température (graphique, légende, liseré du détail). */
const TEMP_ORANGE = "rgb(255,140,0)";

/** Image de la page : l'ancien CSS les passait toutes en flex, centrées, ≤ 400 px. */
const pageImg = "flex max-h-[400px]";

/** Élément de la liste des indicateurs du détail d'un jour. */
const weatherItem = "mr-7 flex flex-nowrap items-center";

/** Icône d'un indicateur (22 px, 25 px de haut sous 1000 px). */
const weatherIcon = cn(
  "app-mono-icon my-0 mr-1.5 ml-auto w-[22px] le-1000:size-[25px]",
  pageImg,
);

const tableCell = "px-2 py-1";
const tableHead = cn(tableCell, "text-center text-[11px] font-bold text-muted");
const tableRowLabel = cn(
  tableCell,
  "text-left text-[10px] font-bold tracking-[0.08em] text-muted uppercase le-1000:text-[9px]",
);

// ── DayDetail component ───────────────────────────────────────────────────────

interface DayDetailProps {
  day: DailyForecast;
  dailyData: DailyForecast[];
  onClose: () => void;
  onChangeDay: (day: DailyForecast) => void;
}

function DayDetail({ day, dailyData, onClose, onChangeDay }: DayDetailProps) {
  const scrollerRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      const scroller = scrollerRef.current;
      if (!scroller) return;

      const activeElement = scroller.querySelector<HTMLElement>("li.active");
      if (activeElement) {
        const containerWidth = scroller.clientWidth;
        const elementWidth = activeElement.offsetWidth;
        const elementOffset = activeElement.offsetLeft;
        const scrollToCenter =
          elementOffset -
          containerWidth / 2 +
          elementWidth / 2 -
          (window.innerWidth > 1000 ? 10 : 0);

        scroller.scrollLeft = scrollToCenter;
      }
    }, 0);

    return () => clearTimeout(timeoutId);
  }, [day, dailyData]);

  return (
    <div className="relative flex h-[432px] flex-col">
      <div className="flex h-10 w-full items-center justify-between overflow-x-auto rounded-xl bg-accent-soft">
        <ul
          ref={scrollerRef}
          className="m-0 h-full list-none overflow-x-auto overflow-y-hidden px-1 py-0 font-medium [&::-webkit-scrollbar]:size-0 [&::-webkit-scrollbar]:bg-transparent"
        >
          {dailyData.map((d, i) => {
            const date = new Date(d.dt * 1000);
            return (
              <li
                key={i}
                // « active » sert aussi à centrer le jour choisi (effet ci-dessus).
                className={cn(
                  "inline w-20 cursor-pointer px-2.5 py-0 text-xs leading-10 whitespace-nowrap",
                  d === day ? "active font-extrabold text-accent" : "text-muted",
                )}
                onClick={() => (d === day ? onClose() : onChangeDay(d))}
              >
                {DAYS[date.getDay()]} {pad2(date.getDate())}{" "}
                {MONTHS[date.getMonth()]}
              </li>
            );
          })}
        </ul>
        <span className="mr-2 ml-[25px] flex w-5 cursor-pointer items-center justify-center" onClick={onClose}>
          <img
            src="/assets/1141405.png"
            className={cn("app-mono-icon mx-auto my-0 size-3", pageImg)}
            alt="back"
          />
        </span>
      </div>

      <div className="flex-1 overflow-hidden">
        <div className="flex h-[380px] flex-col justify-between overflow-y-auto px-1.5 py-2.5 le-1000:overflow-x-hidden">
          {/* Top */}
          <div className="mb-2.5 flex items-center">
            <img
              className={cn("m-0 size-[75px]", pageImg)}
              src={`https://openweathermap.org/img/wn/${day.weather[0].icon}.png`}
              alt={day.weather[0].description}
            />
            <div>
              <p className="my-1.5 text-[13px] font-bold text-ink capitalize">
                {day.weather[0].description}
              </p>
              <p className="my-1.5 text-[13px] text-muted">
                The high will be {day.temp.max}°C, the low will be{" "}
                {day.temp.min}°C.
              </p>
            </div>
          </div>

          {/* Weather items */}
          {/* Pas de retrait à gauche : dans l'ancien CSS, « .daily ul » l'emportait. */}
          <ul className="m-0 flex max-w-[500px] list-none flex-wrap py-0 pr-4 pl-0 text-[13px] leading-[25px] [border-left:2px_solid_rgb(255,140,0)]">
            <li className={cn(weatherItem, "mb-2.5")}>
              <img
                src="/assets/rain.png"
                className={weatherIcon}
                alt="rain"
              />
              <span>
                {day.rain
                  ? `${day.rain} mm (${Math.round(day.pop * 100)}%)`
                  : day.snow
                    ? `${day.snow} mm (${day.pop * 100}%)`
                    : `${Math.round(day.pop * 100)}%`}
              </span>
            </li>
            <li className={cn(weatherItem, "mb-2.5")}>
              <img
                src="/assets/wind.png"
                className={cn(weatherIcon, "max-w-[22px]")}
                style={{ transform: `rotate(${90 + day.wind_deg}deg)` }}
                alt="wind"
              />
              <span>
                {day.wind_speed} m/s{" "}
                {DIRECTIONS[Math.round(day.wind_deg / 45) % 8]}
              </span>
            </li>
            <li className={cn(weatherItem, "mb-2.5")}>
              <img
                src="/assets/pressure.png"
                className={cn(weatherIcon, "max-w-[22px]")}
                alt="pressure"
              />
              <span>{day.pressure} hPa</span>
            </li>
            <li className={weatherItem}>
              <span>humidity: {day.humidity}%</span>
            </li>
            <li className={weatherItem}>
              <span>UV: {day.uvi}</span>
            </li>
            <li className={weatherItem}>
              <span>Dew point: {day.dew_point}°C</span>
            </li>
          </ul>

          {/* Temp table */}
          <table className="mb-2.5 box-border max-w-[500px] border-collapse border-spacing-0 bg-transparent text-center text-[13px]">
            <tbody>
              <tr className="align-middle">
                <th className={tableHead}></th>
                <th className={tableHead}>Morning</th>
                <th className={tableHead}>Afternoon</th>
                <th className={tableHead}>Evening</th>
                <th className={tableHead}>Night</th>
              </tr>
              <tr className="align-middle">
                <td className={tableRowLabel}>TEMPERATURE</td>
                <td className={tableCell}>{day.temp.morn}°C</td>
                <td className={tableCell}>{day.temp.day}°C</td>
                <td className={tableCell}>{day.temp.eve}°C</td>
                <td className={tableCell}>{day.temp.night}°C</td>
              </tr>
              <tr className="align-middle">
                <td className={tableRowLabel}>FEELS_LIKE</td>
                <td className={tableCell}>{day.feels_like.morn}°C</td>
                <td className={tableCell}>{day.feels_like.day}°C</td>
                <td className={tableCell}>{day.feels_like.eve}°C</td>
                <td className={tableCell}>{day.feels_like.night}°C</td>
              </tr>
            </tbody>
          </table>

          {/* Sunrise / Sunset */}
          <div className="flex max-w-[500px] items-center justify-between">
            {[
              { label: "SUNRISE", ts: day.sunrise },
              { label: "SUNSET", ts: day.sunset },
              { label: "MOONRISE", ts: day.moonrise },
              { label: "MOONSET", ts: day.moonset },
            ].map(({ label, ts }) => {
              const d = new Date(ts * 1000);
              return (
                <div className="mr-4 flex flex-col gap-1" key={label}>
                  <span className="text-center text-[9px] leading-none font-extrabold tracking-[0.12em] whitespace-nowrap text-accent">
                    {label}
                  </span>
                  <span className="text-center text-sm font-bold">
                    {pad2(d.getHours())}:{pad2(d.getMinutes())}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── ForecastPage ──────────────────────────────────────────────────────────────

export default function ForecastPage() {
  const lineChartRef = useRef<HTMLCanvasElement>(null);
  const yAxisRef = useRef<HTMLCanvasElement>(null);
  const [loading, setLoading] = useState(true);
  const [forecastData, setForecastData] = useState<ForecastResponse | null>(
    null,
  );
  const [selectedDay, setSelectedDay] = useState<DailyForecast | null>(null);
  // Incrémenté à chaque bascule clair / sombre : les graphiques reprennent les couleurs de la charte.
  const [themeVersion, setThemeVersion] = useState(0);
  const chartInstances = useRef<{ line?: ChartHandle; scale?: ChartHandle }>(
    {},
  );

  usePageMeta("Météo", "/assets/icons8-weather-forecast-32.png");

  useEffect(() => {
    fetch("/api/forecast", { credentials: "include" })
      .then((r) => r.json() as Promise<ForecastResponse>)
      .then((data) => {
        setForecastData(data);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  // Bascule clair / sombre (classe `dark-theme` sur <html>) : on recolore les graphiques.
  useEffect(() => {
    const observer = new MutationObserver(() => setThemeVersion((n) => n + 1));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);

  // Build charts once data arrives
  useEffect(() => {
    if (!forecastData || loading) return;

    import("chart.js/auto").then(({ default: Chart }) => {
      if (!yAxisRef.current || !lineChartRef.current) return;

      const theme = getComputedStyle(document.documentElement);
      const mutedColor =
        theme.getPropertyValue("--app-muted").trim() || "#6f837c";
      const panelColor =
        theme.getPropertyValue("--app-panel-solid").trim() || "#ffffff";
      const hourlyData = forecastData.hourly || [];
      const times = hourlyData.map((h) => fmtTime(h.dt));
      const temperatures = hourlyData.map((h) => h.temp);
      const rains = hourlyData.map((h) =>
        h.rain && h.rain["1h"] ? h.rain["1h"] : 0,
      );

      // Destroy previous instances
      if (chartInstances.current.line) chartInstances.current.line.destroy();
      if (chartInstances.current.scale) chartInstances.current.scale.destroy();

      chartInstances.current.scale = new Chart(yAxisRef.current, {
        type: "line",
        data: { labels: times, datasets: [] },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          layout: { padding: { top: -31 } },
          scales: {
            x: {
              grid: { display: false },
              border: { display: false },
              position: "top",
              ticks: { color: "rgba(255,255,255,0)" },
            },
            y: {
              grid: { display: false },
              border: { display: false },
              ticks: {
                color: TEMP_ORANGE,
                callback: (value, index, values) =>
                  index === values.length - 1 ? "" : value,
              },
              suggestedMin: Math.floor(Math.min(...temperatures)) - 0.5,
              suggestedMax: Math.floor(Math.max(...temperatures)) + 1,
            },
          },
          plugins: { legend: { display: false } },
        },
      });

      chartInstances.current.line = new Chart(lineChartRef.current, {
        data: {
          labels: times,
          datasets: [
            {
              type: "line",
              label: "Température(°C)",
              data: temperatures,
              borderColor: TEMP_ORANGE,
              yAxisID: "left",
              pointRadius: 0.01,
              borderWidth: 1.5,
            },
            {
              type: "bar",
              label: "Pluie (mm)",
              data: rains,
              borderColor: panelColor,
              backgroundColor: "rgb(176,224,230)",
              yAxisID: "right",
              borderWidth: 2,
            },
          ],
        },
        options: {
          responsive: false,
          maintainAspectRatio: false,
          elements: { line: { tension: 0.5 } },
          scales: {
            x: {
              grid: { display: false },
              border: { display: false },
              position: "top",
              ticks: { color: mutedColor },
            },
            left: {
              suggestedMin: Math.floor(Math.min(...temperatures)) - 0.5,
              suggestedMax: Math.floor(Math.max(...temperatures)) + 1,
              display: false,
            },
            right: {
              display: false,
              position: "right",
              suggestedMax: Math.floor(Math.max(...rains)) + 1,
              suggestedMin: 0,
            },
          },
          plugins: { legend: { display: false } },
        },
      });
    });
  }, [forecastData, loading, themeVersion]);

  // Cleanup on unmount
  useEffect(() => {
    // Toujours le même objet (seuls .line et .scale changent) : le garder
    // dans l'effet donne les graphiques en place au moment du démontage.
    const charts = chartInstances.current;
    return () => {
      if (charts.line) charts.line.destroy();
      if (charts.scale) charts.scale.destroy();
    };
  }, []);

  const dailyData = forecastData?.daily || [];

  return (
    <Page className="flex flex-col">
      <Nav />
      <main className="mx-auto box-border w-full max-w-[1480px] px-[clamp(14px,3vw,40px)] pt-[18px] pb-6">
        <div className="flex min-h-0 w-full gap-3.5 le-1000:flex-col">
          {/* Hourly */}
          <Card as="section" className="relative m-0 w-1/2 min-w-0 overflow-hidden px-4 py-3.5 le-1000:w-full le-1000:p-3">
            <div className="mb-2 flex min-h-6 items-center justify-between gap-3">
              <Kicker>Prévisions horaires</Kicker>
              <span className="flex gap-3 text-[11px] font-bold text-muted">
                <span className="inline-flex items-center gap-1.5 before:size-2.5 before:rounded-[3px] before:bg-[rgb(255,140,0)]">
                  Température
                </span>
                <span className="inline-flex items-center gap-1.5 before:size-2.5 before:rounded-[3px] before:bg-[rgb(176,224,230)]">
                  Pluie
                </span>
              </span>
            </div>
            {loading ? (
              <Loading />
            ) : (
              <div className="relative h-[400px] min-h-[400px] w-full overflow-hidden">
                <div className="pointer-events-none absolute top-0 left-0 h-[400px] w-[47px]">
                  <canvas ref={yAxisRef} height={400} width={3500} />
                </div>
                <div
                  className={cn(
                    "ml-[47px] h-[400px] w-[calc(100%-47px)] overflow-x-auto overflow-y-hidden",
                    "[scrollbar-color:var(--app-input-border)_transparent] [scrollbar-gutter:stable] [scrollbar-width:thin]",
                    "[&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar-thumb]:rounded-lg [&::-webkit-scrollbar-thumb]:bg-input-border [&::-webkit-scrollbar-track]:bg-transparent",
                  )}
                >
                  <canvas ref={lineChartRef} height={400} width={3500} />
                </div>
              </div>
            )}
          </Card>

          {/* Daily */}
          <Card as="section" className="m-0 w-1/2 min-w-0 px-4 py-3.5 le-1000:w-full le-1000:p-3 le-1000:text-xs">
            {!selectedDay && (
              <div className="mb-2 flex min-h-6 items-center justify-between gap-3">
                <Kicker>7 prochains jours</Kicker>
              </div>
            )}
            {loading ? (
              <Loading />
            ) : selectedDay ? (
              <DayDetail
                day={selectedDay}
                dailyData={dailyData}
                onClose={() => setSelectedDay(null)}
                onChangeDay={(d) => setSelectedDay(d)}
              />
            ) : (
              <ul id="forecast-container" className="m-0 ps-0">
                {dailyData.map((day, i) => {
                  const date = new Date(day.dt * 1000);
                  return (
                    <li
                      key={i}
                      onClick={() => setSelectedDay(day)}
                      className="mx-0 my-0.5 flex h-10 cursor-pointer list-none items-center justify-between rounded-[10px] px-2.5 py-0.5 text-[13px] font-semibold text-ink transition-[background-color,translate] duration-160 hover:translate-x-[3px] hover:bg-accent-soft le-1000:max-h-[34px]"
                    >
                      <span>
                        {DAYS[date.getDay()]} {pad2(date.getDate())}{" "}
                        {MONTHS[date.getMonth()]}
                      </span>
                      <div className="flex basis-3/5 items-center justify-between">
                        <div className="flex items-center justify-start">
                          <img
                            src={`https://openweathermap.org/img/wn/${day.weather[0].icon}.png`}
                            alt=""
                            className={cn("m-0 le-1000:size-[25px]", pageImg)}
                          />
                          <span>
                            {Math.round(day.temp.max)} /{" "}
                            {Math.round(day.temp.min)}°C
                          </span>
                        </div>
                        <span className="w-[100px] text-right text-[10px] font-semibold text-muted">
                          {day.weather[0].description}
                        </span>
                        <img
                          src="/assets/1141402.png"
                          className={cn("app-mono-icon m-0 size-3", pageImg)}
                          alt=">"
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </main>
    </Page>
  );
}

function Loading() {
  return (
    <div className="flex h-[400px] w-full items-center justify-center">
      <img
        src="/assets/loading.gif"
        alt="loading"
        className={cn("mx-auto my-0 size-[72px] object-contain", pageImg)}
      />
    </div>
  );
}

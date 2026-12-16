import { useMemo } from "react";
import type { ForecastRun } from "../services/forecasting";
import { isSyntheticDemo } from "./demo-context";
import {
  SyntheticForecastNotice,
  SYNTHETIC_FORECAST_PROVENANCE,
} from "./SyntheticForecastNotice";

export interface OccupancySample {
  at: number;
  occupied: number;
}

const W = 640;
const H = 200;
const PAD = { top: 18, right: 16, bottom: 28, left: 56 };

function clock(at: number, timeZone: string | null) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
      timeZone: timeZone ?? undefined,
    }).format(at);
  } catch {
    return new Date(at).toLocaleTimeString();
  }
}

/**
 * Observed occupancy sampled from authoritative snapshots received while this
 * page is open, plus the advisory forecast horizons. No history endpoint
 * exists, so the observed line honestly starts when the page was opened.
 * Labels are CSS-generated so the figure adds no duplicate text nodes; the
 * figure's accessible name summarises it and the exact values are written
 * out in the metrics beside it.
 */
export function OccupancyTrend({
  samples,
  capacity,
  forecast,
  forecastStale,
  timeZone,
}: {
  samples: OccupancySample[];
  capacity: number | null;
  forecast: ForecastRun | null;
  forecastStale: boolean;
  timeZone: string | null;
}) {
  const model = useMemo(() => {
    if (!samples.length) return null;
    const last = samples[samples.length - 1];
    const points =
      forecast?.status === "AVAILABLE"
        ? forecast.points.map((point) => ({
            at: Date.parse(point.target_at),
            value: point.predicted_occupancy,
            lower: point.uncertainty.lower,
            upper: point.uncertainty.upper,
          }))
        : [];
    // Only project forward when forecast target timestamps are ahead of the current snapshot.
    const futurePoints = points.filter((point) => point.at > last.at);
    const start = Math.min(samples[0].at, last.at - 60 * 60_000);
    const end = Math.max(
      last.at + 60 * 60_000,
      ...futurePoints.map((point) => point.at),
    );
    const rawTop = Math.max(
      capacity ?? 0,
      ...samples.map((s) => s.occupied),
      ...futurePoints.map((p) => p.upper),
      1,
    );
    const top = rawTop * 1.1;
    const x = (at: number) =>
      PAD.left + ((at - start) / (end - start)) * (W - PAD.left - PAD.right);
    const y = (value: number) =>
      H - PAD.bottom - (value / top) * (H - PAD.top - PAD.bottom);
    const observed = samples
      .map((s, index) =>
        index === 0
          ? `M${x(s.at)},${y(s.occupied)}`
          : `H${x(s.at)}V${y(s.occupied)}`,
      )
      .join("");
    const projected = futurePoints.length
      ? `M${x(last.at)},${y(last.occupied)}` +
        futurePoints.map((p) => `L${x(p.at)},${y(p.value)}`).join("")
      : "";
    const band = futurePoints.length
      ? `M${x(last.at)},${y(last.occupied)}` +
        futurePoints.map((p) => `L${x(p.at)},${y(p.upper)}`).join("") +
        [...futurePoints]
          .reverse()
          .map((p) => `L${x(p.at)},${y(p.lower)}`)
          .join("") +
        "Z"
      : "";
    const yTicks =
      capacity !== null
        ? capacity >= 3
          ? [
              { val: capacity, label: `${capacity} cap` },
              {
                val: Math.round((capacity * 2) / 3),
                label: `${Math.round((capacity * 2) / 3)}`,
              },
              {
                val: Math.round(capacity / 3),
                label: `${Math.round(capacity / 3)}`,
              },
              { val: 0, label: "0" },
            ]
          : [
              { val: capacity, label: `${capacity} cap` },
              { val: 0, label: "0" },
            ]
        : [
            { val: Math.round(rawTop), label: `${Math.round(rawTop)}` },
            {
              val: Math.round(rawTop / 2),
              label: `${Math.round(rawTop / 2)}`,
            },
            { val: 0, label: "0" },
          ];
    const xTicks = [
      { at: start, label: clock(start, timeZone), edge: "start" },
      {
        at: (start + last.at) / 2,
        label: clock((start + last.at) / 2, timeZone),
        edge: "",
      },
      { at: last.at, label: "NOW", edge: "now" },
      {
        at: (last.at + end) / 2,
        label: clock((last.at + end) / 2, timeZone),
        edge: "",
      },
      { at: end, label: clock(end, timeZone), edge: "end" },
    ];
    return {
      last,
      points,
      futurePoints,
      x,
      y,
      observed,
      projected,
      band,
      yTicks,
      xTicks,
    };
  }, [samples, capacity, forecast, timeZone]);

  if (!model) return null;
  const {
    last,
    points,
    futurePoints,
    x,
    y,
    observed,
    projected,
    band,
    yTicks,
    xTicks,
  } = model;
  const pct = (value: number, axis: "x" | "y") =>
    `${(value / (axis === "x" ? W : H)) * 100}%`;
  const summary =
    `Occupancy trend since this page opened: ${last.occupied} inside now` +
    (capacity !== null ? ` of a registration limit of ${capacity}` : "") +
    (points.length
      ? `; advisory forecast ${points
          .map((p) => `${p.value} (range ${p.lower}–${p.upper})`)
          .join(", then ")}${forecastStale ? ", stale" : ""}.`
      : "; no current forecast.") +
    (isSyntheticDemo() ? ` ${SYNTHETIC_FORECAST_PROVENANCE}` : "");

  return (
    <figure className="trend" role="img" aria-label={summary}>
      <div className="trend-plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          {yTicks.map((tick) => (
            <line
              key={tick.label}
              className="trend-grid"
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(tick.val)}
              y2={y(tick.val)}
            />
          ))}
          {capacity !== null && (
            <line
              className="trend-capacity"
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(capacity)}
              y2={y(capacity)}
            />
          )}
          {band && (
            <path
              className={forecastStale ? "trend-band is-stale" : "trend-band"}
              d={band}
            />
          )}
          {projected && (
            <path
              className={
                forecastStale ? "trend-projected is-stale" : "trend-projected"
              }
              d={projected}
            />
          )}
          <path className="trend-observed" d={observed} />
          <line
            className="trend-now"
            x1={x(last.at)}
            x2={x(last.at)}
            y1={PAD.top}
            y2={H - PAD.bottom}
          />
        </svg>
        {yTicks.map((tick) => (
          <span
            key={tick.label}
            className="trend-y-tick"
            style={{ top: pct(y(tick.val), "y") }}
            data-label={tick.label}
          />
        ))}
        <span
          className="trend-dot"
          style={{
            left: pct(x(last.at), "x"),
            top: pct(y(last.occupied), "y"),
          }}
        />
        {capacity !== null && (
          <span
            className="trend-tag trend-tag-capacity"
            style={{ top: pct(y(capacity), "y") }}
            data-label={`Limit ${capacity}`}
          />
        )}
        {xTicks.map((tick, index) => (
          <span
            key={`${tick.edge}-${index}`}
            className="trend-tick"
            style={{ left: pct(x(tick.at), "x") }}
            data-label={tick.label}
            data-edge={tick.edge}
          />
        ))}
      </div>
      <figcaption className="trend-legend" aria-hidden="true">
        <span className="legend-observed" data-label="Observed since opened" />
        {futurePoints.length > 0 && (
          <span
            className="legend-forecast"
            data-label={forecastStale ? "Forecast (stale)" : "Forecast + range"}
          />
        )}
        {capacity !== null && (
          <span className="legend-capacity" data-label="Registration limit" />
        )}
      </figcaption>
      <SyntheticForecastNotice />
    </figure>
  );
}

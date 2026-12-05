"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CalendarRange,
  ChartColumnStacked,
  ChartLine,
  Receipt,
  Sigma,
  Table2,
  TrendingUp,
} from "lucide-react";
import type { ChartsData, ChartServiceSeries } from "@/lib/queries";
import {
  formatCompactMoney,
  formatMoney,
  formatPercentChange,
  formatPeriodLabel,
  formatShortPeriodLabel,
} from "@/lib/format";
import { Avatar, PanelHeader, Segmented, Stat, Tag } from "@/components/cui";
import { EmptyState } from "@/components/ui-feedback";
import {
  ColumnChart,
  LineChart,
  Sparkline,
  TooltipRow,
  seriesColor,
} from "@/components/charts";

type RangeKey = "12" | "24" | "all";
const RANGE_OPTIONS: { value: RangeKey; label: string }[] = [
  { value: "12", label: "12 meses" },
  { value: "24", label: "24 meses" },
  { value: "all", label: "Todo" },
];

type ServiceView = ChartServiceSeries & {
  slice: (number | null)[];
  total: number;
  last: { index: number; value: number } | null;
  prev: { index: number; value: number } | null;
  /** Mismo mes un año antes (sobre toda la historia, no solo el rango). */
  yearAgo: number | null;
};

function lastPresent(values: (number | null)[], before = values.length) {
  for (let i = before - 1; i >= 0; i--) {
    const v = values[i];
    if (v !== null) return { index: i, value: v };
  }
  return null;
}

/** Variación neutra: sube/baja con flecha y texto, sin colores de estado. */
function Change({
  from,
  to,
  suffix,
}: {
  from: number | null | undefined;
  to: number | null | undefined;
  suffix: string;
}) {
  if (from == null || to == null || from === 0) return null;
  const ratio = (to - from) / from;
  const Icon = ratio > 0.0005 ? ArrowUpRight : ratio < -0.0005 ? ArrowDownRight : ArrowRight;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-ink-2 tabular-nums">
      <Icon className="size-3.5 shrink-0 text-ink-3" aria-hidden="true" />
      <span className="font-medium text-ink">{formatPercentChange(ratio)}</span>
      <span className="text-ink-3">{suffix}</span>
    </span>
  );
}

export function ChartsClient({ data }: { data: ChartsData }) {
  const [range, setRange] = useState<RangeKey>("12");
  const [personFilter, setPersonFilter] = useState<number | "ALL">("ALL");
  const [selectedServiceId, setSelectedServiceId] = useState<number | null>(null);
  const [showMonthlyTable, setShowMonthlyTable] = useState(false);
  const [showServiceTable, setShowServiceTable] = useState(false);

  const personById = useMemo(
    () => new Map(data.people.map((p) => [p.id, p])),
    [data.people]
  );

  // Rango: últimos N meses hasta el actual (incluido).
  const rangeStart =
    range === "all" ? 0 : Math.max(0, data.periods.length - Number(range));
  // Sin meses vacíos al principio (ej. una persona que se sumó después).
  const firstWithData = data.months.findIndex(
    (m, i) =>
      i >= rangeStart &&
      (personFilter === "ALL" ? m.total : (m.byPerson[personFilter] ?? 0)) > 0
  );
  const start = firstWithData === -1 ? rangeStart : firstWithData;
  const periods = data.periods.slice(start);
  const months = data.months.slice(start);
  const currentIdx = periods.length - 1;

  const visiblePeople = data.people.filter(
    (p) =>
      (personFilter === "ALL" || p.id === personFilter) &&
      months.some((m) => (m.byPerson[p.id] ?? 0) > 0)
  );

  const monthValue = (i: number) =>
    personFilter === "ALL"
      ? months[i].total
      : (months[i].byPerson[personFilter] ?? 0);
  const monthPaid = (i: number) =>
    personFilter === "ALL"
      ? months[i].paid
      : (months[i].paidByPerson[personFilter] ?? 0);

  const stacks = visiblePeople.map((p) => ({
    key: p.id,
    color: seriesColor(p.slot),
    values: months.map((m) => m.byPerson[p.id] ?? 0),
  }));

  // Indicadores
  const current = currentIdx >= 0 ? monthValue(currentIdx) : 0;
  const currentPaid = currentIdx >= 0 ? monthPaid(currentIdx) : 0;
  const previous = currentIdx >= 1 ? monthValue(currentIdx - 1) : null;
  const closed = periods
    .map((_, i) => i)
    .filter((i) => i < currentIdx && monthValue(i) > 0);
  const average =
    closed.length > 0
      ? closed.reduce((acc, i) => acc + monthValue(i), 0) / closed.length
      : null;
  const peakIdx = periods.reduce<number | null>(
    (best, _, i) =>
      monthValue(i) > 0 && (best === null || monthValue(i) > monthValue(best))
        ? i
        : best,
    null
  );

  // Pagos (servicios del catálogo)
  const serviceViews: ServiceView[] = data.services
    .filter((s) => personFilter === "ALL" || s.personId === personFilter)
    .map((s) => {
      const slice = s.values.slice(start);
      const last = lastPresent(slice);
      const prev = last ? lastPresent(slice, last.index) : null;
      const absLast = last ? start + last.index : -1;
      return {
        ...s,
        slice,
        total: slice.reduce<number>((acc, v) => acc + (v ?? 0), 0),
        last,
        prev,
        yearAgo: absLast >= 12 ? s.values[absLast - 12] : null,
      };
    })
    .filter((s) => s.last !== null)
    .sort(
      (a, b) =>
        Number(b.isActive) - Number(a.isActive) || b.total - a.total
    );

  const selected =
    serviceViews.find((s) => s.serviceId === selectedServiceId) ??
    serviceViews[0] ??
    null;

  if (data.periods.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader />
        <div className="panel">
          <EmptyState
            title="Todavía no hay pagos con importe"
            description="Cuando cargues importes en Pagos mensuales, acá vas a ver cómo evolucionan mes a mes."
            action={
              <Link href="/pagos" className="btn-primary">
                Ir a pagos
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  const personLabel =
    personFilter === "ALL" ? null : personById.get(personFilter)?.name;

  return (
    <div className="space-y-6">
      <PageHeader />

      {/* Filtros: una fila, arriba de todo lo que afectan */}
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="Rango de meses"
          options={RANGE_OPTIONS}
          value={range}
          onChange={setRange}
        />
        {data.people.length > 1 && (
          <Segmented
            label="Persona"
            className="min-w-0 max-w-full overflow-x-auto"
            options={[
              { value: "ALL", label: "Todas" },
              ...data.people.map((p) => ({
                value: String(p.id),
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    <Avatar name={p.name} seed={p.id} size="xs" />
                    {p.name}
                  </span>
                ),
              })),
            ]}
            value={String(personFilter)}
            onChange={(v) => setPersonFilter(v === "ALL" ? "ALL" : Number(v))}
          />
        )}
      </div>

      {/* Indicadores */}
      <section aria-label="Indicadores" className="grid gap-4 sm:grid-cols-3">
        <div className="panel">
          <Stat
            label={formatPeriodLabel(data.currentPeriod)}
            icon={Receipt}
            value={formatMoney(current, "ARS")}
            footer={
              <div className="flex flex-col gap-1">
                <Change
                  from={previous}
                  to={current}
                  suffix={`vs ${formatShortPeriodLabel(periods[currentIdx - 1] ?? "")}`}
                />
                <p className="text-xs text-ink-3 tabular-nums">
                  Pagado {formatMoney(currentPaid, "ARS")}
                  {current - currentPaid > 0.004 &&
                    ` · falta ${formatMoney(current - currentPaid, "ARS")}`}
                </p>
              </div>
            }
          />
        </div>
        <div className="panel">
          <Stat
            label="Promedio mensual"
            icon={Sigma}
            value={average !== null ? formatMoney(average, "ARS") : "—"}
            footer={
              <p className="text-xs text-ink-3 tabular-nums">
                {closed.length > 0
                  ? `${closed.length} ${closed.length === 1 ? "mes cerrado" : "meses cerrados"} (sin el actual)`
                  : "Sin meses cerrados en el rango"}
              </p>
            }
          />
        </div>
        <div className="panel">
          <Stat
            label="Mes más alto"
            icon={TrendingUp}
            value={peakIdx !== null ? formatMoney(monthValue(peakIdx), "ARS") : "—"}
            footer={
              <p className="text-xs text-ink-3">
                {peakIdx !== null ? formatPeriodLabel(periods[peakIdx]) : "Sin datos"}
              </p>
            }
          />
        </div>
      </section>

      {/* Total mensual */}
      <section className="panel" aria-labelledby="monthly-chart-title">
        <PanelHeader
          id="monthly-chart-title"
          icon={ChartColumnStacked}
          title="Cuánto se paga cada mes"
          description={
            personLabel
              ? `Servicios y extras de ${personLabel}, por mes de pago.`
              : "Servicios y extras por mes de pago, apilados por persona."
          }
          action={
            <button
              type="button"
              aria-pressed={showMonthlyTable}
              onClick={() => setShowMonthlyTable((v) => !v)}
              className="btn-ghost min-h-9 px-2.5"
            >
              {showMonthlyTable ? (
                <ChartColumnStacked className="size-4" aria-hidden="true" />
              ) : (
                <Table2 className="size-4" aria-hidden="true" />
              )}
              {showMonthlyTable ? "Ver gráfico" : "Ver tabla"}
            </button>
          }
        />
        <div className="space-y-4 p-4 sm:p-5">
          {visiblePeople.length > 1 && (
            <ul className="flex flex-wrap gap-x-4 gap-y-2" aria-label="Referencias">
              {visiblePeople.map((p) => (
                <li key={p.id} className="flex items-center gap-1.5 text-xs text-ink-2">
                  <span
                    aria-hidden="true"
                    className="size-2.5 rounded-[3px]"
                    style={{ background: seriesColor(p.slot) }}
                  />
                  {p.name}
                </li>
              ))}
            </ul>
          )}

          {showMonthlyTable ? (
            <div className="-mx-4 overflow-x-auto sm:-mx-5">
              <table className="data-table w-full text-sm">
                <thead>
                  <tr>
                    <th className="px-4 py-2 text-left font-medium sm:px-5">Mes</th>
                    {visiblePeople.length > 1 &&
                      visiblePeople.map((p) => (
                        <th key={p.id} className="px-3 py-2 text-right font-medium">
                          {p.name}
                        </th>
                      ))}
                    <th className="px-4 py-2 text-right font-medium sm:px-5">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {periods
                    .map((p, i) => ({ p, i }))
                    .reverse()
                    .map(({ p, i }) => (
                      <tr key={p}>
                        <td className="px-4 py-2 whitespace-nowrap text-ink-2 sm:px-5">
                          {formatShortPeriodLabel(p)}
                          {i === currentIdx && (
                            <span className="ml-2 text-xs text-ink-3">en curso</span>
                          )}
                        </td>
                        {visiblePeople.length > 1 &&
                          visiblePeople.map((person) => (
                            <td
                              key={person.id}
                              className="px-3 py-2 text-right whitespace-nowrap tabular-nums text-ink-2"
                            >
                              {formatMoney(months[i].byPerson[person.id] ?? 0, "ARS")}
                            </td>
                          ))}
                        <td className="px-4 py-2 text-right whitespace-nowrap font-medium tabular-nums sm:px-5">
                          {formatMoney(monthValue(i), "ARS")}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ) : (
            <ColumnChart
              periods={periods}
              stacks={stacks}
              label="Total pagado por mes"
              describe={(i) =>
                `${formatPeriodLabel(periods[i])}: ${formatMoney(monthValue(i), "ARS")}`
              }
              tooltip={(i) => (
                <div>
                  <p className="mb-1 text-ink-3">
                    {formatPeriodLabel(periods[i])}
                    {i === currentIdx && " · en curso"}
                  </p>
                  <TooltipRow
                    label="Total"
                    value={formatMoney(monthValue(i), "ARS")}
                    strong
                  />
                  {visiblePeople.length > 1 &&
                    [...visiblePeople].reverse().map((p) => (
                      <TooltipRow
                        key={p.id}
                        color={seriesColor(p.slot)}
                        label={p.name}
                        value={formatCompactMoney(months[i].byPerson[p.id] ?? 0)}
                      />
                    ))}
                  {i === currentIdx && monthValue(i) - monthPaid(i) > 0.004 && (
                    <TooltipRow
                      label="Falta pagar"
                      value={formatCompactMoney(monthValue(i) - monthPaid(i))}
                    />
                  )}
                </div>
              )}
            />
          )}
          <p className="text-xs text-ink-3">
            Importes nominales en pesos, sin ajustar por inflación. El mes en curso
            incluye lo pendiente con importe cargado
            {months[currentIdx]?.withoutAmount
              ? ` (${months[currentIdx].withoutAmount} sin importe todavía)`
              : ""}
            .
          </p>
        </div>
      </section>

      {/* Evolución de cada pago */}
      <section className="panel" aria-labelledby="services-chart-title">
        <PanelHeader
          id="services-chart-title"
          icon={ChartLine}
          title="Evolución de cada pago"
          description="Elegí un pago para ver su detalle mes a mes."
          action={
            selected && (
              <button
                type="button"
                aria-pressed={showServiceTable}
                onClick={() => setShowServiceTable((v) => !v)}
                className="btn-ghost min-h-9 px-2.5"
              >
                {showServiceTable ? (
                  <ChartLine className="size-4" aria-hidden="true" />
                ) : (
                  <Table2 className="size-4" aria-hidden="true" />
                )}
                {showServiceTable ? "Ver gráfico" : "Ver tabla"}
              </button>
            )
          }
        />

        {selected ? (
          <>
            <div className="space-y-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
                <div className="min-w-0 space-y-1">
                  <p className="flex items-center gap-2 text-sm text-ink-2">
                    <Avatar
                      name={personById.get(selected.personId)?.name ?? "?"}
                      seed={selected.personId}
                      size="xs"
                    />
                    <span className="truncate font-medium text-ink">{selected.name}</span>
                    {!selected.isActive && <Tag tone="neutral">Inactivo</Tag>}
                    {selected.frequencyMonths > 1 && (
                      <Tag tone="neutral">Cada {selected.frequencyMonths} meses</Tag>
                    )}
                  </p>
                  <p className="num text-2xl font-medium">
                    {selected.last ? formatMoney(selected.last.value, "ARS") : "—"}
                  </p>
                  {selected.last && (
                    <p className="text-xs text-ink-3">
                      Último cargo: {formatPeriodLabel(periods[selected.last.index])}
                    </p>
                  )}
                </div>
                <div className="flex flex-col gap-1 sm:items-end">
                  <Change
                    from={selected.prev?.value}
                    to={selected.last?.value}
                    suffix={
                      selected.prev
                        ? `vs ${formatShortPeriodLabel(periods[selected.prev.index])}`
                        : ""
                    }
                  />
                  <Change
                    from={selected.yearAgo}
                    to={selected.last?.value}
                    suffix="en 12 meses"
                  />
                </div>
              </div>

              {showServiceTable ? (
                <div className="-mx-4 overflow-x-auto sm:-mx-5">
                  <table className="data-table w-full text-sm">
                    <thead>
                      <tr>
                        <th className="px-4 py-2 text-left font-medium sm:px-5">Mes</th>
                        <th className="px-3 py-2 text-right font-medium">Importe</th>
                        <th className="px-4 py-2 text-right font-medium sm:px-5">
                          Vs. cargo anterior
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {periods
                        .map((p, i) => ({ p, i, v: selected.slice[i] }))
                        .filter((r) => r.v !== null)
                        .reverse()
                        .map(({ p, i, v }) => {
                          const before = lastPresent(selected.slice, i);
                          return (
                            <tr key={p}>
                              <td className="px-4 py-2 whitespace-nowrap text-ink-2 sm:px-5">
                                {formatShortPeriodLabel(p)}
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap font-medium tabular-nums">
                                {formatMoney(v, "ARS")}
                              </td>
                              <td className="px-4 py-2 text-right whitespace-nowrap tabular-nums text-ink-2 sm:px-5">
                                {before && before.value !== 0 && v !== null
                                  ? formatPercentChange((v - before.value) / before.value)
                                  : "—"}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <LineChart
                  key={selected.serviceId}
                  periods={periods}
                  values={selected.slice}
                  label={`Evolución de ${selected.name}`}
                  describe={(i) => {
                    const v = selected.slice[i];
                    return `${formatPeriodLabel(periods[i])}: ${
                      v === null ? "sin cargo" : formatMoney(v, "ARS")
                    }`;
                  }}
                  tooltip={(i) => {
                    const v = selected.slice[i];
                    const before = v !== null ? lastPresent(selected.slice, i) : null;
                    return (
                      <div>
                        <p className="mb-1 text-ink-3">{formatPeriodLabel(periods[i])}</p>
                        {v === null ? (
                          <p className="text-ink-2">Sin cargo este mes</p>
                        ) : (
                          <>
                            <TooltipRow
                              color="var(--color-accent)"
                              label={selected.name}
                              value={formatMoney(v, "ARS")}
                              strong
                            />
                            {before && before.value !== 0 && (
                              <TooltipRow
                                label="Vs. anterior"
                                value={formatPercentChange((v - before.value) / before.value)}
                              />
                            )}
                          </>
                        )}
                      </div>
                    );
                  }}
                />
              )}
            </div>

            {/* Minigráficos: uno por pago; cada uno con su propia escala */}
            <div className="border-t border-line">
              <p className="flex items-center gap-2 px-4 pt-3 text-xs text-ink-3 sm:px-5">
                <CalendarRange className="size-3.5" aria-hidden="true" />
                {serviceViews.length} pagos · ordenados por lo pagado en el rango · cada
                minigráfico usa su propia escala
              </p>
              <ul className="grid grid-cols-1 gap-px p-2 sm:grid-cols-2 xl:grid-cols-3">
                {serviceViews.map((s) => {
                  const isSelected = s.serviceId === selected.serviceId;
                  const person = personById.get(s.personId);
                  return (
                    <li key={s.serviceId}>
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => {
                          setSelectedServiceId(s.serviceId);
                          document
                            .getElementById("services-chart-title")
                            ?.scrollIntoView({ behavior: "smooth", block: "start" });
                        }}
                        className={`flex min-h-11 w-full items-center gap-3 rounded-panel px-3 py-2.5 text-left transition-colors duration-140 active:scale-[0.98] ${
                          isSelected
                            ? "bg-accent-soft ring-1 ring-accent-line"
                            : "hover:bg-subtle"
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="flex items-center gap-1.5 text-sm">
                            <Avatar name={person?.name ?? "?"} seed={s.personId} size="xs" />
                            <span
                              className={`truncate ${isSelected ? "font-medium text-accent-ink" : "text-ink"}`}
                            >
                              {s.name}
                            </span>
                          </p>
                          <p className="text-sm font-medium tabular-nums text-ink">
                            {s.last ? formatMoney(s.last.value, "ARS") : "—"}
                          </p>
                          <p className="text-xs text-ink-3 tabular-nums">
                            {!s.isActive
                              ? "Inactivo"
                              : s.yearAgo
                                ? `${formatPercentChange((s.last!.value - s.yearAgo) / s.yearAgo)} en 12 meses`
                                : s.prev && s.prev.value !== 0
                                  ? `${formatPercentChange((s.last!.value - s.prev.value) / s.prev.value)} vs anterior`
                                  : "Sin cargos previos"}
                          </p>
                        </div>
                        <Sparkline values={s.slice} highlight={isSelected} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </>
        ) : (
          <EmptyState
            title="Sin pagos del catálogo en este rango"
            description="Probá con un rango más largo o con otra persona."
          />
        )}
      </section>
    </div>
  );
}

function PageHeader() {
  return (
    <div className="space-y-1">
      <h1 className="page-title">Gráficos</h1>
      <p className="text-sm text-ink-2">
        Cuánto se paga cada mes y cómo evoluciona cada pago.
      </p>
    </div>
  );
}

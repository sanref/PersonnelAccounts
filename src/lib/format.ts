export type Currency = "ARS" | "USD";

/**
 * Formatea un número con separador de miles "." y decimales "," (ej: 236.254,56)
 * de forma determinística sin depender del ICU del navegador o servidor.
 */
export function formatNumberAR(
  value: number | string | null | undefined,
  decimals = 2
): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "0,00";
  const abs = Math.abs(n);
  const fixed = abs.toFixed(decimals);
  const [intPart, decPart] = fixed.split(".");
  const withThousands = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const formatted = decPart !== undefined ? `${withThousands},${decPart}` : withThousands;
  return n < -0.004 ? `-${formatted}` : formatted;
}

/**
 * Formatea montos al estilo "$ 236.254,56" o "US$ 1.597,16" (y "-$ 23.317,11" para negativos).
 */
export function formatMoney(
  value: number | string | null | undefined,
  currency: string = "ARS"
): string {
  const n = Number(value ?? 0);
  const prefix = currency === "USD" ? "US$ " : "$ ";
  if (!Number.isFinite(n)) return `${prefix}0,00`;
  const absFormatted = formatNumberAR(Math.abs(n), 2);
  return n < -0.004 ? `-${prefix}${absFormatted}` : `${prefix}${absFormatted}`;
}

/**
 * Parsea un texto escrito por el usuario en formato argentino o estándar:
 * - "236.254,56" -> 236254.56
 * - "236254,56"  -> 236254.56
 * - "236254.56"  -> 236254.56
 * - "1.500"      -> 1500 (si hay 3 dígitos tras único punto y sin coma, o decimal si 1-2 dígitos)
 */
export function parseMoneyInput(raw: string): number | null {
  const cleaned = raw.replace(/[^0-9.,-]/g, "").trim();
  if (!cleaned || cleaned === "-") return null;

  const hasComma = cleaned.includes(",");
  const hasDot = cleaned.includes(".");

  let normalized = cleaned;
  if (hasComma && hasDot) {
    // El último separador es el decimal
    const lastComma = cleaned.lastIndexOf(",");
    const lastDot = cleaned.lastIndexOf(".");
    if (lastComma > lastDot) {
      normalized = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = cleaned.replace(/,/g, "");
    }
  } else if (hasComma) {
    normalized = cleaned.replace(/\./g, "").replace(",", ".");
  } else if (hasDot) {
    const parts = cleaned.split(".");
    // Si tiene múltiples puntos (ej. 1.250.000) o exactamente 3 dígitos luego del punto (ej. 50.000), es miles
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      normalized = cleaned.replace(/\./g, "");
    }
  }

  const n = Number(normalized);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

export function formatDateAR(iso: string | null | undefined, dateUnknown?: boolean): string {
  if (dateUnknown || !iso) return "Sin fecha";
  const [y, m, d] = iso.slice(0, 10).split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

/**
 * Parsea una fecha escrita en formato argentino (dd/mm/aaaa, también con "-" o "."
 * como separador, o solo dígitos ddmmaaaa) y la devuelve como ISO "YYYY-MM-DD".
 * Año de 2 dígitos → 20xx. Devuelve null si está incompleta o no existe (ej. 31/02).
 */
export function parseDateAR(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  let d: string, m: string, y: string;
  const sep = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (sep) {
    [, d, m, y] = sep;
  } else if (/^\d{8}$/.test(text)) {
    d = text.slice(0, 2);
    m = text.slice(2, 4);
    y = text.slice(4);
  } else {
    return null;
  }
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  const month = Number(m);
  const day = Number(d);
  if (year < 1900 || month < 1 || month > 12 || day < 1) return null;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > maxDay) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const MONTH_NAMES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

const SHORT_MONTH_NAMES = [
  "Ene",
  "Feb",
  "Mar",
  "Abr",
  "May",
  "Jun",
  "Jul",
  "Ago",
  "Sep",
  "Oct",
  "Nov",
  "Dic",
];

export function formatPeriodLabel(period: string): string {
  const [y, m] = period.split("-");
  const idx = Number(m) - 1;
  if (!y || idx < 0 || idx > 11) return period;
  return `${MONTH_NAMES[idx]} ${y}`;
}

export function formatShortPeriodLabel(period: string): string {
  const [y, m] = period.split("-");
  const idx = Number(m) - 1;
  if (!y || idx < 0 || idx > 11) return period;
  return `${SHORT_MONTH_NAMES[idx]} ${y}`;
}

/** Etiqueta corta de eje para un período: "Dic 26". */
export function formatPeriodTick(period: string): string {
  const [y, m] = period.split("-");
  const idx = Number(m) - 1;
  if (!y || idx < 0 || idx > 11) return period;
  return `${SHORT_MONTH_NAMES[idx]} ${y.slice(2)}`;
}

/**
 * Monto abreviado para ejes y etiquetas de gráficos: "$ 2,5 M", "$ 250 mil", "$ 850".
 * Determinístico (sin Intl), con coma decimal.
 */
export function formatCompactMoney(value: number, currency: string = "ARS"): string {
  const prefix = currency === "USD" ? "US$ " : "$ ";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  const trim = (s: string) => s.replace(/(,\d*?)0+$/, "$1").replace(/,$/, "");
  if (abs >= 1_000_000) {
    const v = abs / 1_000_000;
    return `${sign}${prefix}${trim(formatNumberAR(v, v >= 100 ? 0 : v >= 10 ? 1 : 2))} M`;
  }
  if (abs >= 1_000) {
    const v = abs / 1_000;
    return `${sign}${prefix}${trim(formatNumberAR(v, v >= 100 ? 0 : 1))} mil`;
  }
  return `${sign}${prefix}${formatNumberAR(abs, 0)}`;
}

/** Variación porcentual firmada: "+12%", "-3,5%", "0%". */
export function formatPercentChange(ratio: number): string {
  const pct = ratio * 100;
  const decimals = Math.abs(pct) < 10 ? 1 : 0;
  const text = formatNumberAR(Math.abs(pct), decimals).replace(/,0$/, "");
  if (text === "0") return "0%";
  return `${pct > 0 ? "+" : "-"}${text}%`;
}

export function shiftPeriod(period: string, deltaMonths: number): string {
  const [y, m] = period.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function currentPeriodISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function todayISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

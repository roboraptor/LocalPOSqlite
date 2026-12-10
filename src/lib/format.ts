export const czk = new Intl.NumberFormat("cs-CZ", {
  style: "currency",
  currency: "CZK",
});

const currencyFormatters = new Map<string, Intl.NumberFormat>([["CZK", czk]]);

export function formatCurrency(amount: number, currency?: string | null): string {
  const code = (currency || "CZK").trim().toUpperCase() || "CZK";
  let formatter = currencyFormatters.get(code);
  if (!formatter) {
    try {
      formatter = new Intl.NumberFormat("cs-CZ", {
        style: "currency",
        currency: code,
      });
      currencyFormatters.set(code, formatter);
    } catch {
      formatter = czk;
    }
  }
  return formatter.format(amount);
}

export function toTimestamp(dateStr: string): number {
  if (!dateStr) return 0;
  const t = new Date(dateStr).getTime();
  return Number.isFinite(t) ? t : 0;
}

function normalizeTimePart(timeStr: string | undefined, defaultSeconds: string): string {
  if (!timeStr) return "";
  const trimmed = timeStr.trim();
  if (!trimmed) return "";
  if (/^\d{2}:\d{2}:\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{2}:\d{2}$/.test(trimmed)) return `${trimmed}:${defaultSeconds}`;
  return "";
}

export function isWithinDateRange(
  dateStr: string,
  from: string,
  to: string,
  fromTime?: string,
  toTime?: string,
): boolean {
  const ts = toTimestamp(dateStr);
  const startTime = normalizeTimePart(fromTime, "00") || "00:00:00";
  const endTime = normalizeTimePart(toTime, "59") || "23:59:59";
  const fromBound = from ? new Date(`${from}T${startTime}.000`).getTime() : null;
  const toBound = to ? new Date(`${to}T${endTime}.999`).getTime() : null;

  if (fromBound !== null && Number.isFinite(fromBound) && ts < fromBound) return false;
  if (toBound !== null && Number.isFinite(toBound) && ts > toBound) return false;
  return true;
}

export type PaymentMethodCategory = "cash" | "card" | "qr" | "other";

export function normalizePaymentMethod(method?: string | null): PaymentMethodCategory {
  const raw = (method || "").toLowerCase().trim();
  if (raw === "cash" || raw === "hotovost" || raw === "hotově") return "cash";
  if (raw === "card" || raw === "karta" || raw === "kartou") return "card";
  if (raw === "qr" || raw === "qr platba" || raw === "qr_platba") return "qr";
  return "other";
}

export function formatPaymentMethod(method?: string | null): string {
  const trimmed = (method || "").trim();
  if (!trimmed) return "Neuvedeno";
  const category = normalizePaymentMethod(trimmed);
  if (category === "cash") return "Hotovost";
  if (category === "card") return "Karta";
  if (category === "qr") return "QR platba";
  return trimmed;
}

export function escapeCsvCell(value: unknown): string {
  const str = value == null ? "" : String(value);
  if (/[";,\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

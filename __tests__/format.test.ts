import { describe, it, expect } from "vitest";
import {
  escapeCsvCell,
  formatPaymentMethod,
  isWithinDateRange,
  normalizePaymentMethod,
} from "@/lib/format";

describe("format helpers", () => {
  it("normalizes payment methods", () => {
    expect(normalizePaymentMethod("Cash")).toBe("cash");
    expect(normalizePaymentMethod("Hotovost")).toBe("cash");
    expect(normalizePaymentMethod("hotově")).toBe("cash");
    expect(normalizePaymentMethod("Card")).toBe("card");
    expect(normalizePaymentMethod("kartou")).toBe("card");
    expect(normalizePaymentMethod("QR")).toBe("qr");
    expect(normalizePaymentMethod("QR_platba")).toBe("qr");
    expect(normalizePaymentMethod(null)).toBe("other");
    expect(normalizePaymentMethod("Poukaz")).toBe("other");
  });

  it("formats payment methods for display and CSV", () => {
    expect(formatPaymentMethod("Cash")).toBe("Hotovost");
    expect(formatPaymentMethod("QR")).toBe("QR platba");
    expect(formatPaymentMethod("Card")).toBe("Karta");
    expect(formatPaymentMethod(null)).toBe("Neuvedeno");
    expect(formatPaymentMethod("Stravenky")).toBe("Stravenky");
  });

  it("escapes CSV cells with semicolons, quotes, and newlines", () => {
    expect(escapeCsvCell("Karel")).toBe("Karel");
    expect(escapeCsvCell(123)).toBe("123");
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell("Stůl; 1")).toBe('"Stůl; 1"');
    expect(escapeCsvCell('Karel "Šéf"')).toBe('"Karel ""Šéf"""');
    expect(escapeCsvCell("Řádek 1\nŘádek 2")).toBe('"Řádek 1\nŘádek 2"');
  });

  it("includes the last millisecond of the end day in isWithinDateRange", () => {
    expect(isWithinDateRange("2026-12-10T23:59:59.500", "2026-12-10", "2026-12-10")).toBe(true);
    expect(isWithinDateRange("2026-12-10T23:59:59.999", "2026-12-10", "2026-12-10")).toBe(true);
    expect(isWithinDateRange("2026-12-11T00:00:00.000", "2026-12-10", "2026-12-10")).toBe(false);
  });

  it("supports optional fromTime and toTime for overnight shifts", () => {
    const from = "2026-12-10";
    const to = "2026-12-11";
    expect(isWithinDateRange("2026-12-10T17:59:00", from, to, "18:00", "03:00")).toBe(false);
    expect(isWithinDateRange("2026-12-10T18:00:00", from, to, "18:00", "03:00")).toBe(true);
    expect(isWithinDateRange("2026-12-11T02:45:00", from, to, "18:00", "03:00")).toBe(true);
    expect(isWithinDateRange("2026-12-11T03:01:00", from, to, "18:00", "03:00")).toBe(false);
  });
});

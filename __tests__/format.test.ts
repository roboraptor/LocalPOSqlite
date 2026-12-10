import { describe, it, expect } from "vitest";
import { escapeCsvCell, formatPaymentMethod, normalizePaymentMethod } from "@/lib/format";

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
});

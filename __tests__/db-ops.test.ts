// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import { initDb } from "@/db";
import {
  transferTabItems,
  createReceiptWithTabCleanup,
  updateCategoryWithCascade,
} from "@/lib/dbOps";
import type { Item } from "@/types/db";

const makeItem = (id: number, name: string, price: number): Item => ({
  id,
  name,
  price,
  category: "Nápoje",
  position: id,
  icon: null,
});

describe("dbOps", () => {
  let memDb: Database.Database;

  beforeEach(() => {
    memDb = new Database(":memory:");
    initDb(memDb);
  });

  afterEach(() => {
    memDb.close();
  });

  it("transfers items from one permanent table to another without duplication", () => {
    const now = "2026-12-10T18:00:00.000Z";
    const pivo = makeItem(1, "Pivo", 45);
    const kofola = makeItem(2, "Kofola", 40);

    const t1 = memDb
      .prepare(
        "INSERT INTO tabs (name, is_permanent, is_table, is_staff, created_at, updated_at, items) VALUES (?, 1, 1, 0, ?, ?, ?)",
      )
      .run("Stůl 1", now, now, JSON.stringify([pivo]));
    const t2 = memDb
      .prepare(
        "INSERT INTO tabs (name, is_permanent, is_table, is_staff, created_at, updated_at, items) VALUES (?, 1, 1, 0, ?, ?, ?)",
      )
      .run("Stůl 2", now, now, JSON.stringify([kofola]));

    const res = transferTabItems(memDb, {
      fromTabId: Number(t1.lastInsertRowid),
      toTabId: Number(t2.lastInsertRowid),
      items: [pivo],
      now: "2026-12-10T18:05:00.000Z",
    });

    expect(res.targetTabId).toBe(Number(t2.lastInsertRowid));

    const source = memDb
      .prepare("SELECT items FROM tabs WHERE id = ?")
      .get(t1.lastInsertRowid) as { items: string };
    const target = memDb
      .prepare("SELECT items FROM tabs WHERE id = ?")
      .get(t2.lastInsertRowid) as { items: string };

    expect(JSON.parse(source.items)).toEqual([]);
    expect(JSON.parse(target.items)).toEqual([kofola, pivo]);
  });

  it("deletes temporary source tab after transferring items to a table", () => {
    const now = "2026-12-10T18:00:00.000Z";
    const pivo = makeItem(1, "Pivo", 45);

    const temp = memDb
      .prepare(
        "INSERT INTO tabs (name, is_permanent, is_table, is_staff, created_at, updated_at, items) VALUES (?, 0, 0, 0, ?, ?, ?)",
      )
      .run("Karel", now, now, JSON.stringify([pivo]));
    const table = memDb
      .prepare(
        "INSERT INTO tabs (name, is_permanent, is_table, is_staff, created_at, updated_at, items) VALUES (?, 1, 1, 0, ?, ?, '[]')",
      )
      .run("Stůl 3", now, now);

    transferTabItems(memDb, {
      fromTabId: Number(temp.lastInsertRowid),
      toTabId: Number(table.lastInsertRowid),
      items: [pivo],
    });

    const deleted = memDb.prepare("SELECT * FROM tabs WHERE id = ?").get(temp.lastInsertRowid);
    const target = memDb
      .prepare("SELECT items FROM tabs WHERE id = ?")
      .get(table.lastInsertRowid) as { items: string };

    expect(deleted).toBeUndefined();
    expect(JSON.parse(target.items)).toEqual([pivo]);
  });

  it("does not duplicate items when saving onto the same active tab", () => {
    const now = "2026-12-10T18:00:00.000Z";
    const pivo = makeItem(1, "Pivo", 45);
    const kofola = makeItem(2, "Kofola", 40);

    const t1 = memDb
      .prepare(
        "INSERT INTO tabs (name, is_permanent, is_table, is_staff, created_at, updated_at, items) VALUES (?, 1, 1, 0, ?, ?, ?)",
      )
      .run("Stůl 1", now, now, JSON.stringify([pivo]));

    transferTabItems(memDb, {
      fromTabId: Number(t1.lastInsertRowid),
      toTabId: Number(t1.lastInsertRowid),
      items: [pivo, kofola],
    });

    const row = memDb
      .prepare("SELECT items FROM tabs WHERE id = ?")
      .get(t1.lastInsertRowid) as { items: string };
    expect(JSON.parse(row.items)).toEqual([pivo, kofola]);
  });

  it("transfers items from active tab to a newly created tab and clears source", () => {
    const now = "2026-12-10T18:00:00.000Z";
    const pivo = makeItem(1, "Pivo", 45);

    const t1 = memDb
      .prepare(
        "INSERT INTO tabs (name, is_permanent, is_table, is_staff, created_at, updated_at, items) VALUES (?, 1, 1, 0, ?, ?, ?)",
      )
      .run("Stůl 1", now, now, JSON.stringify([pivo]));

    const res = transferTabItems(memDb, {
      fromTabId: Number(t1.lastInsertRowid),
      newTab: { name: "Petr", is_permanent: 0, is_table: false, is_staff: false },
      items: [pivo],
    });

    const source = memDb
      .prepare("SELECT items FROM tabs WHERE id = ?")
      .get(t1.lastInsertRowid) as { items: string };
    const created = memDb
      .prepare("SELECT name, items FROM tabs WHERE id = ?")
      .get(res.targetTabId) as { name: string; items: string };

    expect(JSON.parse(source.items)).toEqual([]);
    expect(created.name).toBe("Petr");
    expect(JSON.parse(created.items)).toEqual([pivo]);
  });

  it("atomically saves receipt and deletes temporary tab", () => {
    const now = "2026-12-10T18:00:00.000Z";
    const pivo = makeItem(1, "Pivo", 45);
    const temp = memDb
      .prepare(
        "INSERT INTO tabs (name, is_permanent, is_table, is_staff, created_at, updated_at, items) VALUES (?, 0, 0, 0, ?, ?, ?)",
      )
      .run("Karel", now, now, JSON.stringify([pivo]));

    const res = createReceiptWithTabCleanup(memDb, {
      receipt: [pivo],
      issued_to: "Karel",
      payment_method: "Cash",
      is_staff: false,
      tab_id: Number(temp.lastInsertRowid),
      now: "2026-12-10T18:10:00.000Z",
    });

    const receiptRow = memDb
      .prepare("SELECT * FROM receipts WHERE id = ?")
      .get(res.id) as { issued_to: string; payment_method: string; items: string };
    const tabRow = memDb.prepare("SELECT * FROM tabs WHERE id = ?").get(temp.lastInsertRowid);

    expect(receiptRow.issued_to).toBe("Karel");
    expect(receiptRow.payment_method).toBe("Cash");
    expect(JSON.parse(receiptRow.items)).toEqual([pivo]);
    expect(tabRow).toBeUndefined();
  });

  it("atomically saves receipt and empties permanent table while updating updated_at", () => {
    const oldNow = "2026-12-09T10:00:00.000Z";
    const payNow = "2026-12-10T18:15:00.000Z";
    const pivo = makeItem(1, "Pivo", 45);
    const table = memDb
      .prepare(
        "INSERT INTO tabs (name, is_permanent, is_table, is_staff, created_at, updated_at, items) VALUES (?, 1, 1, 0, ?, ?, ?)",
      )
      .run("Stůl 5", oldNow, oldNow, JSON.stringify([pivo]));

    const res = createReceiptWithTabCleanup(memDb, {
      receipt: [pivo],
      issued_to: "Stůl 5",
      payment_method: "QR",
      is_staff: false,
      tab_id: Number(table.lastInsertRowid),
      now: payNow,
    });

    const receiptRow = memDb
      .prepare("SELECT payment_method FROM receipts WHERE id = ?")
      .get(res.id) as { payment_method: string };
    const tableRow = memDb
      .prepare("SELECT items, updated_at FROM tabs WHERE id = ?")
      .get(table.lastInsertRowid) as { items: string; updated_at: string };

    expect(receiptRow.payment_method).toBe("QR");
    expect(JSON.parse(tableRow.items)).toEqual([]);
    expect(tableRow.updated_at).toBe(payNow);
  });

  it("cascades category rename to items without affecting other categories", () => {
    const cat1 = memDb
      .prepare("INSERT INTO categories (name, color, icon, position) VALUES (?, ?, ?, ?)")
      .run("Nápoje", "#22c55e", "FaBeerMugEmpty", 1);
    memDb
      .prepare("INSERT INTO categories (name, color, icon, position) VALUES (?, ?, ?, ?)")
      .run("Jídlo", "#22c55e", "FaBurger", 2);

    memDb
      .prepare("INSERT INTO items (name, price, category, position) VALUES (?, ?, ?, ?)")
      .run("Pivo", 45, "Nápoje", 1);
    memDb
      .prepare("INSERT INTO items (name, price, category, position) VALUES (?, ?, ?, ?)")
      .run("Kofola", 40, "Nápoje", 2);
    memDb
      .prepare("INSERT INTO items (name, price, category, position) VALUES (?, ?, ?, ?)")
      .run("Klobása", 80, "Jídlo", 3);

    const res = updateCategoryWithCascade(memDb, {
      id: Number(cat1.lastInsertRowid),
      name: "Pití",
      color: "#3b82f6",
      icon: "FaGlassWater",
      position: 1,
    });
    expect(res.updated).toBe(true);

    const items = memDb
      .prepare("SELECT name, category FROM items ORDER BY position ASC")
      .all() as { name: string; category: string }[];
    expect(items).toEqual([
      { name: "Pivo", category: "Pití" },
      { name: "Kofola", category: "Pití" },
      { name: "Klobása", category: "Jídlo" },
    ]);

    const missing = updateCategoryWithCascade(memDb, {
      id: 9999,
      name: "Neexistuje",
    });
    expect(missing.updated).toBe(false);
  });
});

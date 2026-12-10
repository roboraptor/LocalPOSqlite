import type Database from "better-sqlite3";
import type { Item, Tab } from "@/types/db";

export class DbOperationError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "DbOperationError";
    this.status = status;
  }
}

export interface TransferTabPayload {
  fromTabId: number;
  toTabId?: number;
  newTab?: {
    name: string;
    is_permanent?: number | boolean;
    is_table?: boolean;
    is_staff?: boolean;
  };
  items: Item[];
  now?: string;
}

function parseTabItems(raw: unknown): Item[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Atomically transfers items from an active tab to another existing or newly created tab,
 * clearing permanent tabs or deleting temporary ones without duplicating items.
 */
export function transferTabItems(
  database: Database.Database,
  payload: TransferTabPayload,
): { targetTabId: number } {
  const tx = database.transaction(() => {
    const fromTab = database
      .prepare("SELECT * FROM tabs WHERE id = ?")
      .get(payload.fromTabId) as (Omit<Tab, "items"> & { items: string }) | undefined;

    if (!fromTab) {
      throw new DbOperationError("Zdrojový účet nebyl nalezen.", 404);
    }

    const now = payload.now ?? new Date().toISOString();
    const itemsToMove = Array.isArray(payload.items) ? payload.items : [];

    const clearOrDeleteSource = () => {
      if (fromTab.is_permanent || fromTab.is_table || fromTab.is_staff) {
        database
          .prepare("UPDATE tabs SET items = '[]', updated_at = ? WHERE id = ?")
          .run(now, fromTab.id);
      } else {
        database.prepare("DELETE FROM tabs WHERE id = ?").run(fromTab.id);
      }
    };

    if (payload.toTabId != null) {
      if (payload.toTabId === payload.fromTabId) {
        database
          .prepare("UPDATE tabs SET items = ?, updated_at = ? WHERE id = ?")
          .run(JSON.stringify(itemsToMove), now, fromTab.id);
        return { targetTabId: fromTab.id };
      }

      const toTab = database
        .prepare("SELECT id, items FROM tabs WHERE id = ?")
        .get(payload.toTabId) as { id: number; items: string } | undefined;

      if (!toTab) {
        throw new DbOperationError("Cílový účet nebyl nalezen.", 404);
      }

      const existingToItems = parseTabItems(toTab.items);
      const merged = [...existingToItems, ...itemsToMove];

      database
        .prepare("UPDATE tabs SET items = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(merged), now, toTab.id);
      clearOrDeleteSource();

      return { targetTabId: toTab.id };
    }

    if (payload.newTab) {
      const tabName = String(payload.newTab.name || "").trim();
      if (!tabName) {
        throw new DbOperationError("Název nového účtu je povinný.", 400);
      }

      const info = database
        .prepare(
          `
          INSERT INTO tabs (name, is_permanent, is_table, is_staff, created_at, updated_at, items)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `,
        )
        .run(
          tabName,
          payload.newTab.is_permanent ? 1 : 0,
          payload.newTab.is_table ? 1 : 0,
          payload.newTab.is_staff ? 1 : 0,
          now,
          now,
          JSON.stringify(itemsToMove),
        );

      clearOrDeleteSource();
      return { targetTabId: Number(info.lastInsertRowid) };
    }

    throw new DbOperationError("Chybí cílový účet (toTabId nebo newTab).", 400);
  });

  return tx();
}

export interface CreateReceiptPayload {
  receipt: Item[];
  issued_to?: string | null;
  payment_method?: string | null;
  is_staff?: boolean | number;
  tab_id?: number | null;
  eet_fik?: string | null;
  eet_bkp?: string | null;
  eet_pkp?: string | null;
  now?: string;
}

/**
 * Atomically inserts a receipt and settles (clears or deletes) the associated tab if provided.
 */
export function createReceiptWithTabCleanup(
  database: Database.Database,
  payload: CreateReceiptPayload,
): { id: number } {
  const tx = database.transaction(() => {
    const now = payload.now ?? new Date().toISOString();
    const info = database
      .prepare(
        `
        INSERT INTO receipts (created_at, issued_to, items, payment_method, is_staff, eet_fik, eet_bkp, eet_pkp)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(
        now,
        payload.issued_to || null,
        JSON.stringify(payload.receipt || []),
        payload.payment_method || null,
        payload.is_staff ? 1 : 0,
        payload.eet_fik || null,
        payload.eet_bkp || null,
        payload.eet_pkp || null,
      );

    if (payload.tab_id != null) {
      const tab = database
        .prepare("SELECT id, is_permanent, is_table, is_staff FROM tabs WHERE id = ?")
        .get(payload.tab_id) as
        | { id: number; is_permanent: number; is_table: number; is_staff: number }
        | undefined;

      if (tab) {
        if (tab.is_permanent || tab.is_table || tab.is_staff) {
          database
            .prepare("UPDATE tabs SET items = '[]', updated_at = ? WHERE id = ?")
            .run(now, tab.id);
        } else {
          database.prepare("DELETE FROM tabs WHERE id = ?").run(tab.id);
        }
      }
    }

    return { id: Number(info.lastInsertRowid) };
  });

  return tx();
}

export interface UpdateCategoryPayload {
  id: number;
  name: string;
  color?: string | null;
  icon?: string | null;
  position?: number;
}

/**
 * Updates a category and cascades any name change to items.category inside a single transaction.
 */
export function updateCategoryWithCascade(
  database: Database.Database,
  payload: UpdateCategoryPayload,
): { updated: boolean } {
  const tx = database.transaction(() => {
    const existing = database
      .prepare("SELECT name FROM categories WHERE id = ?")
      .get(payload.id) as { name: string } | undefined;

    if (!existing) {
      return { updated: false };
    }

    database
      .prepare("UPDATE categories SET name = ?, color = ?, icon = ?, position = ? WHERE id = ?")
      .run(
        payload.name,
        payload.color ?? null,
        payload.icon ?? null,
        payload.position || 0,
        payload.id,
      );

    if (existing.name !== payload.name) {
      database
        .prepare("UPDATE items SET category = ? WHERE category = ?")
        .run(payload.name, existing.name);
    }

    return { updated: true };
  });

  return tx();
}


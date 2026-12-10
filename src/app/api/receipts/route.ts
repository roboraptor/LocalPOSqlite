// c:\projects\LocalPOSjson\src\app\api\receipts\route.ts
import { NextRequest, NextResponse } from "next/server";
import db from "@/db";
import { createReceiptWithTabCleanup } from "@/lib/dbOps";
import { invalidateStockCache } from "@/lib/stock";

// GET - Načíst všechny účtenky (nebo odhad dalšího ID přes ?nextId=1)
export async function GET(req: NextRequest) {
  try {
    const nextIdParam = new URL(req.url).searchParams.get("nextId");
    if (nextIdParam === "1") {
      const row = db
        .prepare("SELECT IFNULL(MAX(id), 0) + 1 AS nextId FROM receipts")
        .get() as { nextId: number };
      return NextResponse.json({ nextId: row.nextId });
    }

    const receipts = db.prepare("SELECT * FROM receipts ORDER BY created_at DESC").all();

    // SQLite vrací JSON jako string, musíme ho parsovat pro frontend
    const parsed = receipts.map((r: any) => ({
      ...r,
      items: JSON.parse(r.items || "[]"),
    }));

    return NextResponse.json(parsed);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// POST - Uložit novou účtenku (volá POS stránka)
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { receipt, issued_to, payment_method, is_staff, tab_id, eet_fik, eet_bkp, eet_pkp } = body;

    const result = createReceiptWithTabCleanup(db, {
      receipt,
      issued_to,
      payment_method,
      is_staff,
      tab_id: tab_id != null ? Number(tab_id) : null,
      eet_fik,
      eet_bkp,
      eet_pkp,
    });
    invalidateStockCache();

    return NextResponse.json({ success: true, id: result.id });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// DELETE - Smazat účtenku (nebo všechny)
export async function DELETE(req: NextRequest) {
  try {
    const body = await req.json();
    const { id, all } = body;

    if (all) {
      db.prepare("DELETE FROM receipts").run();
      invalidateStockCache();
      return NextResponse.json({ success: true });
    }

    if (id) {
      const info = db.prepare("DELETE FROM receipts WHERE id = ?").run(id);
      if (info.changes === 0) {
        return NextResponse.json({ error: "Účtenka nenalezena" }, { status: 404 });
      }
      invalidateStockCache();
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Chybí parametry (id nebo all)" }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

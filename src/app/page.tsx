// c:\projects\LocalPOSjson\src\app\page.tsx
"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import * as Fa from "react-icons/fa6";
import Modal from "@/components/Modal";
import IconByName from "@/components/IconByName";
import { Item, Category, Tab } from "@/types/db";
import { QRCodeSVG } from "qrcode.react";
import { generateSpaydString, buildPayliboUrl } from "@/lib/spayd";
import { formatCurrency } from "@/lib/format";
import { formatStockNumber, hasItemStock, projectRemainingStockAfterAdd } from "@/lib/stock";
import { toasts } from "@/lib/toasts";

const modal_timeout = 3000;
const DRAFT_CART_KEY = "localpos_draft_cart_v1";

export default function PosPage() {
  // --- Data ---
  const [items, setItems] = useState<Item[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [tabsList, setTabsList] = useState<Tab[]>([]);
  const [loading, setLoading] = useState(true);

  // --- Košík ---
  const [receipt, setReceipt] = useState<Item[]>([]);
  const [selectedReceiptItemIdx, setSelectedReceiptItemIdx] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<Tab | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const initialLoadDoneRef = useRef(false);

  // --- Modals State ---
  const [savedModalOpen, setSavedModalOpen] = useState(false);
  const [lastPaymentMethod, setLastPaymentMethod] = useState<string>("Cash");
  const hideTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const [showCustomModal, setShowCustomModal] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customPrice, setCustomPrice] = useState("");

  const [showNameModal, setShowNameModal] = useState(false);
  const [showTableModal, setShowTableModal] = useState(false);
  const [showStaffModal, setShowStaffModal] = useState(false);
  const [tabInputName, setTabInputName] = useState("");

  const [showQRModal, setShowQRModal] = useState(false);
  const [externalQrFailed, setExternalQrFailed] = useState(false);
  const [nextReceiptId, setNextReceiptId] = useState<string>("");
  const [generalSettings, setGeneralSettings] = useState<any>({});

  // --- Načtení dat při startu ---
  const fetchAllData = async () => {
    let loadedTabs: Tab[] = [];
    try {
      const [itemsRes, catsRes, tabsRes, generalRes] = await Promise.all([
        fetch("/api/items"),
        fetch("/api/categories"),
        fetch("/api/tabs", { cache: "no-store" }),
        fetch("/api/general"),
      ]);

      if (itemsRes.ok) setItems(await itemsRes.json());
      if (catsRes.ok) setCategories(await catsRes.json());
      if (tabsRes.ok) {
        loadedTabs = await tabsRes.json();
        setTabsList(loadedTabs);
      }
      if (generalRes.ok) setGeneralSettings(await generalRes.json());
    } catch (error) {
      console.error("Chyba načítání dat:", error);
    } finally {
      if (!initialLoadDoneRef.current) {
        initialLoadDoneRef.current = true;
        try {
          const rawDraft = localStorage.getItem(DRAFT_CART_KEY);
          if (rawDraft) {
            const parsed = JSON.parse(rawDraft);
            if (Array.isArray(parsed?.receipt)) {
              setReceipt(parsed.receipt);
            }
            if (parsed?.activeTabId != null) {
              const foundTab = loadedTabs.find((t) => t.id === parsed.activeTabId) ?? null;
              setActiveTab(foundTab);
            }
          }
        } catch {
          // ignore malformed localStorage draft
        }
        setDraftRestored(true);
      }
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAllData();
  }, []);

  useEffect(() => {
    if (!draftRestored) return;
    try {
      if (receipt.length === 0 && !activeTab) {
        localStorage.removeItem(DRAFT_CART_KEY);
      } else {
        localStorage.setItem(
          DRAFT_CART_KEY,
          JSON.stringify({ receipt, activeTabId: activeTab?.id ?? null }),
        );
      }
    } catch {
      // ignore storage errors
    }
  }, [receipt, activeTab, draftRestored]);

  useEffect(() => {
    if (receipt.length === 0) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [receipt.length]);

  // --- Logika košíku ---
  const addItem = (item: Item) => {
    const projected = projectRemainingStockAfterAdd(item, receipt, activeTab?.items ?? []);
    if (projected !== null && projected <= 0) {
      toasts.warning(
        `${item.name}: sklad vyčerpán (zbývá ${formatStockNumber(projected)} ${item.stock_unit || "ks"})`,
      );
    }
    setReceipt((r) => [...r, item]);
  };
  const clearReceipt = () => {
    setReceipt([]);
    setSelectedReceiptItemIdx(null);
    setActiveTab(null);
    try {
      localStorage.removeItem(DRAFT_CART_KEY);
    } catch {
      // ignore storage errors
    }
  };
  const removeItem = (indexToRemove: number) =>
    setReceipt((r) => r.filter((_, idx) => idx !== indexToRemove));

  const total = receipt.reduce((sum, item) => sum + (item.price || 0), 0);
  const currency = generalSettings?.currency || "CZK";
  const fmt = (amount: number) => formatCurrency(amount, currency);

  const tables = useMemo(() => tabsList.filter((t) => t.is_table), [tabsList]);
  const staffTabs = useMemo(() => tabsList.filter((t) => !t.is_table && t.is_staff), [tabsList]);
  const regularTabs = useMemo(() => tabsList.filter((t) => !t.is_table && !t.is_staff), [tabsList]);

  const vs = generalSettings?.trx_vs_enabled && nextReceiptId ? nextReceiptId : undefined;

  const spaydString = useMemo(() => {
    if (!generalSettings?.bank_iban || receipt.length === 0) return "";
    return generateSpaydString({
      iban: generalSettings.bank_iban,
      amount: total,
      currency,
      vs,
      msg: generalSettings.trx_msg || "Platba",
      ks: generalSettings.trx_ks || "0308",
    });
  }, [generalSettings, total, receipt, currency, vs]);

  const externalQrUrl = useMemo(() => {
    if (
      !generalSettings?.bank_iban ||
      !generalSettings?.use_external_qr_api ||
      receipt.length === 0
    )
      return null;

    return buildPayliboUrl("image", {
      iban: generalSettings.bank_iban,
      amount: total,
      currency,
      vs,
      ks: generalSettings.trx_ks || undefined,
      msg: generalSettings.trx_msg || "Platba",
      size: 256,
      branding: true,
    });
  }, [generalSettings, total, receipt, currency, vs]);

  const openQRModal = async () => {
    setExternalQrFailed(false);
    if (generalSettings?.trx_vs_enabled) {
      try {
        const res = await fetch("/api/receipts?nextId=1", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          setNextReceiptId(data?.nextId ? String(data.nextId) : "");
        }
      } catch (err) {
        console.error("Nepodařilo se načíst další ID účtenky:", err);
      }
    } else {
      setNextReceiptId("");
    }
    setShowQRModal(true);
  };

  useEffect(() => {
    setExternalQrFailed(false);
  }, [externalQrUrl, showQRModal]);

  // --- Synchronizace s klientským displejem ---
  useEffect(() => {
    const syncCustomerDisplay = async () => {
      try {
        const res = await fetch("/api/customer-display/update", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            receipt,
            activeTab,
            showQRModal,
            spaydString,
            externalQrUrl,
            status: savedModalOpen ? "completed" : "pending",
          }),
        });
        if (!res.ok) {
          console.warn(
            "[POS Sync] Failed to update customer display:",
            res.status,
            await res.text(),
          );
        }
      } catch (err) {
        console.error("[POS Sync] Error syncing customer display:", err);
      }
    };
    syncCustomerDisplay();
  }, [receipt, activeTab, showQRModal, spaydString, externalQrUrl, savedModalOpen]);

  // --- Custom Item Logic ---
  const addCustomItem = () => {
    const name = customName.trim();
    const normalized = String(customPrice).replace(",", ".").trim();
    const priceNum = normalized === "" ? NaN : Number(normalized);

    if (!name) return alert("Zadej název položky.");
    if (!Number.isFinite(priceNum)) return alert("Cena musí být číslo.");

    // Vytvoříme dočasný objekt Item (id nastavíme záporné nebo náhodné, aby se nepletlo s DB)
    const customItem: Item = {
      id: -Date.now(),
      name,
      price: priceNum,
      category: "Ostatní",
      position: 999,
      icon: "FaRegSquarePlus",
    };

    addItem(customItem);
    setCustomName("");
    setCustomPrice("");
    setShowCustomModal(false);
  };

  // --- Tab / Table Logic ---
  const handleSelectTab = async (tab: Tab) => {
    if (submittingRef.current) return;

    if (activeTab && tab.id === activeTab.id) {
      await handleSaveTab(activeTab.id, receipt);
      setShowNameModal(false);
      setShowTableModal(false);
      setShowStaffModal(false);
      return;
    }

    if (activeTab && receipt.length > 0) {
      if (!confirm(`Přesunout položky z "${activeTab.name}" na "${tab.name}"?`)) {
        return;
      }

      submittingRef.current = true;
      setIsSubmitting(true);
      try {
        const res = await fetch("/api/tabs", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fromTabId: activeTab.id,
            toTabId: tab.id,
            items: receipt,
          }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "Chyba při přesunu tabu.");
        }

        await fetchAllData();
        clearReceipt();
      } catch (e: any) {
        alert(e.message || "Chyba při přesunu tabu.");
        return;
      } finally {
        submittingRef.current = false;
        setIsSubmitting(false);
      }
    } else if (receipt.length > 0) {
      // Pokud máme něco v košíku (bez aktivního tabu), tak to přidáme k tabu a uložíme (Odložíme)
      const mergedItems = [...tab.items, ...receipt];
      await handleSaveTab(tab.id, mergedItems);
    } else {
      // Jinak tab načteme k úpravě
      setActiveTab(tab);
      setReceipt(tab.items);
    }

    setShowNameModal(false);
    setShowTableModal(false);
    setShowStaffModal(false);
  };

  const handleCreateNewTab = async (isTable: boolean, forcedName?: string) => {
    if (submittingRef.current) return;
    const name = (forcedName || tabInputName).trim();
    if (!name) return alert("Zadej název.");

    const isTransfer = Boolean(activeTab && receipt.length > 0);
    if (
      isTransfer &&
      !confirm(`Přesunout položky z "${activeTab!.name}" na nový účet "${name}"?`)
    ) {
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const res = isTransfer
        ? await fetch("/api/tabs", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              fromTabId: activeTab!.id,
              newTab: {
                name,
                is_permanent: isTable ? 1 : 0,
                is_table: isTable,
                is_staff: false,
              },
              items: receipt,
            }),
          })
        : await fetch("/api/tabs", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name,
              is_permanent: isTable ? 1 : 0,
              is_table: isTable,
              is_staff: false,
              items: receipt, // uloží se rovnou i s aktuálním košíkem, ať je prázdný nebo ne
            }),
          });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Chyba při ukládání tabu.");
      }

      await fetchAllData();
      clearReceipt();
      setShowNameModal(false);
      setShowTableModal(false);
      setShowStaffModal(false);
      setTabInputName("");
    } catch (e: any) {
      alert(e.message || "Chyba");
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleSaveTab = async (id?: number, itemsToSave?: Item[]) => {
    if (submittingRef.current) return;
    const tabId = id || activeTab?.id;
    if (!tabId) return;

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/tabs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: tabId,
          items: itemsToSave || receipt,
        }),
      });
      if (!res.ok) throw new Error("Chyba při aktualizaci tabu.");

      await fetchAllData();
      clearReceipt();
    } catch (e: any) {
      alert(e.message || "Chyba");
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  // --- Uložení účtenky (Checkout) ---
  const saveReceipt = async (paymentMethod: string = "Cash"): Promise<boolean> => {
    if (submittingRef.current) return false;
    if (receipt.length === 0) {
      alert("Účtenka je prázdná.");
      return false;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/receipts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          receipt,
          issued_to: activeTab ? activeTab.name : null,
          payment_method: paymentMethod,
          is_staff: activeTab ? Boolean(activeTab.is_staff) : false,
          tab_id: activeTab ? activeTab.id : null,
        }),
      });

      if (!res.ok) throw new Error("Chyba při ukládání.");
      const savedData = await res.json().catch(() => ({}));

      if (
        paymentMethod === "QR" &&
        vs &&
        savedData?.id != null &&
        String(savedData.id) !== String(vs)
      ) {
        toasts.warning(`Účtenka uložena pod #${savedData.id}, QR kód měl VS ${vs}.`);
      }

      await fetchAllData();
      clearReceipt();

      setLastPaymentMethod(paymentMethod);
      setSavedModalOpen(true);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => setSavedModalOpen(false), modal_timeout + 100); // Add a small buffer for the animation
      return true;
    } catch (e: any) {
      alert(e.message || "Chyba při ukládání.");
      return false;
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  // --- Render ---
  if (loading) {
    return (
      <div className="mainLayout">
        <div className="leftColumn">
          <div className="container" style={{ textAlign: "center", marginTop: 50 }}>
            <div className="card skeleton"></div>
            <div className="card skeleton"></div>
          </div>
        </div>
        <aside className="receiptColumn">
          <div className=" skeleton"></div>
        </aside>
      </div>
    );
  }

  // Seskupení položek podle kategorií (načtených z DB)
  const groupedItems = categories.map((cat) => ({
    ...cat,
    items: items.filter((i) => (i.category || "Ostatní") === cat.name),
  }));

  // Přidáme skupinu pro položky, které nemají kategorii z DB (fallback)
  const knownCategories = new Set(categories.map((c) => c.name));
  const orphans = items.filter((i) => !knownCategories.has(i.category));
  if (orphans.length > 0) {
    groupedItems.push({
      id: 999,
      name: "Nezařazené",
      color: "",
      icon: "FaCubes",
      position: 999,
      items: orphans,
    });
  }

  return (
    <div className="mainLayout">
      {/* Levý sloupec - Položky */}
      <div className="leftColumn">
        <div className="container" style={{ margin: 0, padding: 0 }}>
          {groupedItems.map(
            (group) =>
              group.items.length > 0 && (
                <section key={group.id} style={{ marginBottom: 10 }}>
                  <h2 className="sectionTitle">
                    <IconByName name={group.icon} fallback={Fa.FaCubes} size={18} />
                    <span>{group.name}</span>
                  </h2>
                  <div className="buttons">
                    {group.items.map((item) => {
                      const hasStock = hasItemStock(item);
                      const percent = hasStock ? (item.stock_percent ?? 100) : 0;
                      const remaining = hasStock
                        ? (item.stock_remaining ?? item.stock_initial ?? 0)
                        : 0;
                      const isEmpty = hasStock && remaining <= 0;
                      const barColor =
                        percent > 25
                          ? "rgba(255, 255, 255, 0.92)"
                          : percent > 10
                            ? "#facc15"
                            : "#ef4444";
                      const stockTitle = hasStock
                        ? `Sklad: ${formatStockNumber(remaining)} / ${formatStockNumber(item.stock_initial!)} ${item.stock_unit || "ks"}`
                        : undefined;

                      return (
                        <button
                          key={item.id}
                          className="btn-items btn-success btn-items--tri"
                          onClick={() => addItem(item)}
                          title={stockTitle}
                        >
                          <div className="btn-items__title">{item.name}</div>
                          <div className="btn-items__icon">
                            <IconByName name={item.icon} fallback={Fa.FaUtensils} size={null} />
                          </div>
                          <div className="btn-items__price">{fmt(item.price)}</div>
                          {hasStock && (
                            <div className="btn-items__stock-bar">
                              <div
                                className="btn-items__stock-fill"
                                style={{ width: `${percent}%`, backgroundColor: barColor }}
                              />
                            </div>
                          )}
                          {isEmpty && (
                            <span className="btn-items__stock-empty" aria-label="Vyprodáno">
                              <Fa.FaTriangleExclamation />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              ),
          )}

          <h2 className="sectionTitle">
            <Fa.FaGear size={18} />
            <span>Možnosti</span>
          </h2>
          <div className="buttons">
            <button
              className="btn btn-warning btn-items--tri"
              onClick={() => setShowCustomModal(true)}
            >
              <div className="btn-items__title">
                Vlastní
                <br />
                položka
              </div>
              <div className="btn-items__icon">
                <Fa.FaRegSquarePlus />
              </div>
            </button>
            <button
              className="btn btn-warning btn-items--tri"
              onClick={() => setShowNameModal(true)}
            >
              <div className="btn-items__title">Na účet</div>
              <div className="btn-items__icon">
                <Fa.FaUser />
              </div>
            </button>
            {tables.length > 0 && (
              <button
                className="btn btn-warning btn-items--tri"
                onClick={() => setShowTableModal(true)}
              >
                <div className="btn-items__title">Na stůl</div>
                <div className="btn-items__icon">
                  <Fa.FaChair />
                </div>
              </button>
            )}
            {staffTabs.length > 0 && (
              <button
                className="btn btn-warning btn-items--tri"
                onClick={() => setShowStaffModal(true)}
              >
                <div className="btn-items__title">Na staff</div>
                <div className="btn-items__icon">
                  <Fa.FaUserTie />
                </div>
              </button>
            )}
            {activeTab && (
              <button
                className="btn btn-primary btn-items--tri"
                onClick={() => handleSaveTab()}
                disabled={isSubmitting}
              >
                <div className="btn-items__title">Odložit</div>
                <div className="btn-items__icon">
                  <Fa.FaFloppyDisk />
                </div>
              </button>
            )}
            <button
              className="btn btn-primary btn-items--tri"
              onClick={() => saveReceipt("Cash")}
              disabled={isSubmitting || receipt.length === 0}
            >
              <div className="btn-items__title">{activeTab ? "Zaplatit účet" : "Zaplatit"}</div>
              <div className="btn-items__icon">
                <Fa.FaMoneyBill />
              </div>
            </button>
            <button
              className="btn btn-primary btn-items--tri"
              onClick={openQRModal}
              disabled={isSubmitting || receipt.length === 0}
            >
              <div className="btn-items__title">Zaplatit QR</div>
              <div className="btn-items__icon">
                <Fa.FaQrcode />
              </div>
            </button>
            <button
              className="btn btn-danger btn-items--tri"
              onClick={clearReceipt}
              disabled={isSubmitting || (receipt.length === 0 && !activeTab)}
            >
              <div className="btn-items__title">{activeTab ? "Zrušit" : "Vyprázdnit"}</div>
              <div className="btn-items__icon">
                <Fa.FaTrashCan />
              </div>
            </button>
          </div>
        </div>
      </div>

      {/* Pravý sloupec - Účtenka */}
      <aside className="receiptColumn">
        <div className="receipt">
          <h3 className="receipt__title">
            Účtenka{" "}
            {activeTab &&
              `(${activeTab.is_table ? "Stůl" : activeTab.is_staff ? "Staff" : "Účet"}: ${activeTab.name})`}
          </h3>

          {receipt.length === 0 ? (
            <p className="muted">Zatím prázdná.</p>
          ) : (
            <>
              {receipt.map((item, idx) => (
                <div
                  key={`${item.id}-${idx}`}
                  className="receipt__row"
                  onClick={() =>
                    setSelectedReceiptItemIdx(idx === selectedReceiptItemIdx ? null : idx)
                  }
                  style={{ cursor: "pointer" }}
                >
                  <span className="receipt__name">{item.name}</span>
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <span className="receipt__price">{fmt(item.price || 0)}</span>
                    {selectedReceiptItemIdx === idx && (
                      <button
                        className="btn btn-danger"
                        style={{
                          padding: "6px 10px",
                          height: "auto",
                          display: "flex",
                          alignItems: "center",
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeItem(idx);
                          setSelectedReceiptItemIdx(null);
                        }}
                      >
                        <Fa.FaTrashCan size={18} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
              <div className="receipt__total">
                <span>Celkem</span>
                <span>{fmt(total)}</span>
              </div>
            </>
          )}
        </div>
      </aside>

      {/* Modals */}
      <Modal
        open={showCustomModal}
        onClose={() => setShowCustomModal(false)}
        title="Vlastní položka"
      >
        <div className="formRow">
          <label className="label">Název</label>
          <input
            className="input"
            autoFocus
            value={customName}
            onChange={(e) => setCustomName(e.target.value)}
          />
        </div>
        <div className="formRow">
          <label className="label">Cena</label>
          <input
            className="input"
            inputMode="numeric"
            value={customPrice}
            onChange={(e) => setCustomPrice(e.target.value)}
          />
        </div>
        <div className="modalActions">
          <button className="btn btn-success" onClick={addCustomItem}>
            Přidat
          </button>
          <button className="btn btn-ghost" onClick={() => setShowCustomModal(false)}>
            Zrušit
          </button>
        </div>
      </Modal>

      <Modal open={showNameModal} onClose={() => setShowNameModal(false)} title="Na Účet">
        <div className="formRow">
          <label className="label">Nový účet (Jméno)</label>
          <div style={{ display: "flex", gap: "10px" }}>
            <input
              className="input"
              autoFocus
              value={tabInputName}
              onChange={(e) => setTabInputName(e.target.value)}
              placeholder="např. Karel..."
            />
            <button
              className="btn btn-success"
              onClick={() => handleCreateNewTab(false)}
              disabled={isSubmitting}
            >
              Vytvořit
            </button>
          </div>
        </div>

        {regularTabs.length > 0 && (
          <div style={{ marginTop: "20px" }}>
            <h4 style={{ marginBottom: "10px" }}>Otevřené účty:</h4>
            <div
              className="grid-tiny"
              style={{ gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))" }}
            >
              {regularTabs.map((tab) => {
                const isCurrentActive = activeTab?.id === tab.id;
                return (
                  <button
                    key={tab.id}
                    className={`btn ${isCurrentActive ? "btn-primary" : "btn-warning"}`}
                    onClick={() => handleSelectTab(tab)}
                    disabled={isSubmitting}
                    style={{
                      height: "60px",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      outline: isCurrentActive ? "2px solid #fff" : undefined,
                    }}
                  >
                    <strong>
                      {tab.name}
                      {isCurrentActive ? " (Aktivní)" : ""}
                    </strong>
                    <small>
                      {fmt(tab.items.reduce((acc: number, i: Item) => acc + (i.price || 0), 0))}
                    </small>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className="modalActions" style={{ marginTop: "20px" }}>
          <button
            className="btn btn-ghost"
            onClick={() => {
              setTabInputName("");
              setShowNameModal(false);
            }}
          >
            Zavřít
          </button>
        </div>
      </Modal>

      {[
        {
          open: showTableModal,
          onClose: () => {
            setTabInputName("");
            setShowTableModal(false);
          },
          title: "Na Stůl",
          heading: "Výběr stolu:",
          list: tables,
          emptyText: "Zatím nejsou vytvořeny žádné stoly. Lze je přidat v administraci stolů.",
        },
        {
          open: showStaffModal,
          onClose: () => setShowStaffModal(false),
          title: "Na Staff",
          heading: "Výběr staff účtu:",
          list: staffTabs,
          emptyText: "Zatím nejsou vytvořeny žádné staff účty. Lze je přidat v nastavení.",
        },
      ].map((picker) => (
        <Modal
          key={picker.title}
          open={picker.open}
          onClose={picker.onClose}
          title={picker.title}
        >
          {picker.list.length > 0 ? (
            <div>
              <h4 style={{ marginBottom: "10px" }}>{picker.heading}</h4>
              <div
                className="grid-tiny"
                style={{ gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))" }}
              >
                {picker.list.map((tab) => {
                  const isCurrentActive = activeTab?.id === tab.id;
                  const tabTotal = tab.items.reduce(
                    (acc: number, i: Item) => acc + (i.price || 0),
                    0,
                  );
                  return (
                    <button
                      key={tab.id}
                      className={`btn ${isCurrentActive ? "btn-primary" : tabTotal > 0 ? "btn-danger" : "btn-success"}`}
                      onClick={() => handleSelectTab(tab)}
                      disabled={isSubmitting}
                      style={{
                        height: "60px",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        outline: isCurrentActive ? "2px solid #fff" : undefined,
                      }}
                    >
                      <strong>
                        {tab.name}
                        {isCurrentActive ? " (Aktivní)" : ""}
                      </strong>
                      {tabTotal > 0 ? <small>{fmt(tabTotal)}</small> : <small>Volný</small>}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="muted">{picker.emptyText}</p>
          )}
          <div className="modalActions" style={{ marginTop: "20px" }}>
            <button className="btn btn-ghost" onClick={picker.onClose}>
              Zavřít
            </button>
          </div>
        </Modal>
      ))}

      <Modal open={savedModalOpen} onClose={() => setSavedModalOpen(false)} title="Hotovo">
        <div style={{ textAlign: "center", fontSize: "3rem" }}>✅</div>
        <p style={{ textAlign: "center" }}>Účtenka uložena.</p>

        <div className="unloading-bar-container">
          <div
            className="unloading-bar"
            style={{ "--unload-duration": `${modal_timeout}ms` } as React.CSSProperties}
          />
        </div>

        <div className="modalActions ">
          <button
            className="btn btn-success btn-items--tri"
            onClick={() => setSavedModalOpen(false)}
          >
            <div className="btn-items__title">Zaplaceno</div>
            <div className="btn-items__icon">
              {lastPaymentMethod === "QR" ? <Fa.FaQrcode /> : <Fa.FaMoneyBill />}
            </div>
          </button>
        </div>
      </Modal>

      <Modal
        open={showQRModal}
        onClose={() => {
          if (!isSubmitting) setShowQRModal(false);
        }}
        title="QR Platba"
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "20px",
            padding: "20px 0",
          }}
        >
          {spaydString ? (
            <>
              <div style={{ background: "white", padding: "16px", borderRadius: "8px" }}>
                {externalQrUrl && !externalQrFailed ? (
                  <img
                    src={externalQrUrl}
                    alt="QR Platba"
                    width={256}
                    height={256}
                    onError={() => setExternalQrFailed(true)}
                  />
                ) : (
                  <QRCodeSVG value={spaydString} size={256} />
                )}
              </div>
              <div style={{ textAlign: "center" }}>
                <h3 style={{ margin: "0 0 10px 0" }}>K úhradě: {fmt(total)}</h3>
                {vs && (
                  <p style={{ margin: "0 0 6px 0", fontWeight: 600 }}>VS: {vs}</p>
                )}
                <p style={{ margin: 0, color: "#666" }}>Oskenujte QR kód v bankovní aplikaci.</p>
              </div>
            </>
          ) : (
            <p className="muted">Není nastaven IBAN pro platby, nebo je účtenka prázdná.</p>
          )}
        </div>
        <div className=" modalActions">
          <button
            className="btn btn-success btn-items--tri "
            disabled={isSubmitting}
            onClick={async () => {
              const ok = await saveReceipt("QR");
              if (ok) setShowQRModal(false);
            }}
          >
            <div className="btn-items__title">Zaplaceno</div>
            <div className="btn-items__icon">
              <Fa.FaQrcode />
            </div>
          </button>
          <button
            className="btn btn-ghost btn-items--tri"
            disabled={isSubmitting}
            onClick={() => setShowQRModal(false)}
          >
            <div className="btn-items__title">Zrušit</div>
            <div className="btn-items__icon">
              <Fa.FaTrashCan />
            </div>
          </button>
        </div>
      </Modal>
    </div>
  );
}

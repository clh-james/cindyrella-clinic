/* eslint-disable @next/next/no-img-element */
"use client";

import Link from "next/link";
import { useState, useMemo, useEffect } from "react";
import type { } from "@/lib/supabase/types";
import { 
  ShoppingCart, Minus, Plus, CreditCard, Banknote, ScanLine, Landmark,
  Loader2, Search, X, CheckCircle2,
  Trash2, AlertTriangle, Package as PackageIcon,
  BriefcaseMedical, User, History, ReceiptText, Printer, Bluetooth, Scale,
  UserCheck, Users, Sparkles
} from "lucide-react";
import { processPOSWalkin, processPOSRetail, getRecentTransactions } from "./actions";
import { setAppointmentHandler, setAppointmentHandlers, type HandlerAssignment } from "@/app/admin/actions";
import toast from "react-hot-toast";
import { 
  printViaBluetooth, 
  isWebBluetoothSupported, 
  connectBluetoothPrinter,
  type ReceiptPayload 
} from "@/lib/bluetooth-printer";

export function POSClient({ 
  treatments, 
  inventory, 
  branches,
  staffList = [],
  staffBranchId,
  cashierName
}: { 
  treatments: { id: string; name: string; category: string; session_price: number; image_url?: string; handled_by?: string | null }[], 
  inventory: { id: string; name: string; category: string; retail_price?: number; current_stock: number; low_stock_threshold: number; image_url?: string }[], 
  branches: { id: string; name: string; address?: string; phone?: string }[],
  staffList?: { id: string; full_name: string; role?: string; branch_id?: string | null }[],
  staffBranchId?: string | null;
  cashierName?: string;
}) {
  const [mode, setMode] = useState<"walkin" | "retail">("walkin");
  const [paymentMode, setPaymentMode] = useState<"full" | "partial" | "credit">("full");
  const [partialPaymentAmount, setPartialPaymentAmount] = useState("");
  const [cart, setCart] = useState<{ id: string; name: string; price: number; quantity: number; maxStock?: number; isVariablePrice?: boolean }[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "card" | "maya" | "bank_transfer">("cash");
  const [useSplitPayment, setUseSplitPayment] = useState(false);
  const [splitCash, setSplitCash] = useState("");
  const [splitMaya, setSplitMaya] = useState("");
  const [splitBank, setSplitBank] = useState("");
  const [splitCard, setSplitCard] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [clientClassification, setClientClassification] = useState<"walk-in" | "booked" | "boosting_from_main">("walk-in");
  const [handledBy, setHandledBy] = useState<string>("");
  const [assistantHandlers, setAssistantHandlers] = useState<{ staffId: string; splitPercent: number }[]>([]);
  const [primaryHandlerSplit, setPrimaryHandlerSplit] = useState<number>(100);
  const [selectedBranch, setSelectedBranch] = useState(staffBranchId || branches[0]?.id || "");

  const handleSetPrimaryHandler = (staffId: string) => {
    setHandledBy(staffId);
    if (!staffId) {
      setAssistantHandlers([]);
      setPrimaryHandlerSplit(100);
    } else if (assistantHandlers.length === 0) {
      setPrimaryHandlerSplit(100);
    }
  };

  const handleAddAssistant = () => {
    if (assistantHandlers.length === 0) {
      setAssistantHandlers([{ staffId: "", splitPercent: 30 }]);
      setPrimaryHandlerSplit(70); // Option 2: 70/30 default
    } else if (assistantHandlers.length === 1) {
      setAssistantHandlers([...assistantHandlers, { staffId: "", splitPercent: 20 }]);
      setPrimaryHandlerSplit(60); // 60/20/20 default
    }
  };

  const handleRemoveAssistant = (index: number) => {
    const updated = assistantHandlers.filter((_, i) => i !== index);
    setAssistantHandlers(updated);
    if (updated.length === 0) {
      setPrimaryHandlerSplit(100);
    } else if (updated.length === 1) {
      setPrimaryHandlerSplit(70);
      setAssistantHandlers([{ ...updated[0], splitPercent: 30 }]);
    }
  };

  const handleUpdateAssistantStaff = (index: number, staffId: string) => {
    setAssistantHandlers(prev => prev.map((a, i) => i === index ? { ...a, staffId } : a));
  };

  const applySplitPreset = (primaryPct: number, asstPcts: number[]) => {
    setPrimaryHandlerSplit(primaryPct);
    setAssistantHandlers(prev =>
      prev.map((a, i) => ({ ...a, splitPercent: asstPcts[i] || 20 }))
    );
  };

  const handleClearHandlers = () => {
    setHandledBy("");
    setAssistantHandlers([]);
    setPrimaryHandlerSplit(100);
  };

  const allHandlersPayload: HandlerAssignment[] = useMemo(() => {
    if (!handledBy) return [];
    const validAssistants = assistantHandlers.filter(a => Boolean(a.staffId));
    if (validAssistants.length === 0) {
      return [{ staffId: handledBy, role: "primary", splitPercent: 100 }];
    }
    return [
      { staffId: handledBy, role: "primary", splitPercent: primaryHandlerSplit },
      ...validAssistants.map(a => ({
        staffId: a.staffId,
        role: "assistant" as const,
        splitPercent: a.splitPercent,
      })),
    ];
  }, [handledBy, assistantHandlers, primaryHandlerSplit]);

  const attendingStaffSummary = useMemo(() => {
    if (!handledBy) return "";
    const primaryStaff = staffList.find(s => s.id === handledBy);
    const primaryName = primaryStaff?.full_name || "Lead Therapist";

    const validAssistants = assistantHandlers.filter(a => Boolean(a.staffId));
    if (validAssistants.length === 0) {
      return primaryName;
    }

    const asstSummary = validAssistants.map(a => {
      const s = staffList.find(st => st.id === a.staffId);
      return `${s?.full_name || "Assistant"} (Asst ${a.splitPercent}%)`;
    }).join(", ");

    return `${primaryName} (Lead ${primaryHandlerSplit}%), ${asstSummary}`;
  }, [handledBy, assistantHandlers, primaryHandlerSplit, staffList]);

  // Prioritize active branch staff at top of selection
  const sortedStaffList = useMemo(() => {
    return [...staffList].sort((a, b) => {
      const aCurrentBranch = a.branch_id === selectedBranch;
      const bCurrentBranch = b.branch_id === selectedBranch;
      if (aCurrentBranch && !bCurrentBranch) return -1;
      if (!aCurrentBranch && bCurrentBranch) return 1;
      return a.full_name.localeCompare(b.full_name);
    });
  }, [staffList, selectedBranch]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  // Classification helpers
  const getClassificationLabel = (c?: string | null) => {
    const norm = (c || "").trim().toLowerCase();
    if (norm === "booked") return "Booked";
    if (norm.includes("boost")) return "Boosting from Main";
    return "Walk-in";
  };

  const getClassificationBadgeClass = (c?: string | null) => {
    const norm = (c || "").trim().toLowerCase();
    if (norm === "booked") return "bg-indigo-50 text-indigo-700 border-indigo-200";
    if (norm.includes("boost")) return "bg-purple-50 text-purple-700 border-purple-200";
    return "bg-sky-50 text-sky-700 border-sky-200";
  };
  
  // Search & Filter
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  
  // Payment Flow States
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [cashReceived, setCashReceived] = useState<number | "">("");
  const [referenceNumber, setReferenceNumber] = useState("");
  
  const PAYMENT_METHOD_OPTIONS = [
    { id: "cash", label: "Cash", icon: Banknote },
    { id: "card", label: "Card", icon: CreditCard },
    { id: "maya", label: "Maya/GCash", icon: ScanLine },
    { id: "bank_transfer", label: "Bank Transfer", icon: Landmark },
  ] as const;

  const PAYMENT_METHOD_LABELS: Record<string, string> = {
    cash: "Cash",
    card: "Card",
    credit_card: "Card",
    maya: "Maya / GCash",
    bank_transfer: "Bank Transfer",
    gcash: "GCash",
  };

  // Payment Method formatting helper
  const getPaymentMethodLabel = (method: string) =>
    PAYMENT_METHOD_LABELS[method] || method.replace(/_/g, " ");

  // Success Flow State
  const [successData, setSuccessData] = useState<{
    referenceNumber: string;
    totalPaid: number;
    remainingBalance: number;
    paymentMethod: string;
    paymentReference?: string;
    change: number;
    customerName: string;
    clientClassification: "walk-in" | "booked" | "boosting_from_main";
    handledByName?: string | null;
  } | null>(null);

  // History State
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [updatingTxId, setUpdatingTxId] = useState<string | null>(null);
  const [transactions, setTransactions] = useState<{ 
    id?: string;
    reference_number: string; 
    type: string; 
    date: Date; 
    method: string; 
    amount: number;
    client_classification?: string;
    handled_by_id?: string | null;
    handled_by_name?: string | null;
  }[]>([]);

  // Thermal Printer & Auto-Print States
  const [autoPrint, setAutoPrint] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("cindyrella_pos_autoprint");
      return saved !== null ? saved === "true" : true;
    }
    return true;
  });
  const [printerName, setPrinterName] = useState<string | null>(null);
  const [isPrinterConnecting, setIsPrinterConnecting] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [printStatus, setPrintStatus] = useState<string | null>(null);
  const [lastReceiptPayload, setLastReceiptPayload] = useState<ReceiptPayload | null>(null);
  const [webBluetoothSupported, setWebBluetoothSupported] = useState<boolean>(true);

  useEffect(() => {
    setWebBluetoothSupported(isWebBluetoothSupported());
  }, []);

  const handleToggleAutoPrint = (enabled: boolean) => {
    setAutoPrint(enabled);
    if (typeof window !== "undefined") {
      localStorage.setItem("cindyrella_pos_autoprint", String(enabled));
    }
  };

  const handleConnectPrinter = async () => {
    if (!webBluetoothSupported) {
      alert("Web Bluetooth is not supported in this browser. Please use Chrome or Edge.");
      return;
    }
    setIsPrinterConnecting(true);
    try {
      const printer = await connectBluetoothPrinter();
      setPrinterName(printer.name);
      setPrintStatus(`Connected to ${printer.name}`);
      setTimeout(() => setPrintStatus(null), 3000);
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      if (e.name !== "NotFoundError") {
        alert("Failed to pair Bluetooth Thermal Printer: " + (e.message || "Unknown error"));
      }
    } finally {
      setIsPrinterConnecting(false);
    }
  };

  const handlePrintViaBluetooth = async (payloadToPrint?: ReceiptPayload) => {
    const data = payloadToPrint || lastReceiptPayload;
    if (!data) return;

    setIsPrinting(true);
    setPrintStatus("Sending to thermal printer...");
    try {
      const printedPrinterName = await printViaBluetooth(data, (percent) => {
        setPrintStatus(`Printing (${percent}%)...`);
      });
      setPrinterName(printedPrinterName);
      setPrintStatus(`Printed to ${printedPrinterName}`);
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      if (e.name === "NotFoundError") {
        setPrintStatus("Bluetooth pairing cancelled");
      } else {
        setPrintStatus(`Print failed: ${e.message || "Unknown error"}`);
      }
    } finally {
      setIsPrinting(false);
    }
  };

  // Dynamic Categories based on mode
  const categories = useMemo(() => {
    if (mode === "walkin") {
      const cats = Array.from(new Set(treatments.map(t => t.category).filter(Boolean)));
      return ["All", ...cats];
    } else {
      const cats = Array.from(new Set(inventory.map(i => i.category).filter(Boolean)));
      return ["All", ...cats];
    }
  }, [mode, treatments, inventory]);

  // Reset category if mode changes
  useEffect(() => {
    setSelectedCategory("All");
    setSearchQuery("");
  }, [mode]);

  // Filtered items
  const filteredTreatments = useMemo(() => {
    return treatments.filter(t => {
      const matchesSearch = t.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
                            (t.category && t.category.toLowerCase().includes(searchQuery.toLowerCase()));
      const matchesCategory = selectedCategory === "All" || t.category === selectedCategory;
      return matchesSearch && matchesCategory;
    });
  }, [treatments, searchQuery, selectedCategory]);

  const filteredInventory = useMemo(() => {
    return inventory.filter(i => {
      const matchesSearch = i.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
                            (i.category && i.category.toLowerCase().includes(searchQuery.toLowerCase()));
      const matchesCategory = selectedCategory === "All" || i.category === selectedCategory;
      return matchesSearch && matchesCategory;
    });
  }, [inventory, searchQuery, selectedCategory]);

  const [discountType, setDiscountType] = useState<"none" | "percentage" | "fixed">("none");
  const [discountValue, setDiscountValue] = useState<number | "">("");
  const [discountReason, setDiscountReason] = useState("");

  const subtotal = Math.round(cart.reduce((sum, item) => sum + (item.price * item.quantity), 0));
  const discountAmount = discountType === "percentage" 
    ? Math.round(subtotal * (Number(discountValue) / 100)) 
    : discountType === "fixed" 
      ? Math.round(Number(discountValue)) 
      : 0;
  const total = Math.max(0, Math.round(subtotal - discountAmount));

  const addToCart = (item: { id: string; name: string; price: number; maxStock?: number; handled_by?: string | null; isVariablePrice?: boolean }) => {
    setError(null);
    if (mode === "walkin") {
      // Auto-suggest treatment default handler if user hasn't selected a therapist yet
      if (!handledBy && item.handled_by) {
        setHandledBy(item.handled_by);
      }
      setCart(prev => {
        const existing = prev.find(i => i.id === item.id);
        if (existing) {
          return prev.map(i => i.id === item.id ? { ...i, quantity: i.quantity + 1 } : i);
        }
        return [...prev, { ...item, quantity: 1 }];
      });
      return;
    }
    
    setCart(prev => {
      const existing = prev.find(i => i.id === item.id);
      if (existing) {
        if (item.maxStock && existing.quantity >= item.maxStock) {
          // Cannot add more than stock
          return prev;
        }
        return prev.map(i => i.id === item.id ? { ...i, quantity: i.quantity + 1 } : i);
      }
      return [...prev, { ...item, quantity: 1 }];
    });
  };

  const updateItemPrice = (id: string, newPrice: number) => {
    const safePrice = Number.isFinite(newPrice) && newPrice >= 0 ? Math.round(newPrice) : 0;
    setError(null);
    setCart(prev => prev.map(item => (item.id === id ? { ...item, price: safePrice } : item)));
  };

  const updateQuantity = (id: string, delta: number) => {
    setCart(prev => prev.map(item => {
      if (item.id === id) {
        const newQty = item.quantity + delta;
        if (newQty <= 0) return null as unknown as { id: string; name: string; price: number; quantity: number; maxStock?: number; isVariablePrice?: boolean };
        if (item.maxStock && newQty > item.maxStock) return item;
        return { ...item, quantity: newQty };
      }
      return item;
    }).filter(Boolean));
  };

  const removeFromCart = (id: string) => {
    setCart(prev => prev.filter(i => i.id !== id));
  };

  const handleOpenPayment = () => {
    if (cart.length === 0) return;
    const unpricedItem = cart.find(i => !i.price || i.price <= 0);
    if (unpricedItem) {
      setError(`Please enter a price greater than ₱0 for "${unpricedItem.name}".`);
      return;
    }
    if (mode === "walkin" && (!customerName || !customerPhone || !selectedBranch)) {
      setError("Please fill in customer details and branch for walk-in.");
      return;
    }
    setError(null);
    setCashReceived(paymentMode === "credit" ? 0 : total);
    setReferenceNumber("");
    setShowPaymentModal(true);
  };

  const handleOpenHistory = async () => {
    setShowHistoryModal(true);
    setHistoryLoading(true);
    const { transactions } = await getRecentTransactions();
    if (transactions) {
      setTransactions(transactions);
    }
    setHistoryLoading(false);
  };

  const handleUpdateTransactionHandler = async (txId: string, newStaffId: string) => {
    setUpdatingTxId(txId);
    try {
      const res = await setAppointmentHandler(txId, newStaffId);
      if (res.success) {
        const staffObj = staffList.find(s => s.id === newStaffId);
        setTransactions(prev => prev.map(t => {
          if (t.id === txId) {
            return {
              ...t,
              handled_by_id: newStaffId,
              handled_by_name: staffObj?.full_name || null
            };
          }
          return t;
        }));
        if (newStaffId) {
          toast.success(`Assigned to ${staffObj?.full_name || "staff"}! Commission updated in payroll.`);
        } else {
          toast.success("Handler unassigned.");
        }
      } else {
        toast.error(res.error || "Failed to update attending staff.");
      }
    } catch (err: unknown) {
      const e = err as { message?: string };
      toast.error(e.message || "Failed to update attending staff.");
    } finally {
      setUpdatingTxId(null);
    }
  };

  const processPayment = async () => {
    const amountToCollect = mode === "retail" || paymentMode === "full"
      ? total
      : paymentMode === "credit"
        ? 0
        : Number(partialPaymentAmount) || 0;
    if (mode === "walkin" && paymentMode === "partial" &&
      (!Number.isFinite(amountToCollect) || amountToCollect <= 0 || amountToCollect >= total)) {
      setError("Enter a down payment greater than zero and less than the transaction total.");
      return;
    }
    setLoading(true);
    setError(null);

    let res;
    let effectiveMethod = paymentMethod;
    let trimmedPaymentRef = referenceNumber.trim() || undefined;
    if (useSplitPayment && paymentMode !== "credit") {
      const sCash = Math.max(0, Number(splitCash) || 0);
      const sMaya = Math.max(0, Number(splitMaya) || 0);
      const sBank = Math.max(0, Number(splitBank) || 0);
      const sCard = Math.max(0, Number(splitCard) || 0);
      const splitTotal = Math.round((sCash + sMaya + sBank + sCard) * 100) / 100;
      if (Math.abs(splitTotal - amountToCollect) > 0.01) {
        setError(`Split payment total (₱${splitTotal.toLocaleString("en-PH")}) must equal amount to collect (₱${amountToCollect.toLocaleString("en-PH")}).`);
        setLoading(false);
        return;
      }
      const pairs: ["cash" | "maya" | "bank_transfer" | "card", number][] = [
        ["cash", sCash],
        ["maya", sMaya],
        ["bank_transfer", sBank],
        ["card", sCard],
      ];
      pairs.sort((a, b) => b[1] - a[1]);
      effectiveMethod = pairs[0][0];
      const splitTag = `[SplitPayments:${JSON.stringify({ cash: sCash, maya: sMaya, bank_transfer: sBank, card: sCard })}]`;
      trimmedPaymentRef = trimmedPaymentRef ? `${trimmedPaymentRef} ${splitTag}` : splitTag;
    }
    if (mode === "walkin") {
      res = await processPOSWalkin({
        items: cart,
        branchId: selectedBranch,
        customerName: customerName || "Walk-in Customer",
        customerPhone: customerPhone || "N/A",
        clientClassification,
        handledBy: handledBy || undefined,
        handlers: allHandlersPayload,
        paymentMethod: effectiveMethod,
        paymentReference: trimmedPaymentRef,
        amountDue: total,
        amountPaid: amountToCollect,
        discountAmount,
        discountReason
      });
    } else {
      res = await processPOSRetail({
        items: cart,
        branchId: selectedBranch,
        customerName: customerName || undefined,
        customerPhone: customerPhone || undefined,
        clientClassification,
        paymentMethod: effectiveMethod,
        paymentReference: trimmedPaymentRef,
        amountDue: total,
        discountAmount,
        discountReason
      });
    }

    if (res.error) {
      setError(res.error);
      setLoading(false);
    } else {
      const changeAmount = paymentMode !== "credit" && paymentMethod === "cash"
        ? Math.max(0, Number(cashReceived) - amountToCollect)
        : 0;
      const refNumber = res.referenceNumber || "";
      const branchObj = branches.find(b => b.id === selectedBranch);

      const receiptPayload: ReceiptPayload = {
        branchName: branchObj?.name ? `${branchObj.name} Branch` : "Davao Branch",
        branchAddress: branchObj?.address || "Quimpo Blvd., Davao City",
        branchPhone: branchObj?.phone || "(0930) 224 5668",
        receiptNo: refNumber,
        dateStr: new Date().toLocaleString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }),
        isAppointment: mode === "walkin",
        appointmentNo: refNumber,
        customerName: customerName || (mode === "walkin" ? "Walk-in Customer" : "Retail Customer"),
        clientClassification,
        cashierName: cashierName || "Cashier",
        handledByName: attendingStaffSummary || undefined,
        items: cart.map(item => ({
          name: item.name,
          qty: item.quantity,
          price: item.price,
          amount: item.price * item.quantity,
        })),
        subtotal,
        discount: discountAmount,
        totalAmount: total,
        paymentMethod,
        paymentReference: trimmedPaymentRef,
        amountPaid: amountToCollect,
        change: changeAmount > 0 ? changeAmount : 0,
        verificationUrl: typeof window !== "undefined" ? `${window.location.origin}/verify/${refNumber}` : undefined,
      };

      setLastReceiptPayload(receiptPayload);

      setSuccessData({
        referenceNumber: refNumber,
        totalPaid: amountToCollect,
        remainingBalance: Math.max(0, total - amountToCollect),
        paymentMethod,
        paymentReference: trimmedPaymentRef,
        change: changeAmount > 0 ? changeAmount : 0,
        customerName: customerName || (mode === "walkin" ? "Walk-in Customer" : "Retail Customer"),
        clientClassification,
        handledByName: attendingStaffSummary || null,
      });
      setLoading(false);
      setShowPaymentModal(false);

      // Signal realtime financial statements and reports
      try {
        if (typeof window !== "undefined") {
          localStorage.setItem("cindyrella_finance_activity", Date.now().toString());
          if ("BroadcastChannel" in window) {
            const bc = new BroadcastChannel("cindyrella-finance-broadcast");
            bc.postMessage({ reason: "New POS transaction completed", time: Date.now() });
            bc.close();
          }
        }
      } catch {}

      // Direct thermal receipt auto-print immediately after confirming payment
      if (autoPrint) {
        if (webBluetoothSupported && printerName) {
          handlePrintViaBluetooth(receiptPayload);
        } else {
          window.open(`/admin/receipt/${refNumber}?autoprint=true`, "_blank");
        }
      }
    }
  };

  const resetPOS = () => {
    setCart([]);
    setPaymentMode("full");
    setPartialPaymentAmount("");
    setCustomerName("");
    setCustomerPhone("");
    setClientClassification("walk-in");
    setHandledBy("");
    setAssistantHandlers([]);
    setPrimaryHandlerSplit(100);
    setSuccessData(null);
    setSearchQuery("");
    setPrintStatus(null);
    setLastReceiptPayload(null);
  };

  // ----------------------------------------
  // RENDER HELPERS
  // ----------------------------------------
  
  const renderSuccessModal = () => {
    if (!successData) return null;
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
        <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
          <div className="bg-green-50 p-8 flex flex-col items-center justify-center text-center">
            <div className="w-16 h-16 bg-green-100 text-green-600 rounded-full flex items-center justify-center mb-4">
              <CheckCircle2 size={32} />
            </div>
            <h2 className="text-2xl font-bold text-green-800">Payment Successful</h2>
            <p className="text-green-600/80 mt-1 font-medium">Transaction {successData.referenceNumber}</p>
          </div>
          
          <div className="p-6 space-y-4">
            <div className="flex justify-between items-center py-2 border-b border-line border-dashed">
              <span className="text-ink-soft">Customer</span>
              <span className="font-medium text-ink">{successData.customerName || "Guest"}</span>
            </div>
            <div className="flex justify-between items-center py-2 border-b border-line border-dashed">
              <span className="text-ink-soft">Classification</span>
              <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${getClassificationBadgeClass(successData.clientClassification)}`}>
                {getClassificationLabel(successData.clientClassification)}
              </span>
            </div>
            {successData.handledByName && (
              <div className="flex justify-between items-center py-2 border-b border-line border-dashed">
                <span className="text-ink-soft">Attending Staff</span>
                <span className="font-semibold text-purple-700 bg-purple-50 px-2 py-0.5 rounded-md border border-purple-200 text-xs flex items-center gap-1">
                  <UserCheck size={13} />
                  {successData.handledByName}
                </span>
              </div>
            )}
            <div className="flex justify-between items-center py-2 border-b border-line border-dashed">
              <span className="text-ink-soft">Total Paid</span>
              <span className="font-medium text-ink text-lg">₱{successData.totalPaid.toLocaleString()}</span>
            </div>
            {successData.remainingBalance > 0 && (
              <div className="flex justify-between items-center py-2 border-b border-line border-dashed">
                <span className="text-ink-soft">Outstanding Balance</span>
                <span className="font-semibold text-amber-700">₱{successData.remainingBalance.toLocaleString()}</span>
              </div>
            )}
            <div className="flex justify-between items-center py-2 border-b border-line border-dashed">
              <span className="text-ink-soft">Payment Method</span>
              <span className="font-medium text-ink">{getPaymentMethodLabel(successData.paymentMethod)}</span>
            </div>
            {successData.paymentReference && (
              <div className="flex justify-between items-center py-2 border-b border-line border-dashed">
                <span className="text-ink-soft">Reference No.</span>
                <span className="font-mono text-sm font-medium text-ink">{successData.paymentReference}</span>
              </div>
            )}
            {successData.paymentMethod === "cash" && (
              <div className="flex justify-between items-center py-2 border-b border-line border-dashed">
                <span className="text-ink-soft">Change</span>
                <span className="font-medium text-ink">₱{successData.change.toLocaleString()}</span>
              </div>
            )}
            
            {/* Live Thermal Printing Status Banner */}
            {printStatus && (
              <div className={`p-3 rounded-xl border text-xs flex items-center gap-2.5 transition-all ${
                printStatus.includes("Printed")
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : printStatus.includes("Printing") || printStatus.includes("Sending")
                  ? "bg-blue-50 border-blue-200 text-blue-800"
                  : "bg-amber-50 border-amber-200 text-amber-800"
              }`}>
                {isPrinting ? (
                  <Loader2 size={15} className="animate-spin text-blue-600 shrink-0" />
                ) : printStatus.includes("Printed") ? (
                  <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                ) : (
                  <Bluetooth size={15} className="text-amber-600 shrink-0" />
                )}
                <span className="font-medium truncate flex-1">{printStatus}</span>
              </div>
            )}
            
            <div className="pt-2 flex flex-col gap-2.5">
              <div className="grid grid-cols-2 gap-2.5">
                <button 
                  onClick={() => handlePrintViaBluetooth()}
                  disabled={isPrinting}
                  className="w-full py-3 px-2 rounded-xl bg-royal text-white font-medium hover:bg-royal-deep transition-colors flex items-center justify-center gap-2 text-xs sm:text-sm disabled:opacity-60 shadow-sm"
                  title="Direct print to Bluetooth Thermal Printer (PT-210)"
                >
                  {isPrinting ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Bluetooth size={16} />
                  )}
                  <span>{printStatus?.includes("Printed") ? "Reprint (BLE)" : "Print (BLE)"}</span>
                </button>

                <button 
                  onClick={() => window.open(`/admin/receipt/${successData.referenceNumber}`, '_blank')}
                  className="w-full py-3 px-2 rounded-xl border border-line bg-white text-ink font-medium hover:bg-pale transition-colors flex items-center justify-center gap-2 text-xs sm:text-sm shadow-sm"
                  title="Open formatted web receipt"
                >
                  <Printer size={16} />
                  <span>Browser Print</span>
                </button>
              </div>

              <button 
                onClick={resetPOS}
                className="w-full py-3 rounded-xl bg-neutral-900 text-white font-medium hover:bg-black transition-colors text-sm shadow-sm"
              >
                Start New Sale
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderPaymentModal = () => {
    if (!showPaymentModal) return null;
    const amountToCollect = mode === "retail" || paymentMode === "full"
      ? total
      : paymentMode === "credit"
        ? 0
        : Number(partialPaymentAmount) || 0;
    const change = Number(cashReceived) - amountToCollect;
    const isCashSufficient = paymentMethod === "cash" ? change >= 0 : true;
    
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4 backdrop-blur-sm">
        <div className="w-full max-w-md max-h-[92dvh] flex flex-col rounded-2xl bg-white shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
          <div className="flex items-center justify-between p-3.5 sm:p-4 border-b border-line shrink-0">
            <h2 className="text-base sm:text-lg font-semibold text-ink">Complete Payment</h2>
            <button onClick={() => setShowPaymentModal(false)} className="p-1.5 rounded-full hover:bg-pale text-ink-soft">
              <X size={18} />
            </button>
          </div>
          
          <div className="p-4 sm:p-6 bg-pale/30 overflow-y-auto flex-1">
            <div className="text-center mb-4 sm:mb-5">
              <p className="text-ink-soft font-medium text-xs sm:text-sm mb-1">Total Amount Due</p>
              <p className="text-3xl sm:text-4xl font-bold font-mono text-royal">₱{total.toLocaleString()}</p>
            </div>

            {/* Cashier & Attending Staff Attribution */}
            <div className="mb-4 bg-white p-3 rounded-xl border border-line shadow-2xs text-xs space-y-1.5">
              <div className="flex justify-between items-center text-ink-soft">
                <span>Cashier (POS Operator):</span>
                <span className="font-medium text-ink">{cashierName || "Cashier"}</span>
              </div>
              {mode === "walkin" && (
                <div className="flex justify-between items-center text-ink-soft">
                  <span className="flex items-center gap-1 text-purple-700 font-medium">
                    <UserCheck size={13} />
                    Service Handler:
                  </span>
                  <span className={`font-semibold ${handledBy ? "text-purple-800 bg-purple-50 px-2 py-0.5 rounded border border-purple-200" : "text-ink-soft"}`}>
                    {attendingStaffSummary || "Unassigned"}
                  </span>
                </div>
              )}
            </div>

            {/* Client Classification Selector */}
            <div className="mb-5 bg-white p-3 rounded-xl border border-line shadow-2xs">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-ink-soft uppercase tracking-wider">Client Classification</span>
                <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${getClassificationBadgeClass(clientClassification)}`}>
                  {getClassificationLabel(clientClassification)}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => setClientClassification("walk-in")}
                  className={`py-2 px-1 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1 ${
                    clientClassification === "walk-in"
                      ? "bg-royal text-white shadow-xs"
                      : "bg-pale/70 text-ink-soft hover:bg-pale hover:text-ink"
                  }`}
                >
                  <span>🚶‍♂️</span>
                  <span>Walk-in</span>
                </button>
                <button
                  type="button"
                  onClick={() => setClientClassification("booked")}
                  className={`py-2 px-1 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1 ${
                    clientClassification === "booked"
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "bg-pale/70 text-ink-soft hover:bg-pale hover:text-ink"
                  }`}
                >
                  <span>📅</span>
                  <span>Booked</span>
                </button>
                <button
                  type="button"
                  onClick={() => setClientClassification("boosting_from_main")}
                  className={`py-2 px-1 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1 ${
                    clientClassification === "boosting_from_main"
                      ? "bg-purple-600 text-white shadow-xs"
                      : "bg-pale/70 text-ink-soft hover:bg-pale hover:text-ink"
                  }`}
                >
                  <span>🚀</span>
                  <span>Boosting Main</span>
                </button>
              </div>
            </div>
            
            {/* Compact Payment Method Switcher inside Modal */}
            <div className="mb-4 bg-white p-3 rounded-xl border border-line shadow-2xs">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-ink-soft uppercase tracking-wider">Payment Method</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setUseSplitPayment((v) => !v);
                      setSplitCash("");
                      setSplitMaya("");
                      setSplitBank("");
                      setSplitCard("");
                    }}
                    className={`rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                      useSplitPayment
                        ? "border-royal bg-royal text-white"
                        : "border-line bg-pale text-ink-soft hover:text-ink"
                    }`}
                  >
                    {useSplitPayment ? "Split Payment: ON" : "Split Payment"}
                  </button>
                  {!useSplitPayment && (
                    <span className="text-[11px] font-bold text-royal">
                      {getPaymentMethodLabel(paymentMethod)}
                    </span>
                  )}
                </div>
              </div>
              {useSplitPayment && paymentMode !== "credit" && (
                <div className="mb-3 rounded-xl border border-royal/20 bg-royal/5 p-3 space-y-2">
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <label className="block">
                      <span className="text-[11px] font-semibold text-ink-soft">Cash (₱)</span>
                      <input type="number" min="0" step="0.01" value={splitCash} onChange={(e) => setSplitCash(e.target.value)} placeholder="0" className="mt-0.5 w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs" />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-semibold text-ink-soft">Maya / GCash (₱)</span>
                      <input type="number" min="0" step="0.01" value={splitMaya} onChange={(e) => setSplitMaya(e.target.value)} placeholder="0" className="mt-0.5 w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs" />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-semibold text-ink-soft">Bank Transfer (₱)</span>
                      <input type="number" min="0" step="0.01" value={splitBank} onChange={(e) => setSplitBank(e.target.value)} placeholder="0" className="mt-0.5 w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs" />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-semibold text-ink-soft">Credit / Debit Card (₱)</span>
                      <input type="number" min="0" step="0.01" value={splitCard} onChange={(e) => setSplitCard(e.target.value)} placeholder="0" className="mt-0.5 w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs" />
                    </label>
                  </div>
                  {(() => {
                    const sTotal = (Number(splitCash) || 0) + (Number(splitMaya) || 0) + (Number(splitBank) || 0) + (Number(splitCard) || 0);
                    const diff = Math.round((amountToCollect - sTotal) * 100) / 100;
                    return (
                      <div className="flex items-center justify-between pt-1 text-[11px] font-semibold">
                        <span className="text-ink-soft">Split Total: ₱{sTotal.toLocaleString("en-PH")} / ₱{amountToCollect.toLocaleString("en-PH")}</span>
                        <span className={Math.abs(diff) <= 0.01 ? "text-emerald-700" : "text-amber-700"}>
                          {Math.abs(diff) <= 0.01 ? "Exact Match ✓" : diff > 0 ? `Remaining: ₱${diff.toLocaleString("en-PH")}` : `Over by: ₱${Math.abs(diff).toLocaleString("en-PH")}`}
                        </span>
                      </div>
                    );
                  })()}
                </div>
              )}
              <div className="grid grid-cols-2 xs:grid-cols-4 gap-1.5">
                {mode === "walkin" && (
                  <div className="mb-4 space-y-3">
                    <label className="block text-xs font-semibold text-ink-soft">
                      Payment Type
                      <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value as "full" | "partial" | "credit")} className="mt-1 block w-full rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink">
                        <option value="full">Full Payment</option>
                        <option value="partial">Partial Payment / Down Payment</option>
                        <option value="credit">Unpaid / Credit (authorized staff only)</option>
                      </select>
                    </label>
                    {paymentMode === "partial" && (
                      <label className="block text-xs font-semibold text-ink-soft">
                        Down Payment (₱)
                        <input type="number" min="0.01" step="0.01" max={Math.max(0, total - 0.01)} value={partialPaymentAmount} onChange={(e) => setPartialPaymentAmount(e.target.value)} placeholder="Enter amount collected" className="mt-1 block w-full rounded-xl border border-line px-3 py-2 text-sm text-ink" />
                      </label>
                    )}
                    {paymentMode === "credit" && <p className="text-xs text-amber-700">Credit checkout requires manager or administrator permission.</p>}
                    <div className="rounded-xl bg-pale p-3 text-xs text-ink">
                      <p className="flex justify-between"><span>Transaction total</span><strong>₱{total.toLocaleString("en-PH")}</strong></p>
                      <p className="mt-1 flex justify-between"><span>Collected now</span><strong>₱{amountToCollect.toLocaleString("en-PH")}</strong></p>
                      <p className="mt-1 flex justify-between"><span>Remaining balance</span><strong>₱{Math.max(0, total - amountToCollect).toLocaleString("en-PH")}</strong></p>
                    </div>
                  </div>
                )}

                {PAYMENT_METHOD_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = paymentMethod === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPaymentMethod(opt.id)}
                      className={`py-1.5 px-1.5 text-[11px] font-semibold rounded-lg transition-all flex items-center justify-center gap-1 cursor-pointer ${
                        active
                          ? "bg-royal text-white shadow-xs"
                          : "bg-pale/70 text-ink-soft hover:bg-pale hover:text-ink"
                      }`}
                    >
                      <Icon size={13} />
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {paymentMethod === "cash" && (
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-ink mb-2">Cash Received (₱)</label>
                  <input 
                    type="number" 
                    value={cashReceived} 
                    onChange={e => setCashReceived(Number(e.target.value))}
                    className="w-full p-4 rounded-xl border border-line text-xl font-mono focus:border-royal outline-none focus:ring-2 focus:ring-royal/20"
                    placeholder="Enter amount..."
                  />
                </div>
                {(() => {
                  const next500 = Math.ceil(total / 500) * 500;
                  const nextHigher = Math.ceil(total / 1000) * 1000 <= next500 ? next500 + 500 : Math.ceil(total / 1000) * 1000;
                  return (
                    <div className="grid grid-cols-4 gap-2">
                      <button onClick={() => setCashReceived(total)} className="py-2 border border-line rounded-lg text-sm font-medium hover:bg-pale transition-colors text-ink">Exact</button>
                      <button onClick={() => setCashReceived(next500)} className="py-2 border border-line rounded-lg text-sm font-medium hover:bg-pale transition-colors text-ink">₱{next500.toLocaleString()}</button>
                      <button onClick={() => setCashReceived(nextHigher)} className="py-2 border border-line rounded-lg text-sm font-medium hover:bg-pale transition-colors text-ink">₱{nextHigher.toLocaleString()}</button>
                      <button onClick={() => setCashReceived(Number(cashReceived || total) + 1000)} className="py-2 border border-line rounded-lg text-sm font-medium hover:bg-pale transition-colors text-ink">+1k</button>
                    </div>
                  );
                })()}
                
                <div className="flex justify-between items-center p-4 bg-white rounded-xl border border-line mt-4">
                  <span className="font-medium text-ink-soft">Change</span>
                  <span className={`text-xl font-mono font-bold ${change < 0 ? 'text-red-500' : 'text-green-600'}`}>
                    ₱{change < 0 ? '0' : change.toLocaleString()}
                  </span>
                </div>
              </div>
            )}
            
            {(paymentMethod === "card" || paymentMethod === "maya" || paymentMethod === "bank_transfer") && (
              <div className="space-y-3">
                <div>
                  <label className="block text-sm font-medium text-ink mb-2">
                    {paymentMethod === "bank_transfer"
                      ? "Bank & Transfer Reference No. (Optional)"
                      : "Reference / Approval Number (Optional)"}
                  </label>
                  <input 
                    type="text" 
                    value={referenceNumber}
                    onChange={e => setReferenceNumber(e.target.value)}
                    className="w-full p-3.5 sm:p-4 rounded-xl border border-line bg-white focus:border-royal outline-none focus:ring-2 focus:ring-royal/20 text-sm"
                    placeholder={
                      paymentMethod === "bank_transfer"
                        ? "e.g. BDO / BPI / UnionBank Ref #..."
                        : "Enter reference number..."
                    }
                  />
                </div>
                {paymentMethod === "bank_transfer" && (
                  <p className="text-xs text-ink-soft bg-blue-50/70 border border-blue-200/70 text-blue-900 rounded-xl px-3 py-2 flex items-center gap-2">
                    <Landmark size={14} className="text-royal shrink-0" />
                    <span>Recorded under Bank Transfers — will not be added to cashier drawer cash count.</span>
                  </p>
                )}
              </div>
            )}
          </div>
          
          <div className="p-4 border-t border-line bg-white space-y-3">
            {/* Direct Thermal Receipt Auto-Print Option */}
            <div className="flex items-center justify-between p-3 rounded-xl bg-royal/5 border border-royal/15">
              <div className="flex items-center gap-2.5">
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  printerName ? "bg-emerald-100 text-emerald-700" : "bg-royal/10 text-royal"
                }`}>
                  <Bluetooth size={16} />
                </div>
                <div>
                  <p className="text-xs font-semibold text-ink flex items-center gap-1.5">
                    Auto-print receipt
                    {printerName ? (
                      <span className="text-[10px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded-full font-medium">
                        {printerName}
                      </span>
                    ) : (
                      <span className="text-[10px] bg-neutral-100 text-neutral-600 px-1.5 py-0.5 rounded-full font-normal">
                        PT-210 Thermal
                      </span>
                    )}
                  </p>
                  <p className="text-[11px] text-ink-soft">
                    Direct print to POS printer immediately on payment
                  </p>
                </div>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input 
                  type="checkbox" 
                  checked={autoPrint} 
                  onChange={e => handleToggleAutoPrint(e.target.checked)} 
                  className="sr-only peer"
                />
                <div className="w-10 h-5 bg-neutral-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-neutral-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-royal"></div>
              </label>
            </div>

            {error && <div className="p-3 bg-red-50 text-red-600 text-sm rounded-lg flex items-center gap-2"><AlertTriangle size={16}/>{error}</div>}
            <button 
              onClick={processPayment} 
              disabled={loading || !isCashSufficient}
              className="w-full py-4 rounded-xl bg-royal text-white font-semibold hover:bg-royal-deep transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-sm"
            >
              {loading ? <Loader2 className="animate-spin" size={20} /> : <CheckCircle2 size={20} />}
              CONFIRM PAYMENT
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Responsive Cart State
  const [showMobileCart, setShowMobileCart] = useState(false);

  return (
    <div className="flex flex-col h-[calc(100dvh-56px)] md:h-[calc(100vh-80px)] overflow-hidden bg-[#f4f7f9] -mx-3 -my-3 sm:-mx-5 sm:-my-5 md:-mx-6 md:-my-6 lg:-mx-8 lg:-my-8 xl:-mx-10 xl:-my-10 relative">
      
      {/* HEADER TOP BAR */}
      <div className="h-14 sm:h-16 bg-white border-b border-line px-2.5 sm:px-4 md:px-6 flex items-center justify-between shrink-0 shadow-xs z-10 gap-1.5 sm:gap-3">
        <div className="min-w-0">
          <h1 className="font-serif text-base sm:text-lg md:text-xl font-semibold text-ink flex items-center gap-1.5 truncate">
            <span className="hidden sm:inline">Point of Sale</span>
            <span className="sm:hidden">POS</span>
          </h1>
          <p className="hidden md:block text-xs text-ink-soft">Create and manage transactions</p>
        </div>
        <div className="flex items-center gap-1 sm:gap-2 md:gap-3 shrink-0">
          {/* Bluetooth Thermal Printer Connect / Status Button */}
          <button 
            onClick={handleConnectPrinter}
            disabled={isPrinterConnecting}
            className={`flex items-center gap-1 px-2 sm:px-3 py-1.5 sm:py-2 border rounded-lg text-xs font-medium transition-colors shadow-xs ${
              printerName
                ? "bg-emerald-50 border-emerald-300 text-emerald-700 hover:bg-emerald-100"
                : "bg-white border-line text-ink-soft hover:text-royal hover:border-royal hover:bg-pale"
            }`}
            title={printerName ? `Thermal Printer connected: ${printerName}` : "Pair Bluetooth Thermal Printer (PT-210)"}
          >
            {isPrinterConnecting ? (
              <Loader2 size={15} className="animate-spin text-royal" />
            ) : (
              <Bluetooth size={15} className={printerName ? "text-emerald-600 animate-pulse" : "text-ink-soft"} />
            )}
            <span className="hidden lg:inline font-mono text-xs">{printerName ? printerName : "PT-210 Printer"}</span>
          </button>

          <button 
            onClick={handleOpenHistory}
            className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 sm:py-2 bg-white border border-line rounded-lg text-xs font-medium text-ink-soft hover:text-royal hover:border-royal hover:bg-pale transition-colors shadow-xs"
            title="Recent Sales History"
          >
            <History size={15} />
            <span className="hidden sm:inline">History</span>
          </button>

          <Link
            href="/admin/reports/financials"
            className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 sm:py-2 bg-white border border-line rounded-lg text-xs font-medium text-ink-soft hover:text-royal hover:border-royal hover:bg-pale transition-colors shadow-xs"
            title="View Income Statement & Balance Sheet"
          >
            <Scale size={15} />
            <span className="hidden md:inline">Financials</span>
          </Link>
          
          <div className="flex flex-col items-end border-l border-line pl-1.5 sm:pl-3">
            <div className="text-xs font-medium text-ink-soft flex items-center gap-1">
              <span className="hidden lg:inline">Branch:</span>
              <select 
                value={selectedBranch} 
                onChange={e => setSelectedBranch(e.target.value)}
                className="bg-pale border border-line rounded px-1.5 py-1 text-xs font-semibold text-ink outline-none max-w-[95px] xs:max-w-[130px] sm:max-w-[180px] truncate"
              >
                {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <div className="hidden xl:block text-[10px] text-ink-soft/70">
              {new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden relative">
        
        {/* LEFT/CENTER: SERVICES BROWSER */}
        <div className="flex-1 flex flex-col min-w-0 bg-[#f4f7f9]">
          
          {/* Mode Selector */}
          <div className="px-4 sm:px-6 pt-4 sm:pt-6 pb-2 sm:pb-4 shrink-0 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex p-1 bg-white border border-line rounded-xl w-full sm:w-auto shadow-sm">
              <button 
                onClick={() => { setMode("walkin"); setSelectedCategory("All"); }}
                className={`px-4 sm:px-6 py-2 text-xs sm:text-sm font-medium rounded-lg transition-all ${mode === "walkin" ? "bg-royal text-white shadow-md" : "text-ink-soft hover:bg-pale"}`}
              >
                Treatments
              </button>
              <button 
                onClick={() => { setMode("retail"); setSelectedCategory("All"); }}
                className={`px-4 sm:px-6 py-2 text-xs sm:text-sm font-medium rounded-lg transition-all ${mode === "retail" ? "bg-royal text-white shadow-md" : "text-ink-soft hover:bg-pale"}`}
              >
                Retail Sales
              </button>
            </div>

            <Link
              href="/admin/packages"
              target="_blank"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-r from-amber-500/10 to-amber-600/10 text-amber-900 border border-amber-300 rounded-xl text-xs font-semibold hover:bg-amber-100/60 transition-all shadow-2xs"
              title="Sell package or redeem prepaid sessions credits"
            >
              <Sparkles size={14} className="text-amber-600" />
              Sell / Redeem Packages &rarr;
            </Link>
          </div>

          {/* Search & Filters */}
          <div className="px-4 sm:px-6 pb-2 sm:pb-4 shrink-0 space-y-3 sm:space-y-4">
            <div className="relative">
              <Search className="absolute left-3 sm:left-4 top-1/2 -translate-y-1/2 text-ink-soft" size={16} />
              <input 
                type="text" 
                placeholder="Search services, products..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-9 sm:pl-11 pr-10 py-3 sm:py-3.5 bg-white border border-line rounded-2xl text-xs sm:text-sm outline-none focus:border-royal focus:ring-4 focus:ring-royal/10 shadow-sm transition-all placeholder:text-ink-soft/60"
              />
              {searchQuery && (
                <button 
                  onClick={() => setSearchQuery("")}
                  className="absolute right-3 sm:right-4 top-1/2 -translate-y-1/2 text-ink-soft hover:text-ink p-1 rounded-full hover:bg-pale"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {/* Horizontal Categories */}
            <div className="flex overflow-x-auto pb-2 -mx-1 px-1 scrollbar-hide gap-2">
              {categories.map(cat => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`shrink-0 px-3 sm:px-5 py-1.5 sm:py-2 rounded-full text-xs sm:text-sm font-medium transition-all whitespace-nowrap border
                    ${selectedCategory === cat 
                      ? 'bg-royal text-white border-royal shadow-md' 
                      : 'bg-white text-ink-soft border-line hover:border-royal/30 hover:bg-pale'
                    }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Catalog Grid */}
          <div className="flex-1 overflow-y-auto px-3 sm:px-6 pb-28 lg:pb-6 min-h-0">
            <div className="grid grid-cols-1 xs:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-4">
              
              {mode === "walkin" && filteredTreatments.map(t => {
                const isOpenPrice = Number(t.session_price || 0) <= 0;
                return (
                <button 
                  key={t.id} 
                  onClick={() => addToCart({ id: t.id, name: t.name, price: t.session_price, handled_by: t.handled_by, isVariablePrice: isOpenPrice })}
                  className="group flex flex-col bg-white border border-line rounded-xl sm:rounded-2xl overflow-hidden hover:border-royal hover:shadow-lg transition-all text-left relative"
                >
                  <div className="h-20 sm:h-28 bg-gradient-to-br from-pale to-white flex items-center justify-center relative overflow-hidden">
                    {t.image_url ? (
                      <img src={t.image_url} alt={t.name} className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" />
                    ) : (
                      <BriefcaseMedical className="text-royal/20 group-hover:text-royal/40 transition-colors" size={32} />
                    )}
                    {isOpenPrice && (
                      <span className="absolute top-1.5 right-1.5 bg-amber-100 text-amber-800 border border-amber-200 text-[9px] sm:text-[10px] font-bold px-2 py-0.5 rounded-full shadow-2xs">
                        Cashier Input
                      </span>
                    )}
                  </div>
                  <div className="p-3 sm:p-4 flex flex-col flex-1">
                    <span className="text-[10px] sm:text-xs font-semibold text-royal mb-0.5 sm:mb-1 uppercase tracking-wider line-clamp-1">{t.category}</span>
                    <span className="font-semibold text-ink text-xs sm:text-base line-clamp-2 leading-snug">{t.name}</span>
                    <div className="mt-auto pt-2 sm:pt-3 flex items-center justify-between">
                      {isOpenPrice ? (
                        <span className="text-[11px] sm:text-xs font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
                          Open Price
                        </span>
                      ) : (
                        <span className="font-mono font-bold text-ink text-xs sm:text-base">₱{t.session_price.toLocaleString()}</span>
                      )}
                      <span className="w-6 h-6 sm:w-8 sm:h-8 rounded-full bg-pale flex items-center justify-center text-royal group-hover:bg-royal group-hover:text-white transition-colors">
                        <Plus size={14} />
                      </span>
                    </div>
                  </div>
                </button>
              );})}

              {mode === "retail" && filteredInventory.map(i => {
                const isOutOfStock = i.current_stock <= 0;
                const isLowStock = i.current_stock <= i.low_stock_threshold;
                
                return (
                  <button 
                    key={i.id} 
                    onClick={() => !isOutOfStock && addToCart({ id: i.id, name: i.name, price: i.retail_price || 0, maxStock: i.current_stock })}
                    disabled={isOutOfStock}
                    className={`group flex flex-col bg-white border rounded-xl sm:rounded-2xl overflow-hidden text-left relative transition-all
                      ${isOutOfStock ? 'border-line/50 opacity-60 cursor-not-allowed' : 'border-line hover:border-royal hover:shadow-lg'}
                    `}
                  >
                    <div className="h-20 sm:h-28 bg-gradient-to-br from-pale to-white flex items-center justify-center relative overflow-hidden">
                      {i.image_url ? (
                        <img src={i.image_url} alt={i.name} className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" />
                      ) : (
                        <PackageIcon className={`${isOutOfStock ? 'text-ink-soft/20' : 'text-royal/20 group-hover:text-royal/40'} transition-colors`} size={32} />
                      )}
                      {isLowStock && !isOutOfStock && (
                        <div className="absolute top-1 sm:top-2 left-1 sm:left-2 bg-amber-100 text-amber-800 text-[8px] sm:text-[10px] font-bold px-1.5 sm:px-2 py-0.5 sm:py-1 rounded uppercase z-10">Low Stock</div>
                      )}
                      {isOutOfStock && (
                        <div className="absolute top-1 sm:top-2 left-1 sm:left-2 bg-red-100 text-red-800 text-[8px] sm:text-[10px] font-bold px-1.5 sm:px-2 py-0.5 sm:py-1 rounded uppercase z-10">Sold Out</div>
                      )}
                    </div>
                    <div className="p-3 sm:p-4 flex flex-col flex-1">
                      <span className="text-[10px] sm:text-xs font-semibold text-royal mb-0.5 sm:mb-1 uppercase tracking-wider line-clamp-1">{i.category}</span>
                      <span className="font-semibold text-ink text-xs sm:text-base line-clamp-2 leading-snug">{i.name}</span>
                      
                      <div className="mt-auto pt-2 sm:pt-3 flex items-center justify-between">
                        <span className="font-mono font-bold text-ink text-xs sm:text-base">₱{(i.retail_price||0).toLocaleString()}</span>
                        {!isOutOfStock && (
                          <span className="w-6 h-6 sm:w-8 sm:h-8 rounded-full bg-pale flex items-center justify-center text-royal group-hover:bg-royal group-hover:text-white transition-colors">
                            <Plus size={14} />
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}

              {((mode === "walkin" && filteredTreatments.length === 0) || (mode === "retail" && filteredInventory.length === 0)) && (
                <div className="col-span-full py-10 sm:py-20 flex flex-col items-center justify-center text-ink-soft text-center">
                  <div className="w-12 h-12 sm:w-16 sm:h-16 bg-white rounded-full flex items-center justify-center mb-4 shadow-sm">
                    <Search size={24} className="text-ink-soft/50" />
                  </div>
                  <p className="font-medium text-ink">No items found</p>
                  <p className="text-xs sm:text-sm mt-1">Try adjusting your search or category filter.</p>
                </div>
              )}

            </div>
          </div>
        </div>

        {/* MOBILE STICKY CART BUTTON (Positioned cleanly above mobile bottom nav) */}
        <div className="lg:hidden absolute bottom-14 md:bottom-0 left-0 right-0 p-3 sm:p-4 bg-white/95 backdrop-blur-md border-t border-line shadow-[0_-8px_20px_rgba(0,0,0,0.08)] z-30 pb-safe">
          <button 
            onClick={() => setShowMobileCart(true)}
            className="w-full h-12 sm:h-14 rounded-xl bg-royal text-white font-semibold flex items-center justify-between px-4 sm:px-6 shadow-md hover:bg-royal-deep transition-all active:scale-[0.99] touch-manipulation"
          >
            <div className="flex items-center gap-2">
              <ShoppingCart size={18} />
              <span className="text-sm font-medium">{cart.reduce((s,i) => s + i.quantity, 0)} items in Cart</span>
            </div>
            <span className="font-mono font-bold text-sm sm:text-base">₱{total.toLocaleString()}</span>
          </button>
        </div>

        {/* RIGHT PANEL: CURRENT ORDER (Desktop side panel, Mobile bottom sheet/drawer) */}
        <div className={`
          fixed inset-0 z-40 bg-black/60 backdrop-blur-xs transition-opacity lg:hidden
          ${showMobileCart ? 'opacity-100' : 'opacity-0 pointer-events-none'}
        `} onClick={() => setShowMobileCart(false)}></div>
        
        <div className={`
          fixed lg:static inset-y-0 right-0 z-50 w-full sm:w-[420px] lg:w-[400px] xl:w-[440px]
          bg-white lg:border-l border-line shadow-2xl lg:shadow-[-4px_0_24px_rgba(0,0,0,0.02)] 
          flex flex-col shrink-0 transition-transform duration-300 ease-in-out
          ${showMobileCart ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'}
        `}>
          
          {/* Order Header */}
          <div className="px-3.5 py-2.5 border-b border-line flex items-center justify-between bg-white shrink-0 pt-safe">
            <div className="flex items-center gap-2">
              <button onClick={() => setShowMobileCart(false)} className="lg:hidden p-1.5 -ml-1.5 text-ink-soft hover:bg-pale rounded-full">
                <X size={20} />
              </button>
              <h2 className="font-serif font-semibold text-base text-ink flex items-center gap-2">
                <ShoppingCart size={18} className="text-royal hidden lg:block" />
                Current Order
              </h2>
            </div>
            {cart.length > 0 && (
              <button onClick={() => setCart([])} className="text-xs font-medium text-red-500 hover:text-red-700 hover:bg-red-50 px-2 py-1 rounded transition-colors flex items-center gap-1">
                <Trash2 size={14} /> Clear
              </button>
            )}
          </div>

          {/* Customer Selection & Client Classification */}
          <div className="p-2.5 sm:p-3 border-b border-line bg-pale/30 shrink-0 space-y-2">
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-ink-soft uppercase tracking-wider flex items-center gap-1.5">
                  <User size={14} className="text-royal" />
                  Client Classification
                </span>
                <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${getClassificationBadgeClass(clientClassification)}`}>
                  {getClassificationLabel(clientClassification)}
                </span>
              </div>

              {/* 3 Pills: Walk-in, Booked, Boosting from Main */}
              <div className="grid grid-cols-3 gap-1.5 bg-white p-1 rounded-xl border border-line shadow-2xs">
                <button
                  type="button"
                  onClick={() => setClientClassification("walk-in")}
                  className={`py-2 px-1 text-center rounded-lg text-xs transition-all flex flex-col items-center gap-0.5 ${
                    clientClassification === "walk-in"
                      ? "bg-royal text-white font-semibold shadow-xs"
                      : "text-ink-soft hover:text-ink hover:bg-pale font-medium"
                  }`}
                >
                  <span className="text-sm">🚶‍♂️</span>
                  <span>Walk-in</span>
                </button>

                <button
                  type="button"
                  onClick={() => setClientClassification("booked")}
                  className={`py-2 px-1 text-center rounded-lg text-xs transition-all flex flex-col items-center gap-0.5 ${
                    clientClassification === "booked"
                      ? "bg-indigo-600 text-white font-semibold shadow-xs"
                      : "text-ink-soft hover:text-ink hover:bg-pale font-medium"
                  }`}
                >
                  <span className="text-sm">📅</span>
                  <span>Booked</span>
                </button>

                <button
                  type="button"
                  onClick={() => setClientClassification("boosting_from_main")}
                  className={`py-2 px-1 text-center rounded-lg text-xs transition-all flex flex-col items-center gap-0.5 ${
                    clientClassification === "boosting_from_main"
                      ? "bg-purple-600 text-white font-semibold shadow-xs"
                      : "text-ink-soft hover:text-ink hover:bg-pale font-medium"
                  }`}
                >
                  <span className="text-sm">🚀</span>
                  <span className="leading-tight text-[11px]">Boosting Main</span>
                </button>
              </div>
            </div>

            {/* Customer Inputs */}
            <div className="space-y-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                <input 
                  type="text" 
                  placeholder={mode === "walkin" ? "Customer Name *" : "Customer Name"}
                  value={customerName} 
                  onChange={e => setCustomerName(e.target.value)} 
                  className="w-full rounded-lg border border-line px-2.5 py-1.5 text-xs outline-none focus:border-royal focus:ring-2 focus:ring-royal/20 transition-all shadow-sm bg-white" 
                />
                <input 
                  type="text" 
                  placeholder={mode === "walkin" ? "Phone Number *" : "Phone Number"}
                  value={customerPhone} 
                  onChange={e => setCustomerPhone(e.target.value)} 
                  className="w-full rounded-lg border border-line px-2.5 py-1.5 text-xs outline-none focus:border-royal focus:ring-2 focus:ring-royal/20 transition-all shadow-sm bg-white" 
                />
              </div>

              {/* Service Handler / Attending Staff Selector (Supports Multiple Tandem Handlers with Option 2 Split) */}
              {mode === "walkin" && (
                <div className="space-y-1.5 bg-purple-50/50 p-2 rounded-xl border border-purple-100">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-ink-soft uppercase tracking-wider">
                    <span className="flex items-center gap-1 text-purple-800">
                      <UserCheck className="w-3.5 h-3.5" />
                      Attending Staff ({assistantHandlers.length > 0 ? `${1 + assistantHandlers.length} Handlers` : "Solo"})
                    </span>
                    {handledBy && (
                      <button 
                        type="button" 
                        onClick={handleClearHandlers} 
                        className="text-[10px] text-ink-soft hover:text-red-500 font-normal transition-colors"
                      >
                        Clear All
                      </button>
                    )}
                  </div>

                  {/* Primary Handler (Lead Therapist) */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="font-bold text-purple-900 flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-purple-600 inline-block" />
                        Primary Handler (Lead)
                      </span>
                      {assistantHandlers.length > 0 && (
                        <span className="font-bold text-purple-800 bg-purple-100 border border-purple-200 px-1.5 py-0.5 rounded text-[10px]">
                          {primaryHandlerSplit}% Commission
                        </span>
                      )}
                    </div>
                    <select
                      value={handledBy}
                      onChange={e => handleSetPrimaryHandler(e.target.value)}
                      className="w-full rounded-xl border border-line px-3 py-2 text-xs outline-none focus:border-royal focus:ring-1 focus:ring-royal transition-all shadow-2xs bg-white font-medium text-ink cursor-pointer"
                    >
                      <option value="">Unassigned (No specific therapist)</option>
                      {sortedStaffList.map(s => {
                        const staffBranch = branches.find(b => b.id === s.branch_id);
                        return (
                          <option key={s.id} value={s.id}>
                            {s.full_name} ({s.role || "Staff"}{staffBranch?.name ? ` • ${staffBranch.name}` : ""})
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {/* Assistant Handlers (Tandem Staff) */}
                  {assistantHandlers.map((asst, idx) => (
                    <div key={idx} className="space-y-1 pt-1.5 border-t border-purple-200/60">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-semibold text-indigo-900 flex items-center gap-1">
                          <span className="h-2 w-2 rounded-full bg-indigo-500 inline-block" />
                          Assistant {idx + 1}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-indigo-700 bg-indigo-100 border border-indigo-200 px-1.5 py-0.5 rounded text-[10px]">
                            {asst.splitPercent}% Commission
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveAssistant(idx)}
                            className="text-red-500 hover:text-red-700 p-0.5 rounded hover:bg-red-50 transition-colors"
                            title="Remove assistant"
                          >
                            <X size={12} />
                          </button>
                        </div>
                      </div>
                      <select
                        value={asst.staffId}
                        onChange={e => handleUpdateAssistantStaff(idx, e.target.value)}
                        className="w-full rounded-xl border border-line px-3 py-2 text-xs outline-none focus:border-royal focus:ring-1 focus:ring-royal transition-all shadow-2xs bg-white font-medium text-ink cursor-pointer"
                      >
                        <option value="">Select Assistant Staff</option>
                        {sortedStaffList
                          .filter(s => s.id !== handledBy && !assistantHandlers.some((a, aIdx) => aIdx !== idx && a.staffId === s.id))
                          .map(s => {
                            const staffBranch = branches.find(b => b.id === s.branch_id);
                            return (
                              <option key={s.id} value={s.id}>
                                {s.full_name} ({s.role || "Staff"}{staffBranch?.name ? ` • ${staffBranch.name}` : ""})
                              </option>
                            );
                          })}
                      </select>
                    </div>
                  ))}

                  {/* Split Presets (Option 2: 70/30) */}
                  {assistantHandlers.length > 0 && (
                    <div className="pt-1.5 flex items-center justify-between gap-1 flex-wrap">
                      <span className="text-[10px] font-bold text-purple-900 uppercase">Hatian / Split:</span>
                      <div className="flex items-center gap-1">
                        {assistantHandlers.length === 1 ? (
                          <>
                            <button
                              type="button"
                              onClick={() => applySplitPreset(70, [30])}
                              className={`text-[10px] px-2 py-0.5 rounded-md font-bold transition-all ${
                                primaryHandlerSplit === 70
                                  ? "bg-purple-700 text-white shadow-2xs"
                                  : "bg-white text-ink-soft border border-line hover:bg-mist"
                              }`}
                            >
                              70% / 30% (Option 2)
                            </button>
                            <button
                              type="button"
                              onClick={() => applySplitPreset(50, [50])}
                              className={`text-[10px] px-2 py-0.5 rounded-md font-bold transition-all ${
                                primaryHandlerSplit === 50
                                  ? "bg-purple-700 text-white shadow-2xs"
                                  : "bg-white text-ink-soft border border-line hover:bg-mist"
                              }`}
                            >
                              50% / 50%
                            </button>
                            <button
                              type="button"
                              onClick={() => applySplitPreset(80, [20])}
                              className={`text-[10px] px-2 py-0.5 rounded-md font-bold transition-all ${
                                primaryHandlerSplit === 80
                                  ? "bg-purple-700 text-white shadow-2xs"
                                  : "bg-white text-ink-soft border border-line hover:bg-mist"
                              }`}
                            >
                              80% / 20%
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => applySplitPreset(60, [20, 20])}
                            className={`text-[10px] px-2 py-0.5 rounded-md font-bold transition-all ${
                              primaryHandlerSplit === 60
                                ? "bg-purple-700 text-white shadow-2xs"
                                : "bg-white text-ink-soft border border-line hover:bg-mist"
                            }`}
                          >
                            60% / 20% / 20% (3 Staff)
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Add Assistant Button */}
                  {handledBy && assistantHandlers.length < 2 && (
                    <button
                      type="button"
                      onClick={handleAddAssistant}
                      className="w-full mt-1.5 py-1.5 px-3 rounded-lg border border-dashed border-purple-300 text-purple-700 bg-white/70 hover:bg-purple-100/60 text-xs font-semibold flex items-center justify-center gap-1 transition-all"
                    >
                      <Plus size={13} />
                      {assistantHandlers.length === 0 ? "+ Magdagdag ng Assistant (2nd Staff)" : "+ Magdagdag ng 3rd Staff"}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Cart Items List */}
          <div className="flex-1 overflow-y-auto bg-[#f8fafc] p-4 sm:p-5">
            {cart.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-ink-soft text-center opacity-70">
                <ShoppingCart className="w-10 h-10 sm:w-12 sm:h-12 mb-3 sm:mb-4 stroke-[1.5]" />
                <p className="font-medium text-ink text-base sm:text-lg">Empty Cart</p>
                <p className="text-xs sm:text-sm mt-1 max-w-[200px]">Select a service or product to start a new transaction.</p>
              </div>
            ) : (
              <ul className="space-y-2 sm:space-y-3 pb-4">
                {cart.map(item => (
                  <li key={item.id} className="bg-white border border-line rounded-xl sm:rounded-2xl p-3 sm:p-4 shadow-sm flex flex-col gap-2 sm:gap-3 group relative overflow-hidden">
                    <div className="flex justify-between items-start gap-2">
                      <div className="pr-2 flex-1 min-w-0">
                        <p className="font-medium text-sm sm:text-base text-ink line-clamp-2 leading-snug">{item.name}</p>
                        {!item.isVariablePrice && (
                          <p className="text-[10px] sm:text-xs text-ink-soft mt-1 font-mono">₱{item.price.toLocaleString()} each</p>
                        )}
                      </div>
                      <span className="font-mono font-bold text-sm sm:text-base text-ink whitespace-nowrap">₱{(item.price * item.quantity).toLocaleString()}</span>
                    </div>

                    {item.isVariablePrice && (
                      <div className={`rounded-xl p-2.5 border transition-colors ${
                        item.price <= 0
                          ? "bg-amber-50/70 border-amber-300"
                          : "bg-pale/50 border-line"
                      }`}>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <label className="text-[10px] font-bold uppercase tracking-wider text-ink-soft">
                            Custom Price (₱) *
                          </label>
                          {item.price <= 0 && (
                            <span className="text-[10px] font-semibold text-amber-700">
                              Enter amount
                            </span>
                          )}
                        </div>
                        <div className="relative flex items-center">
                          <span className="absolute left-3 font-mono font-bold text-ink-soft text-sm pointer-events-none">₱</span>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            autoFocus={item.price <= 0}
                            value={item.price > 0 ? item.price : ""}
                            onChange={(e) => updateItemPrice(item.id, e.target.value === "" ? 0 : Number(e.target.value))}
                            placeholder="Ilagay ang presyo..."
                            className="w-full pl-7 pr-3 py-1.5 bg-white border border-line rounded-lg font-mono font-bold text-sm text-ink outline-none focus:border-royal focus:ring-2 focus:ring-royal/20"
                          />
                        </div>
                      </div>
                    )}
                    
                    <div className="flex items-center justify-between mt-1">
                      {/* Quantity Control */}
                      <div className="flex items-center gap-2 sm:gap-3 bg-pale rounded-lg p-1 border border-line/50">
                        <button 
                          onClick={() => updateQuantity(item.id, -1)} 
                          className="w-6 h-6 sm:w-7 sm:h-7 rounded bg-white shadow-sm flex items-center justify-center text-ink hover:text-red-600 transition-colors"
                        >
                          <Minus className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                        </button>
                        <span className="font-mono font-medium text-xs sm:text-sm w-4 text-center">{item.quantity}</span>
                        <button 
                          onClick={() => updateQuantity(item.id, 1)} 
                          disabled={item.maxStock !== undefined && item.quantity >= item.maxStock}
                          className="w-6 h-6 sm:w-7 sm:h-7 rounded bg-white shadow-sm flex items-center justify-center text-ink hover:text-royal transition-colors disabled:opacity-50 disabled:hover:text-ink"
                        >
                          <Plus className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                        </button>
                      </div>
                      
                      <button 
                        onClick={() => removeFromCart(item.id)} 
                        className="text-[10px] sm:text-xs font-medium text-red-500 hover:bg-red-50 px-2 py-1.5 rounded-md transition-colors"
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Discount Block */}
          {cart.length > 0 && (
            <div className="p-4 bg-white border-t border-line shrink-0 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink-soft uppercase">
                Add Discount (Optional)
              </div>
              <div className="flex gap-2">
                <select 
                  value={discountType} 
                  onChange={e => setDiscountType(e.target.value as "none" | "percentage" | "fixed")}
                  className="px-2 py-2 border border-line rounded-lg text-sm bg-pale w-1/3 outline-none focus:border-royal"
                >
                  <option value="none">None</option>
                  <option value="percentage">% Off</option>
                  <option value="fixed">₱ Off</option>
                </select>
                {discountType !== "none" && (
                  <input 
                    type="number" 
                    placeholder="Amount"
                    value={discountValue}
                    onChange={e => setDiscountValue(Number(e.target.value))}
                    className="flex-1 px-3 py-2 border border-line rounded-lg text-sm outline-none focus:border-royal"
                  />
                )}
              </div>
              {discountType !== "none" && (
                <input 
                  type="text" 
                  placeholder="Reason for discount (e.g. Promo, VIP, Staff)"
                  value={discountReason}
                  onChange={e => setDiscountReason(e.target.value)}
                  className="w-full px-3 py-2 border border-line rounded-lg text-sm outline-none focus:border-royal mt-2"
                />
              )}
            </div>
          )}

          {/* Payment & Summary Area */}
          <div className="bg-white border-t border-line shrink-0 pb-safe lg:pb-4 shadow-[0_-10px_20px_rgba(0,0,0,0.03)]">
            
            {/* Summary */}
            <div className="p-4 sm:p-5 border-b border-line border-dashed space-y-1 sm:space-y-2">
              <div className="flex justify-between items-center text-xs sm:text-sm">
                <span className="text-ink-soft">Subtotal</span>
                <span className="font-mono text-ink">₱{subtotal.toLocaleString()}</span>
              </div>
              {discountAmount > 0 && (
                <div className="flex justify-between items-center text-xs sm:text-sm">
                  <span className="text-red-500 font-medium">Discount {discountType === 'percentage' ? `(${discountValue}%)` : ''}</span>
                  <span className="font-mono text-red-500 font-medium">-₱{discountAmount.toLocaleString()}</span>
                </div>
              )}
              <div className="flex justify-between items-end pt-1 sm:pt-2">
                <span className="font-medium text-ink text-base sm:text-lg">Total</span>
                <span className="text-xl sm:text-3xl font-bold font-mono text-royal">₱{total.toLocaleString()}</span>
              </div>
            </div>

            {/* Payment Method Selector */}
            <div className="p-4 sm:p-5">
              <p className="text-[10px] sm:text-xs font-semibold text-ink-soft uppercase tracking-wider mb-2 sm:mb-3">Payment Method</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4 sm:mb-5">
                {PAYMENT_METHOD_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = paymentMethod === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPaymentMethod(opt.id)}
                      className={`flex flex-col items-center justify-center gap-1 sm:gap-1.5 p-2 sm:p-2.5 rounded-xl border-2 transition-all cursor-pointer ${
                        active
                          ? "border-royal bg-royal/5 text-royal"
                          : "border-line text-ink-soft hover:border-royal/30 hover:bg-pale"
                      }`}
                    >
                      <Icon size={18} className={active ? "text-royal" : ""} />
                      <span className="text-[10px] sm:text-[11px] font-semibold text-center leading-tight">
                        {opt.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              {error && <div className="mb-3 sm:mb-4 p-2 sm:p-3 bg-red-50 text-red-600 text-[10px] sm:text-sm rounded-lg flex items-center gap-2"><AlertTriangle size={14}/>{error}</div>}

              {/* Huge Action Button */}
              <button 
                onClick={handleOpenPayment} 
                disabled={cart.length === 0}
                className="w-full h-12 sm:h-16 flex justify-center items-center gap-2 sm:gap-3 rounded-xl sm:rounded-2xl bg-royal text-base sm:text-lg font-semibold text-white transition-all hover:bg-royal-deep hover:shadow-xl hover:shadow-royal/20 active:scale-[0.98] disabled:opacity-50 disabled:hover:shadow-none disabled:active:scale-100 disabled:cursor-not-allowed"
              >
                CHARGE ₱{total.toLocaleString()}
              </button>
            </div>

          </div>
        </div>

      </div>

      {renderPaymentModal()}
      {renderSuccessModal()}

      {/* History Modal */}
      {showHistoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 backdrop-blur-sm p-3 sm:p-4">
          <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]">
            <div className="flex items-center justify-between p-4 sm:p-6 border-b border-line shrink-0 bg-white">
              <h2 className="font-serif text-lg sm:text-xl font-semibold text-ink flex items-center gap-2">
                <ReceiptText className="text-royal" size={22} />
                Recent Transactions
              </h2>
              <button onClick={() => setShowHistoryModal(false)} className="p-2 -mr-2 text-ink-soft hover:text-ink hover:bg-pale rounded-full transition-colors">
                <X size={18} />
              </button>
            </div>
            
            <div className="overflow-y-auto p-3 sm:p-6 bg-[#f4f7f9] flex-1 min-h-[250px]">
              {historyLoading ? (
                <div className="flex flex-col items-center justify-center h-full text-ink-soft py-12">
                  <Loader2 className="animate-spin mb-4 text-royal" size={32} />
                  <p className="text-sm">Loading transactions...</p>
                </div>
              ) : transactions.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-ink-soft bg-white rounded-xl border border-line p-8">
                  <ReceiptText className="mx-auto mb-3 opacity-20" size={48} />
                  <p className="text-sm">No recent transactions found.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {transactions.map(t => (
                    <div key={t.reference_number} className="bg-white border border-line rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
                      <div>
                        <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                          <span className="font-mono text-sm font-semibold text-ink bg-pale px-2 py-0.5 rounded border border-line">
                            {t.reference_number}
                          </span>
                          <span className={`text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 rounded-full border ${
                            t.type === 'Retail Sale' ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}>
                            {t.type}
                          </span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${getClassificationBadgeClass(t.client_classification)}`}>
                            {getClassificationLabel(t.client_classification)}
                          </span>
                        </div>
                        <div className="text-xs font-medium text-ink-soft flex items-center gap-2 flex-wrap">
                          <span>
                            {t.date.toLocaleString('en-US', { 
                              month: 'short', day: 'numeric', 
                              hour: 'numeric', minute: '2-digit' 
                            })}
                          </span>
                          <span className="w-1 h-1 rounded-full bg-line"></span>
                          <span className="capitalize">{t.method.replace('_', ' ')}</span>
                        </div>

                        {/* Interactive Attending Staff Selector for Past Walk-in Treatments */}
                        {t.type === "Walk-in Treatment" && t.id && (
                          <div className="mt-2.5 pt-2 border-t border-line/60 flex items-center gap-2 flex-wrap">
                            <span className="text-[11px] font-medium text-ink-soft flex items-center gap-1 shrink-0">
                              <UserCheck size={12} className="text-purple-600" />
                              Attending:
                            </span>
                            {t.handled_by_name && (t.handled_by_name.includes("Lead") || t.handled_by_name.includes("+")) ? (
                              <span className="font-semibold text-purple-900 bg-purple-50 px-2.5 py-1 rounded-lg border border-purple-200 text-xs flex items-center gap-1">
                                <Users size={12} className="text-purple-600" />
                                {t.handled_by_name}
                              </span>
                            ) : (
                              <select
                                value={t.handled_by_id || ""}
                                disabled={updatingTxId === t.id}
                                onChange={(e) => handleUpdateTransactionHandler(t.id!, e.target.value)}
                                className="rounded-lg border border-line bg-pale/70 px-2 py-1 text-xs font-medium text-ink outline-none focus:border-purple-400 focus:bg-white focus:ring-1 focus:ring-purple-200 transition-all cursor-pointer max-w-[220px] truncate"
                              >
                                <option value="">Unassigned</option>
                                {sortedStaffList.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.full_name} ({s.role || "Staff"})
                                  </option>
                                ))}
                              </select>
                            )}
                            {updatingTxId === t.id && (
                              <Loader2 size={13} className="animate-spin text-purple-600 shrink-0" />
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-line/50 shrink-0">
                        <div className="font-mono font-bold text-base sm:text-lg text-ink bg-pale px-2.5 py-1 rounded-lg">
                          ₱{t.amount.toLocaleString()}
                        </div>
                        <button
                          onClick={() => window.open(`/admin/receipt/${t.reference_number}`, '_blank')}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-line rounded-lg text-ink hover:text-royal hover:border-royal hover:bg-pale transition-colors touch-manipulation min-h-[36px]"
                        >
                          <Printer size={14} />
                          Print
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

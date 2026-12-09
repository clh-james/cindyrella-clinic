// ==============================================================================
// Cindyrella Aesthetic & Wellness / Clinic & Spa Management System
// Customers Management Client with Multi-Facet Search & Complete Client File Actions
// ==============================================================================

"use client";

import { useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  Search,
  User,
  Phone,
  Mail,
  FileSpreadsheet,
  Printer,
  History,
  Eye,
  CreditCard,
  Building2,
  RefreshCw,
  MoreVertical,
  X,
  Files,
  Camera,
  ShieldCheck,
  Stethoscope,
  GitMerge,
} from "lucide-react";
import type { CompleteClientFile } from "./types";
import { getCompleteClientFile, logClientFileExport, mergeDuplicateCustomers } from "./actions";
import { generateClientFileExcel } from "@/lib/customers/client-file-excel";
import { ClientHistoryModal } from "@/components/admin/customers/ClientHistoryModal";
import { ExtractClientFileModal } from "@/components/admin/customers/ExtractClientFileModal";
import toast from "react-hot-toast";

interface CustomerListItem {
  id: string;
  customer_code?: string | null;
  first_name: string;
  last_name: string;
  phone: string;
  email: string;
  address?: string | null;
  medical_conditions?: string | null;
  allergies?: string | null;
  branch_id?: string | null;
  branch_name?: string | null;
  account_status?: string | null;
  loyalty_points?: number;
  created_at: string;
  appointments_count: number;
}

interface CustomersClientProps {
  initialCustomers: CustomerListItem[];
  branches: { id: string; name: string }[];
  canExport: boolean;
  canViewHistory: boolean;
  canPay: boolean;
  isSuperAdmin: boolean;
}

export function CustomersClient({
  initialCustomers,
  branches,
  canExport,
  canViewHistory,
  canPay,
  isSuperAdmin,
}: CustomersClientProps) {
  const router = useRouter();
  const [customers, setCustomers] = useState<CustomerListItem[]>(initialCustomers);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [keepClientId, setKeepClientId] = useState("");
  const [dupClientId, setDupClientId] = useState("");
  const [merging, setMerging] = useState(false);

  const potentialDuplicates = useMemo(() => {
    const byName = new Map<string, CustomerListItem[]>();
    for (const c of customers) {
      const key = `${c.first_name || ""} ${c.last_name || ""}`.trim().toLowerCase().replace(/\s+/g, " ");
      if (!key) continue;
      const list = byName.get(key) || [];
      list.push(c);
      byName.set(key, list);
    }
    return [...byName.entries()]
      .filter(([, list]) => list.length > 1)
      .map(([name, list]) => ({ name, list }));
  }, [customers]);

  const handleMerge = async () => {
    if (!keepClientId || !dupClientId || keepClientId === dupClientId) {
      toast.error("Please select two different clients.");
      return;
    }
    setMerging(true);
    try {
      const res = await mergeDuplicateCustomers(keepClientId, dupClientId);
      if (!res.success) {
        toast.error(res.error || "Failed to merge clients.");
      } else {
        toast.success("Duplicate client merged successfully.");
        setCustomers((prev) => prev.filter((c) => c.id !== dupClientId));
        setKeepClientId("");
        setDupClientId("");
        setShowMergeModal(false);
        router.refresh();
      }
    } finally {
      setMerging(false);
    }
  };
  const [searchTerm, setSearchTerm] = useState("");
  const [branchFilter, setBranchFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  // Selected client for history modal
  const [selectedClientFile, setSelectedClientFile] = useState<CompleteClientFile | null>(null);
  const [historyInitialTab, setHistoryInitialTab] = useState<
    "overview" | "installments" | "payments" | "pos" | "appointments" | "packages" | "refunds" | "documents" | "photos" | "waivers" | "charts" | "timeline"
  >("overview");
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [extractCustomer, setExtractCustomer] = useState<CustomerListItem | null>(null);
  const [activeMenuCustomerId, setActiveMenuCustomerId] = useState<string | null>(null);

  // Multi-facet search: Client ID, Full Name, Phone, Email, Code
  const filteredCustomers = useMemo(() => {
    return customers.filter((c) => {
      // Branch filter
      if (branchFilter !== "all" && c.branch_id && c.branch_id !== branchFilter) {
        return false;
      }

      // Status filter
      if (statusFilter !== "all") {
        const cStatus = (c.account_status || "active").toLowerCase();
        if (cStatus !== statusFilter.toLowerCase()) return false;
      }

      // Search term
      if (searchTerm.trim()) {
        const query = searchTerm.toLowerCase().trim();
        const fullName = `${c.first_name} ${c.last_name}`.toLowerCase();
        const code = (c.customer_code || "").toLowerCase();
        const id = c.id.toLowerCase();
        const phone = (c.phone || "").toLowerCase();
        const email = (c.email || "").toLowerCase();

        return (
          fullName.includes(query) ||
          code.includes(query) ||
          id.includes(query) ||
          phone.includes(query) ||
          email.includes(query)
        );
      }

      return true;
    });
  }, [customers, searchTerm, branchFilter, statusFilter]);

  // View Client Profile or Complete History action
  const handleOpenHistory = async (
    customerId: string,
    initialTab: "overview" | "installments" | "payments" | "pos" | "appointments" | "packages" | "refunds" | "documents" | "photos" | "waivers" | "charts" | "timeline" = "overview"
  ) => {
    setIsLoadingHistory(true);
    setHistoryInitialTab(initialTab);
    setActiveMenuCustomerId(null);
    try {
      const res = await getCompleteClientFile(customerId);
      if (res.success && res.data) {
        setSelectedClientFile(res.data);
      } else {
        toast.error(res.error || "Failed to load client history.");
      }
    } catch {
      toast.error("Error loading client file.");
    } finally {
      setIsLoadingHistory(false);
    }
  };

  // Direct Excel Extraction
  const handleExtractExcel = async (customerId: string, clientName: string) => {
    setActiveMenuCustomerId(null);
    const toastId = toast.loading(`Extracting complete file for ${clientName}...`);
    try {
      const res = await getCompleteClientFile(customerId);
      if (res.success && res.data) {
        const blob = generateClientFileExcel(res.data);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `Cindyrella_Client_${res.data.client.customer_code || customerId}_History.xlsx`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        await logClientFileExport(customerId, "EXCEL");
        toast.success("Excel client file extracted successfully!", { id: toastId });
      } else {
        toast.error(res.error || "Could not retrieve client records.", { id: toastId });
      }
    } catch {
      toast.error("Extraction error.", { id: toastId });
    }
  };

  // Direct Print Statement
  const handlePrintStatement = async (customerId: string) => {
    setActiveMenuCustomerId(null);
    await logClientFileExport(customerId, "STATEMENT");
    window.open(`/admin/customers/${customerId}/statement`, "_blank");
  };

  return (
    <div className="space-y-6">
      {/* HEADER & CONTROLS */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <h1 className="font-serif text-2xl font-bold text-slate-900">
            Customers &amp; Client Files
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-500">
            Client directory, installment payment tracking, treatment history &amp; audit-grade file extractions.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isLoadingHistory && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-50 text-amber-800 text-xs font-semibold border border-amber-200">
              <RefreshCw size={14} className="animate-spin text-amber-600" />
              Retrieving Client File...
            </div>
          )}
        </div>
      </div>

      {/* SEARCH AND FILTERS TOOLBAR */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="relative flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search by client ID, name, phone, email, application ref, or receipt..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-8 py-2 text-xs border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-rose-500/20 focus:border-rose-700"
          />
          {searchTerm && (
            <button
              onClick={() => setSearchTerm("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 overflow-x-auto">
          {isSuperAdmin && (
            <div className="flex items-center gap-1.5">
              <Building2 size={14} className="text-slate-400" />
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white font-medium"
              >
                <option value="all">All Branches</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white font-medium"
          >
            <option value="all">All Account Statuses</option>
            <option value="active">Active Accounts</option>
            <option value="inactive">Inactive</option>
          </select>

          <button
            type="button"
            onClick={() => setShowMergeModal(true)}
            className="inline-flex items-center gap-1.5 text-xs border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold rounded-lg px-3 py-1.5 transition-colors"
          >
            <GitMerge className="w-3.5 h-3.5" />
            Merge Duplicates
            {potentialDuplicates.length > 0 && (
              <span className="ml-0.5 rounded-full bg-amber-600 text-white px-1.5 py-0.2 text-[10px]">
                {potentialDuplicates.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* CUSTOMERS TABLE (DESKTOP) */}
      <div className="hidden lg:block bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
            <tr>
              <th className="py-3 px-4">Client ID / Code</th>
              <th className="py-3 px-4">Client Name</th>
              <th className="py-3 px-4">Contact Info</th>
              <th className="py-3 px-4">Branch</th>
              <th className="py-3 px-4 text-center">Bookings</th>
              <th className="py-3 px-4 text-center">Status</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredCustomers.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50 transition-colors">
                <td className="py-3 px-4 font-mono font-bold text-slate-800">
                  {c.customer_code || `CUST-${c.id.slice(0, 6).toUpperCase()}`}
                </td>
                <td className="py-3 px-4">
                  <span className="font-bold text-slate-900 block">
                    {c.first_name} {c.last_name}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Registered {new Date(c.created_at).toLocaleDateString("en-PH")}
                  </span>
                </td>
                <td className="py-3 px-4 text-slate-600">
                  <div className="flex items-center gap-1.5">
                    <Phone size={12} className="text-slate-400" />
                    <span>{c.phone}</span>
                  </div>
                  {c.email && (
                    <div className="flex items-center gap-1.5 text-slate-500 mt-0.5">
                      <Mail size={12} className="text-slate-400" />
                      <span>{c.email}</span>
                    </div>
                  )}
                </td>
                <td className="py-3 px-4 font-medium text-slate-700">
                  {c.branch_name || "Main Clinic"}
                </td>
                <td className="py-3 px-4 text-center font-mono font-bold text-rose-700">
                  {c.appointments_count || 0}
                </td>
                <td className="py-3 px-4 text-center">
                  <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                    {c.account_status || "Active"}
                  </span>
                </td>
                <td className="py-3 px-4 text-right">
                  <div className="flex items-center justify-end gap-1.5">
                    {/* ACTION 1: View Client Profile */}
                    <button
                      onClick={() => handleOpenHistory(c.id, "overview")}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-[11px] flex items-center gap-1 transition-colors"
                      title="View Client Profile"
                    >
                      <User size={13} className="text-slate-600" />
                      <span>Profile</span>
                    </button>

                    {/* ACTION 1.5: View Before & After Photos */}
                    <button
                      onClick={() => handleOpenHistory(c.id, "photos")}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold text-[11px] flex items-center gap-1 transition-colors border border-rose-200/60"
                      title="View Before & After Photos"
                    >
                      <Camera size={13} className="text-rose-700" />
                      <span>Photos</span>
                    </button>

                    {/* ACTION 1.6: Digital Consent Waiver */}
                    <button
                      onClick={() => handleOpenHistory(c.id, "waivers")}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold text-[11px] flex items-center gap-1 transition-colors border border-emerald-200/60"
                      title="Digital Consent Waiver & Medical Intake"
                    >
                      <ShieldCheck size={13} className="text-emerald-700" />
                      <span>Waiver</span>
                    </button>

                    {/* ACTION 1.7: Treatment Charting & Clinical EMR */}
                    <button
                      onClick={() => handleOpenHistory(c.id, "charts")}
                      className="px-2.5 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 font-semibold text-[11px] flex items-center gap-1 transition-colors border border-teal-200/60"
                      title="Clinical Treatment Chart & EMR"
                    >
                      <Stethoscope size={13} className="text-teal-700" />
                      <span>Chart</span>
                    </button>

                    {/* ACTION 2: View Complete History */}
                    <button
                      onClick={() => handleOpenHistory(c.id, "timeline")}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-[11px] flex items-center gap-1 transition-colors"
                      title="View Complete History"
                    >
                      <History size={13} className="text-rose-700" />
                      <span>History</span>
                    </button>

                    {/* ACTION 3: Extract Client File (Modal: PDF, Excel, Both) */}
                    {canExport && (
                      <button
                        onClick={() => setExtractCustomer(c)}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold text-[11px] flex items-center gap-1 transition-colors border border-rose-200/60"
                        title="Extract Client File (PDF & Excel)"
                      >
                        <Files size={13} className="text-rose-700" />
                        <span>Extract File</span>
                      </button>
                    )}

                    {/* ACTION 4: Print Client Statement */}
                    {canExport && (
                      <button
                        onClick={() => handlePrintStatement(c.id)}
                        className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                        title="Print Client Statement (PDF)"
                      >
                        <Printer size={15} />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {filteredCustomers.length === 0 && (
              <tr>
                <td colSpan={7} className="py-12 text-center text-slate-400 text-xs">
                  No customers found matching the search criteria.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* MOBILE VIEW (CARDS) */}
      <div className="grid gap-3 lg:hidden">
        {filteredCustomers.map((c) => (
          <div key={c.id} className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs space-y-3">
            <div className="flex justify-between items-start">
              <div>
                <span className="font-mono text-[10px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                  {c.customer_code || `CUST-${c.id.slice(0, 6).toUpperCase()}`}
                </span>
                <h3 className="font-bold text-slate-900 text-sm mt-1">
                  {c.first_name} {c.last_name}
                </h3>
                <p className="text-xs text-slate-500">{c.phone}</p>
              </div>

              <div className="text-right">
                <span className="text-[10px] uppercase font-bold text-slate-400">Bookings</span>
                <p className="font-mono font-bold text-rose-700 text-sm">{c.appointments_count || 0}</p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
              <span className="text-slate-500">{c.branch_name || "Main Clinic"}</span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {/* 1. View Profile */}
                <button
                  onClick={() => handleOpenHistory(c.id, "overview")}
                  className="px-2 py-1 bg-slate-100 text-slate-800 rounded font-semibold text-[11px] flex items-center gap-1"
                >
                  <User size={12} />
                  Profile
                </button>
                {/* 1.5 View Photos */}
                <button
                  onClick={() => handleOpenHistory(c.id, "photos")}
                  className="px-2 py-1 bg-rose-50 border border-rose-200 text-rose-800 rounded font-semibold text-[11px] flex items-center gap-1"
                >
                  <Camera size={12} />
                  Photos
                </button>
                {/* 1.6 Digital Waiver */}
                <button
                  onClick={() => handleOpenHistory(c.id, "waivers")}
                  className="px-2 py-1 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded font-semibold text-[11px] flex items-center gap-1"
                >
                  <ShieldCheck size={12} />
                  Waiver
                </button>
                {/* 1.7 Clinical Chart */}
                <button
                  onClick={() => handleOpenHistory(c.id, "charts")}
                  className="px-2 py-1 bg-teal-50 border border-teal-200 text-teal-800 rounded font-semibold text-[11px] flex items-center gap-1"
                >
                  <Stethoscope size={12} />
                  Chart
                </button>
                {/* 2. View History */}
                <button
                  onClick={() => handleOpenHistory(c.id, "timeline")}
                  className="px-2 py-1 bg-slate-900 text-white rounded font-semibold text-[11px] flex items-center gap-1"
                >
                  <History size={12} />
                  History
                </button>
                {/* 3. Extract File */}
                {canExport && (
                  <button
                    onClick={() => setExtractCustomer(c)}
                    className="px-2 py-1 text-rose-800 bg-rose-50 border border-rose-200 rounded font-semibold text-[11px] flex items-center gap-1"
                    title="Extract Client File"
                  >
                    <Files size={12} />
                    Extract
                  </button>
                )}
                {/* 4. Print Statement */}
                {canExport && (
                  <button
                    onClick={() => handlePrintStatement(c.id)}
                    className="p-1 text-slate-600 bg-slate-100 rounded"
                    title="Print Statement"
                  >
                    <Printer size={14} />
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
        {filteredCustomers.length === 0 && (
          <div className="bg-white p-8 rounded-xl border border-slate-200 text-center text-xs text-slate-400">
            No customers found.
          </div>
        )}
      </div>

      {/* EXTRACT CLIENT FILE MODAL (PDF / EXCEL / BOTH + DATE RANGE & BRANCH SCOPE) */}
      {extractCustomer && (
        <ExtractClientFileModal
          isOpen={true}
          onClose={() => setExtractCustomer(null)}
          customer={extractCustomer}
          branches={branches}
          isSuperAdmin={isSuperAdmin}
        />
      )}

      {/* CLIENT COMPLETE HISTORY MODAL */}
      {selectedClientFile && (
        <ClientHistoryModal
          isOpen={true}
          onClose={() => setSelectedClientFile(null)}
          clientFile={selectedClientFile}
          initialTab={historyInitialTab}
          canPay={canPay}
          onRefresh={() => handleOpenHistory(selectedClientFile.client.id, historyInitialTab)}
        />
      )}

      {/* MERGE DUPLICATE CLIENTS MODAL */}
      {showMergeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Merge Duplicate Clients</h2>
                <p className="text-xs text-slate-500">
                  Moves all appointments, packages, and A/R records from the duplicate into the primary client.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMergeModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {potentialDuplicates.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wide text-amber-800">
                  Auto-Detected Duplicates ({potentialDuplicates.length})
                </p>
                <div className="max-h-36 overflow-y-auto space-y-1.5">
                  {potentialDuplicates.map((grp) => (
                    <div
                      key={grp.name}
                      className="flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-xs border border-amber-100"
                    >
                      <span className="font-semibold text-slate-800 capitalize">
                        {grp.name} ({grp.list.length} records)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setKeepClientId(grp.list[0].id);
                          setDupClientId(grp.list[1].id);
                        }}
                        className="rounded-md bg-amber-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                      >
                        Select Pair
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Primary Client (Keep)
                </label>
                <select
                  value={keepClientId}
                  onChange={(e) => setKeepClientId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="">-- Select primary client --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.first_name} {c.last_name} ({c.phone || "No phone"} · {c.customer_code || c.id.slice(0, 6)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Duplicate Client (Merge &amp; Remove)
                </label>
                <select
                  value={dupClientId}
                  onChange={(e) => setDupClientId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="">-- Select duplicate client --</option>
                  {customers
                    .filter((c) => c.id !== keepClientId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.first_name} {c.last_name} ({c.phone || "No phone"} · {c.customer_code || c.id.slice(0, 6)})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowMergeModal(false)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={merging || !keepClientId || !dupClientId}
                onClick={handleMerge}
                className="rounded-lg bg-royal px-4 py-1.5 text-xs font-semibold text-white hover:bg-royal/90 disabled:opacity-50"
              >
                {merging ? "Merging..." : "Confirm Merge"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

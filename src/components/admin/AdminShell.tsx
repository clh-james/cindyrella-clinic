
/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import Image from "next/image";
import { useState, useEffect } from "react";
import { signOut, pingActivity } from "@/app/admin/actions";
import { createClient } from "@/lib/supabase/client";
import {
  LayoutDashboard, CreditCard, CalendarDays, Users, Sparkles, PackageOpen, Crown, Gift, Boxes,
  ReceiptText, WalletCards, Banknote, BarChart3, UserRoundCog, ShieldCheck,
  Images, Megaphone, Bell, ScrollText, Building2, Settings,
  ChevronDown, ChevronRight, Menu, X, ChevronLeft, LogOut, Check, Monitor, Activity, Clock, CheckCircle2, CalendarCheck, Scale, KeyRound, FileSpreadsheet, Coins
} from "lucide-react";
import { Can, usePermissions } from "@/components/rbac/Can";
import { NotificationCenter } from "./NotificationCenter";
import { ChangePasswordModal } from "./ChangePasswordModal";

interface NavItem {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string; size?: number | string }>;
  permission: string | string[];
  badge?: "appointments" | "inventory" | string;
  unimplemented?: boolean;
}

interface NavGroup {
  name: string;
  items: NavItem[];
}

// Navigation definition
const NAVIGATION_GROUPS: NavGroup[] = [
  {
    name: "OVERVIEW",
    items: [
      { name: "Overview", href: "/admin", icon: LayoutDashboard, permission: "dashboard.view" }
    ]
  },
  {
    name: "CORE",
    items: [
      { name: "POS", href: "/admin/pos", icon: CreditCard, permission: "pos.view" },
      { name: "Appointments", href: "/admin/appointments", icon: CalendarDays, permission: "appointments.view", badge: "appointments" },
      { name: "Customers", href: "/admin/customers", icon: Users, permission: "customers.view" },
    ]
  },
  {
    name: "BUSINESS",
    items: [
      { name: "Services", href: "/admin/services", icon: Sparkles, permission: "services.view" },
      { name: "Packages", href: "/admin/packages", icon: PackageOpen, permission: "packages.view" },
      { name: "Memberships", href: "/admin/memberships", icon: Crown, permission: "memberships.view" },
      { name: "Promos", href: "/admin/promos", icon: Gift, permission: "promos.view" },
      { name: "Inventory", href: "/admin/inventory", icon: Boxes, permission: "inventory.view", badge: "inventory" },
    ]
  },
  {
    name: "FINANCIAL MANAGEMENT",
    items: [
      { name: "Accounts Receivable", href: "/admin/accounts-receivable", icon: Coins, permission: "accounts_receivable.view" },
      { name: "A/R Dashboard", href: "/admin/accounts-receivable?tab=dashboard", icon: WalletCards, permission: "accounts_receivable.view" },
      { name: "Customer Outstanding Balances", href: "/admin/accounts-receivable?tab=outstanding", icon: Users, permission: "accounts_receivable.view" },
      { name: "Payment Collection", href: "/admin/accounts-receivable?tab=collection", icon: Banknote, permission: "accounts_receivable.collect" },
      { name: "Payment History", href: "/admin/accounts-receivable?tab=history", icon: ReceiptText, permission: "accounts_receivable.view" },
      { name: "A/R Aging Report", href: "/admin/accounts-receivable?tab=aging", icon: Clock, permission: "accounts_receivable.view" },
    ]
  },
  {
    name: "OPERATIONS",
    items: [
      { name: "Transactions", href: "/admin/transactions", icon: ReceiptText, permission: "transactions.view" },
      { name: "Cashier / Shifts", href: "/admin/shifts", icon: WalletCards, permission: "cashier.view" },
      { name: "Expenses", href: "/admin/expenses", icon: Banknote, permission: "expenses.view" },
      { name: "Bills Due", href: "/admin/bills", icon: Clock, permission: "expenses.view", badge: "bills" },
      { name: "Approvals", href: "/admin/approvals", icon: CheckCircle2, permission: "approvals.view", badge: "approvals" },
      { name: "Reports", href: "/admin/reports", icon: BarChart3, permission: "reports.view" },
      { name: "Monthly Sales Report", href: "/admin/reports/sales", icon: FileSpreadsheet, permission: "reports.view" },
      { name: "Financial Statements", href: "/admin/reports/financials", icon: Scale, permission: "reports.view" },
    ]
  },
  {
    name: "PEOPLE",
    items: [
      { name: "Staff", href: "/admin/staff", icon: UserRoundCog, permission: "staff.view" },
      { name: "My Daily Earnings", href: "/admin/commissions/my", icon: Coins, permission: ["commissions.view_own", "payroll.view_own", "attendance.self_record"] },
      { name: "My Payroll", href: "/admin/payroll/my", icon: WalletCards, permission: ["commissions.view_own", "payroll.view_own", "attendance.self_record"] },
      { name: "Staff Attendance", href: "/admin/attendance/clock", icon: Clock, permission: "attendance.self_record" },
      { name: "Daily Attendance", href: "/admin/attendance", icon: CalendarCheck, permission: "attendance.view" },
      { name: "Login Activity", href: "/admin/security/logins", icon: Activity, permission: "security.view_login_activity" },
      { name: "Payroll", href: "/admin/payroll", icon: Banknote, permission: ["payroll.view", "payroll.view_own"] },
      { name: "Roles & Permissions", href: "/admin/roles", icon: ShieldCheck, permission: "users.assign_role" },
    ]
  },
  {
    name: "MARKETING",
    items: [
      { name: "Gallery", href: "/admin/gallery", icon: Images, permission: "gallery.view" },
      { name: "Announcements", href: "/admin/announcements", icon: Megaphone, permission: "announcements.view" },
    ]
  },
  {
    name: "SECURITY",
    items: [
      { name: "Active Sessions", href: "/admin/security/sessions", icon: Monitor, permission: "security.view_active_sessions" },
      { name: "Audit Logs", href: "/admin/audit-logs", icon: ScrollText, permission: "audit_logs.view" },
    ]
  },
  {
    name: "SYSTEM",
    items: [
      { name: "Notifications", href: "/admin/notifications", icon: Bell, permission: "notifications.view" },
      { name: "Branches", href: "/admin/branches", icon: Building2, permission: "branches.view" },
      { name: "Settings", href: "/admin/settings", icon: Settings, permission: "settings.view" },
    ]
  }
];

export function AdminShell({
  fullName,
  role,
  children,
}: {
  fullName: string;
  role: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const supabase = createClient();

  // State
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [isDesktopCollapsed, setIsDesktopCollapsed] = useState(false);

  // Collapsed sections (store by group name)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  // Badges data
  const [badges, setBadges] = useState<Record<string, number>>({ appointments: 0, inventory: 0, bills: 0, approvals: 0 });

  // In-app notifications
  const [notifications, setNotifications] = useState<any[]>([]);

  // Branches
  const [branches, setBranches] = useState<any[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>("");
  const [isBranchMenuOpen, setIsBranchMenuOpen] = useState(false);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);

  // Close mobile sidebar on navigate
  useEffect(() => {
    setIsMobileOpen(false);
  }, [pathname]);

  // Inactivity Auto Logout (30 minutes) and Server Activity Ping
  useEffect(() => {
    let timeoutId: NodeJS.Timeout;
    let lastActivityAt = Date.now();
    const PING_INTERVAL_MS = 10 * 60 * 1000;

    // Ping the server at most once per 10 minutes across open tabs, only when visible & active
    const pingInterval = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastActivityAt >= PING_INTERVAL_MS) return;

      try {
        const lastServerPing = Number(localStorage.getItem("cindyrella_last_server_ping") || "0");
        if (now - lastServerPing < PING_INTERVAL_MS - 15_000) return;
        localStorage.setItem("cindyrella_last_server_ping", String(now));
      } catch {
        // Ignore storage access errors
      }

      pingActivity().catch(console.error);
    }, PING_INTERVAL_MS);

    const resetTimer = () => {
      clearTimeout(timeoutId);
      // 30 minutes = 30 * 60 * 1000 ms
      timeoutId = setTimeout(async () => {
        try {
          await signOut("AUTO_LOGOUT_INACTIVITY");
        } catch {
          // Next.js redirect throws an error, which is expected
        }
      }, 30 * 60 * 1000);
    };

    resetTimer(); // Initialize

    // Listen to user activity to reset the timer
    const events = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart'];

    // Throttle to avoid calling clearTimeout too often
    let isThrottled = false;
    const handleActivity = () => {
      if (!isThrottled) {
        lastActivityAt = Date.now();
        resetTimer();
        isThrottled = true;
        setTimeout(() => { isThrottled = false; }, 1000);
      }
    };

    events.forEach(event => window.addEventListener(event, handleActivity, { passive: true }));

    return () => {
      clearTimeout(timeoutId);
      clearInterval(pingInterval);
      events.forEach(event => window.removeEventListener(event, handleActivity));
    };
  }, []);

  // Load preferences from localStorage or auto-collapse on tablet
  useEffect(() => {
    const savedSidebar = localStorage.getItem("cindyrella_sidebar_collapsed");
    if (savedSidebar !== null) {
      if (savedSidebar === "true") setIsDesktopCollapsed(true);
      else setIsDesktopCollapsed(false);
    } else if (window.innerWidth < 1024) {
      // Auto-collapse sidebar on tablet (768px - 1023px) to maximize workspace
      setIsDesktopCollapsed(true);
    }

    const savedGroups = localStorage.getItem("cindyrella_sidebar_groups");
    if (savedGroups) setCollapsedGroups(JSON.parse(savedGroups));

    const savedBranch = localStorage.getItem("cindyrella_selected_branch");
    if (savedBranch) setSelectedBranchId(savedBranch);
  }, []);

  // Fetch branches and badge counts
  useEffect(() => {
    async function fetchData() {
      // Branches
      const { data: branchesData } = await supabase.from("branches").select("*").order("name");
      if (branchesData && branchesData.length > 0) {
        setBranches(branchesData);
        if (!localStorage.getItem("cindyrella_selected_branch")) {
          const defaultBranch = branchesData[0].id;
          setSelectedBranchId(defaultBranch);
          localStorage.setItem("cindyrella_selected_branch", defaultBranch);
        }
      }

      // Badges: Appointments
      const { count: apptCount } = await supabase
        .from("appointments")
        .select("*", { count: "exact", head: true })
        .eq("status", "pending");

      // Badges: Inventory
      const { count: invCount } = await supabase
        .from("inventory_items")
        .select("*", { count: "exact", head: true })
        .lt("current_stock", 10);

      // Badges: Bills Due
      const todayStr = new Date().toISOString().slice(0, 10);
      let billsCount = 0;
      try {
        const { count } = await supabase
          .from("bills")
          .select("*", { count: "exact", head: true })
          .not("status", "in", '("paid","cancelled")')
          .lte("due_date", todayStr);
        billsCount = count || 0;
      } catch {
        // Table might be initializing
      }

      // Badges: Approvals
      let appvCount = 0;
      try {
        const { count } = await supabase
          .from("bills")
          .select("*", { count: "exact", head: true })
          .eq("approval_status", "pending");
        appvCount = count || 0;
      } catch {
        // Table might be initializing
      }

      setBadges({
        appointments: apptCount || 0,
        inventory: invCount || 0,
        bills: billsCount,
        approvals: appvCount,
      });

      // Fetch Staff Notifications
      try {
        const { data: notifs } = await supabase
          .from("staff_notifications")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(20);
        if (notifs) setNotifications(notifs);
      } catch {
        // Table might be initializing
      }
    }
    fetchData();
  }, [supabase]);

  // Handlers
  const toggleSidebar = () => {
    const newState = !isDesktopCollapsed;
    setIsDesktopCollapsed(newState);
    localStorage.setItem("cindyrella_sidebar_collapsed", String(newState));
  };

  const toggleGroup = (groupName: string) => {
    if (isDesktopCollapsed) {
      // If collapsed, clicking a group expands the sidebar
      toggleSidebar();
      return;
    }
    const newState = { ...collapsedGroups, [groupName]: !collapsedGroups[groupName] };
    setCollapsedGroups(newState);
    localStorage.setItem("cindyrella_sidebar_groups", JSON.stringify(newState));
  };

  const selectBranch = (id: string) => {
    setSelectedBranchId(id);
    localStorage.setItem("cindyrella_selected_branch", id);
    setIsBranchMenuOpen(false);
    // Reload page to reflect branch data if app uses this localStorage
    window.location.reload();
  };

  const selectedBranch = branches.find(b => b.id === selectedBranchId) || branches[0];

  const { hasPermission, loading: permissionsLoading } = usePermissions();

  // Render navigation tree
  const renderNav = (isMobile = false) => {
    const collapsed = !isMobile && isDesktopCollapsed;

    if (permissionsLoading) {
      return (
        <div className="flex-1 p-4 space-y-4">
          <div className="h-4 w-24 bg-line/50 rounded animate-pulse" />
          <div className="space-y-2">
            <div className="h-10 w-full bg-line/30 rounded-xl animate-pulse" />
            <div className="h-10 w-full bg-line/30 rounded-xl animate-pulse" />
          </div>
        </div>
      );
    }

    return (
      <div className="flex-1 overflow-y-auto overflow-x-hidden py-4 px-3 space-y-6 scrollbar-hide">
        {NAVIGATION_GROUPS.map((group) => {
          // Check if user has permission for at least one item in this group
          const hasAnyPermissionInGroup = group.items.some(item => {
            const perms = Array.isArray(item.permission) ? item.permission : [item.permission];
            return perms.some(p => hasPermission(p));
          });

          if (!hasAnyPermissionInGroup) {
            return null; // Hide the entire group if no permissions
          }

          const isGroupCollapsed = collapsedGroups[group.name];

          return (
            <div key={group.name} className="flex flex-col gap-1">
              {/* Group Header */}
              <button
                onClick={() => toggleGroup(group.name)}
                className={`flex items-center justify-between px-3 py-1.5 text-[10px] font-bold tracking-wider text-ink-soft/70 hover:text-ink transition-colors ${collapsed ? 'justify-center cursor-pointer' : ''}`}
                aria-expanded={!isGroupCollapsed}
              >
                {!collapsed ? (
                  <>
                    <span>{group.name}</span>
                    <ChevronDown size={14} className={`transition-transform duration-200 ${isGroupCollapsed ? '-rotate-90' : ''}`} />
                  </>
                ) : (
                  <div className="h-4 w-4 rounded-full bg-line/50" /> // subtle dot for collapsed groups
                )}
              </button>

              {/* Group Items */}
              <div className={`flex flex-col gap-1 overflow-hidden transition-all duration-300 ${isGroupCollapsed && !collapsed ? 'max-h-0 opacity-0' : 'max-h-[1000px] opacity-100'}`}>
                {group.items.map((item) => {
                  const active = pathname === item.href;
                  const Icon = item.icon;
                  const badgeCount = item.badge ? badges[item.badge] : 0;

                  return (
                    <Can key={item.name} permission={Array.isArray(item.permission) ? item.permission : item.permission}>
                      <Link
                        href={item.unimplemented ? "#" : item.href}
                        onClick={(e) => {
                          if (item.unimplemented) {
                            e.preventDefault();
                          } else if (isMobile) {
                            setIsMobileOpen(false);
                          }
                        }}
                        title={collapsed ? item.name : undefined}
                        className={`group relative flex items-center gap-3 rounded-xl px-3 py-2.5 transition-all duration-200 outline-none focus-visible:ring-2 focus-visible:ring-royal ${active
                            ? "bg-royal/10 text-royal font-semibold"
                            : item.unimplemented
                              ? "text-ink-soft/50 hover:bg-pale cursor-not-allowed"
                              : "text-ink-soft hover:bg-royal/5 hover:text-royal font-medium"
                          } ${collapsed ? 'justify-center' : ''}`}
                      >
                        {active && !collapsed && (
                          <div className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-royal rounded-r-full" />
                        )}

                        <Icon size={18} className={`shrink-0 ${active ? "text-royal" : "text-ink-soft group-hover:text-royal transition-colors"} ${item.unimplemented ? "opacity-50" : ""}`} />

                        {!collapsed && (
                          <span className="flex-1 truncate text-sm">{item.name}</span>
                        )}

                        {!collapsed && badgeCount > 0 && (
                          <span className="flex h-5 items-center justify-center rounded-full bg-royal/10 px-2 text-[10px] font-bold text-royal">
                            {badgeCount}
                          </span>
                        )}
                        {!collapsed && item.unimplemented && (
                          <span className="text-[9px] uppercase tracking-wider bg-line/50 text-ink-soft px-1.5 py-0.5 rounded">Soon</span>
                        )}

                        {/* Tooltip for collapsed state */}
                        {collapsed && (
                          <div className="absolute left-full ml-4 px-2.5 py-1.5 bg-ink text-white text-xs font-medium rounded-lg shadow-lg opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all whitespace-nowrap z-50 pointer-events-none flex items-center gap-2">
                            {item.name}
                            {badgeCount > 0 && <span className="bg-royal px-1.5 rounded-full text-[10px] text-white">{badgeCount}</span>}
                          </div>
                        )}
                      </Link>
                    </Can>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="flex min-h-screen w-full bg-paper font-sans">
      {/* Mobile Drawer Overlay */}
      {isMobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="fixed inset-0 bg-ink/40 backdrop-blur-sm transition-opacity" onClick={() => setIsMobileOpen(false)} />
          <div className="relative flex w-[280px] max-w-[85vw] flex-col bg-white shadow-2xl animate-in slide-in-from-left duration-300">
            {/* Mobile Drawer Header */}
            <div className="flex h-16 shrink-0 items-center justify-between px-6 border-b border-line bg-pale/50">
              <Link href="/admin" className="flex items-center gap-2.5">
                <Image src="/logo.png" alt="Cindyrella Logo" width={32} height={32} className="rounded-full" />
                <span className="font-bold tracking-tight text-ink">CINDYRELLA</span>
              </Link>
              <button onClick={() => setIsMobileOpen(false)} className="p-2 -mr-2 text-ink-soft hover:text-ink rounded-full hover:bg-pale transition-colors">
                <X size={20} />
              </button>
            </div>
            {/* Mobile Nav */}
            {renderNav(true)}
            {/* Mobile Profile Footer */}
            <div className="border-t border-line p-4 bg-pale/30">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 shrink-0 rounded-full bg-gradient-to-br from-royal to-royal-deep text-white flex items-center justify-center font-bold text-sm shadow-sm">
                  {fullName.charAt(0)}
                </div>
                <div className="flex-1 min-w-0 cursor-pointer" onClick={() => setIsPasswordModalOpen(true)}>
                  <p className="text-sm font-bold text-ink truncate hover:text-royal transition-colors">{fullName}</p>
                  <p className="text-xs text-ink-soft capitalize truncate">{role}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsPasswordModalOpen(true)}
                  title="Change Password"
                  className="p-2 text-ink-soft hover:text-royal rounded-full hover:bg-royal/10 transition-colors"
                >
                  <KeyRound size={18} />
                </button>
                <form action={signOut}>
                  <button title="Log out" className="p-2 text-ink-soft hover:text-red-500 rounded-full hover:bg-red-50 transition-colors">
                    <LogOut size={18} />
                  </button>
                </form>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Desktop Sidebar */}
      <aside
        className={`hidden md:flex flex-col border-r border-line bg-white transition-all duration-300 shadow-sm z-30 sticky top-0 h-screen ${isDesktopCollapsed ? "w-[80px]" : "w-[260px]"
          }`}
      >
        {/* Desktop Header */}
        <div className="flex h-16 shrink-0 items-center justify-between px-4 border-b border-line bg-pale/30">
          <Link href="/admin" className={`flex items-center gap-2.5 overflow-hidden transition-all duration-300 ${isDesktopCollapsed ? 'w-0 opacity-0' : 'w-auto opacity-100'}`}>
            <Image src="/logo.png" alt="Cindyrella Logo" width={32} height={32} className="rounded-full shrink-0" />
            <div className="flex flex-col whitespace-nowrap">
              <span className="font-bold tracking-tight text-ink leading-tight text-sm">CINDYRELLA DRIP</span>
              <span className="text-[9px] uppercase tracking-wider text-ink-soft font-semibold">Aesthetic & Wellness</span>
            </div>
          </Link>

          {/* Only show logo in collapsed state */}
          {isDesktopCollapsed && (
            <Link href="/admin" className="flex items-center justify-center w-full">
              <Image src="/logo.png" alt="Cindyrella Logo" width={32} height={32} className="rounded-full shrink-0" />
            </Link>
          )}

          <button
            onClick={toggleSidebar}
            className="absolute -right-3 top-5 p-1 bg-white border border-line rounded-full text-ink-soft hover:text-royal hover:shadow-md transition-all z-40 hidden md:flex"
            aria-label={isDesktopCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {isDesktopCollapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
          </button>
        </div>

        {/* Desktop Branch Switcher */}
        {!isDesktopCollapsed && branches.length > 0 && (
          <div className="px-4 py-3 border-b border-line/50 relative">
            <button
              onClick={() => setIsBranchMenuOpen(!isBranchMenuOpen)}
              className="w-full flex items-center justify-between bg-pale hover:bg-line/30 rounded-lg px-3 py-2 transition-colors border border-transparent hover:border-line"
            >
              <div className="flex items-center gap-2 truncate">
                <Building2 size={14} className="text-royal shrink-0" />
                <span className="text-xs font-semibold text-ink truncate">{selectedBranch?.name || "Main Branch"}</span>
              </div>
              <ChevronDown size={14} className={`text-ink-soft transition-transform ${isBranchMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {/* Branch Menu Dropdown */}
            {isBranchMenuOpen && (
              <div className="absolute top-full left-4 right-4 mt-1 bg-white border border-line rounded-xl shadow-lg z-50 overflow-hidden py-1 animate-in fade-in slide-in-from-top-2 duration-200">
                <div className="px-3 py-2 text-[10px] font-bold text-ink-soft uppercase tracking-wider bg-pale/50">Switch Branch</div>
                <div className="max-h-[200px] overflow-y-auto">
                  {branches.map(b => (
                    <button
                      key={b.id}
                      onClick={() => selectBranch(b.id)}
                      className="w-full flex items-center justify-between px-3 py-2 text-sm text-left hover:bg-pale transition-colors"
                    >
                      <span className={`truncate ${selectedBranchId === b.id ? 'font-bold text-royal' : 'text-ink'}`}>
                        {b.name}
                      </span>
                      {selectedBranchId === b.id && <Check size={14} className="text-royal shrink-0" />}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Desktop Nav */}
        {renderNav()}

        {/* Desktop User Profile Footer */}
        <div className="border-t border-line p-4 bg-pale/30">
          <div className={`flex items-center ${isDesktopCollapsed ? 'justify-center' : 'justify-between'} gap-3`}>
            <div
              onClick={() => setIsPasswordModalOpen(true)}
              className="h-10 w-10 shrink-0 rounded-full bg-gradient-to-br from-royal to-royal-deep text-white flex items-center justify-center font-bold text-sm shadow-sm relative group cursor-pointer hover:ring-2 hover:ring-royal/30 transition-all"
              title="Click to Change Password"
            >
              {fullName.charAt(0)}
              {/* Tooltip for collapsed state */}
              {isDesktopCollapsed && (
                <div className="absolute left-full ml-4 px-3 py-2 bg-ink text-white text-xs font-medium rounded-lg shadow-lg opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all whitespace-nowrap z-50 pointer-events-none flex flex-col gap-0.5">
                  <span className="font-bold">{fullName}</span>
                  <span className="text-white/70 capitalize">{role}</span>
                  <span className="text-amber-300 text-[10px] mt-0.5">Click to Change Password</span>
                </div>
              )}
            </div>

            {!isDesktopCollapsed && (
              <div
                className="flex-1 min-w-0 cursor-pointer"
                onClick={() => setIsPasswordModalOpen(true)}
                title="Click to Change Password"
              >
                <p className="text-sm font-bold text-ink truncate hover:text-royal transition-colors">{fullName}</p>
                <p className="text-[10px] uppercase tracking-wider font-semibold text-royal truncate">{role}</p>
              </div>
            )}

            {!isDesktopCollapsed && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setIsPasswordModalOpen(true)}
                  title="Change Password"
                  className="p-1.5 text-ink-soft hover:text-royal rounded-lg hover:bg-royal/10 transition-colors"
                >
                  <KeyRound size={16} />
                </button>
                <form action={signOut}>
                  <button title="Log out" className="p-1.5 text-ink-soft hover:text-red-500 rounded-lg hover:bg-red-50 transition-colors">
                    <LogOut size={16} />
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col min-w-0 h-[100dvh] overflow-y-auto">
        {/* Mobile Header (Visible only on small screens) */}
        <header className="sticky top-0 z-20 flex h-14 sm:h-16 shrink-0 items-center justify-between border-b border-line bg-white/90 backdrop-blur-md px-3 sm:px-4 shadow-sm md:hidden">
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              onClick={() => setIsMobileOpen(true)}
              className="p-2 -ml-1 text-ink-soft hover:text-ink hover:bg-pale rounded-full transition-colors touch-manipulation min-w-[40px] min-h-[40px] flex items-center justify-center"
              aria-label="Open Navigation Menu"
            >
              <Menu size={22} />
            </button>
            <div className="flex items-center gap-2">
              <Image src="/logo.png" alt="Cindyrella Logo" width={26} height={26} className="rounded-full shrink-0" />
              <span className="font-bold text-ink text-base sm:text-lg tracking-tight truncate max-w-[170px] sm:max-w-none">CINDYRELLA</span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <NotificationCenter initialNotifications={notifications} />
          </div>
        </header>

        {/* Desktop Header Bar with In-App Notifications */}
        <header className="hidden md:flex h-12 shrink-0 items-center justify-between border-b border-line/60 bg-white/60 backdrop-blur-md px-6 lg:px-8 sticky top-0 z-20">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold text-ink-soft uppercase tracking-wider">
              Operations & Facility Overheads
            </span>
          </div>
          <div className="flex items-center gap-4">
            <NotificationCenter initialNotifications={notifications} />
          </div>
        </header>

        {/* Page Content */}
        <div className="flex-1 p-3 sm:p-5 md:p-6 lg:p-8 xl:p-10 w-full max-w-[1600px] mx-auto pb-28 md:pb-10">
          {children}
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <div className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-line pb-safe md:hidden flex items-center justify-around px-1 pt-1.5 shadow-[0_-10px_20px_-10px_rgba(0,0,0,0.08)]">
        {[
          { name: "Home", href: "/admin", icon: LayoutDashboard },
          { name: "POS", href: "/admin/pos", icon: CreditCard },
          { name: "Appts", href: "/admin/appointments", icon: CalendarDays },
          { name: "Clients", href: "/admin/customers", icon: Users },
        ].map(item => {
          const active = pathname === item.href;
          const Icon = item.icon;
          return (
            <Link
              key={item.name}
              href={item.href}
              className={`flex flex-col items-center justify-center flex-1 py-1 min-h-[44px] transition-colors ${active ? 'text-royal font-bold' : 'text-ink-soft hover:text-ink'}`}
            >
              <div className={`p-1 rounded-xl mb-0.5 transition-colors ${active ? 'bg-royal/10 text-royal' : ''}`}>
                <Icon size={18} className={active ? 'fill-royal/20' : ''} />
              </div>
              <span className={`text-[10px] tracking-tight leading-none ${active ? 'text-royal font-bold' : 'text-ink-soft'}`}>{item.name}</span>
            </Link>
          );
        })}

        <button
          onClick={() => setIsMobileOpen(true)}
          className="flex flex-col items-center justify-center flex-1 py-1 min-h-[44px] text-ink-soft hover:text-ink transition-colors"
          aria-label="Open More Menu"
        >
          <div className="p-1 rounded-xl mb-0.5">
            <Menu size={18} />
          </div>
          <span className="text-[10px] tracking-tight leading-none">More</span>
        </button>
      </div>

      {/* Change Password Modal */}
      <ChangePasswordModal
        isOpen={isPasswordModalOpen}
        onClose={() => setIsPasswordModalOpen(false)}
        userName={fullName}
      />
    </div>
  );
}

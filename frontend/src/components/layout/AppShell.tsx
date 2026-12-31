import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { AlertCircle, Download, Loader2, LogOut, Menu, Moon, PanelLeftClose, PanelLeftOpen, RefreshCw, Search, Settings, Smartphone, Sun, WifiOff, X } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { GlobalSearchModal } from "@/components/archive/GlobalSearchModal";
import { KarmchiveLogo } from "@/components/brand/KarmchiveLogo";
import { NotificationsPopover } from "@/components/layout/NotificationsPopover";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/ui/empty-and-avatar";
import { useAuth } from "@/contexts/AuthContext";
import { usePwaInstall } from "@/contexts/PwaInstallContext";
import { useTheme } from "@/contexts/ThemeContext";
import { useUploadQueue } from "@/contexts/UploadQueueContext";
import { ALL_NAV_ITEMS, NAV_GROUPS } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { apiRequest } from "@/lib/api";

export function AppShell({ children }: { children: ReactNode }) {
  const { user, avatarBlobUrl, logout, updateUserState } = useAuth();
  const { isStandalone, canPromptNative, bannerDismissed, dismissBanner, triggerInstall } =
    usePwaInstall();
  const {
    items: pendingUploads,
    activeCount: activeUploads,
    errorCount: failedUploads,
    retryAllFailed,
  } = useUploadQueue();
  const { resolvedTheme, setTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine);

  useEffect(() => {
    const goOffline = () => setIsOffline(true);
    const goOnline = () => setIsOffline(false);
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggleQuickTheme = async () => {
    const next = resolvedTheme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      const updated = await apiRequest<typeof user>("/users/me/preferences", {
        method: "PATCH",
        body: JSON.stringify({ theme: next }),
      });
      if (updated) updateUserState(updated);
    } catch {
      // local preference already applied
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  const currentItem = ALL_NAV_ITEMS.find((i) => location.pathname.startsWith(i.path));

  const renderNavLinks = (isCollapsed = false, onNavigate?: () => void) => (
    <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
      {NAV_GROUPS.filter((g) => !g.adminOnly || user?.role === "admin").map((group) => (
        <div key={group.title}>
          {!isCollapsed && (
            <p className="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-subtle">
              {group.title}
            </p>
          )}
          <nav className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.path}
                  to={item.path}
                  onClick={onNavigate}
                  title={isCollapsed ? item.label : undefined}
                  className={({ isActive }) =>
                    cn(
                      "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors",
                      isCollapsed && "justify-center px-2",
                      isActive
                        ? "bg-accent-soft text-accent"
                        : "text-muted hover:bg-surface-muted hover:text-foreground"
                    )
                  }
                >
                  <Icon className="h-4.5 w-4.5 shrink-0" />
                  {!isCollapsed && (
                    <span className="truncate flex-1">{item.label}</span>
                  )}
                  {!isCollapsed && item.phase && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-surface-muted text-subtle">
                      {item.phase.replace("Phase ", "P")}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </nav>
        </div>
      ))}
    </div>
  );

  const mobilePrimary = [
    ALL_NAV_ITEMS.find((i) => i.path === "/dashboard")!,
    ALL_NAV_ITEMS.find((i) => i.path === "/media")!,
    ALL_NAV_ITEMS.find((i) => i.path === "/journal")!,
    ALL_NAV_ITEMS.find((i) => i.path === "/calendar")!,
  ];

  return (
    <div className="min-h-screen flex bg-background text-foreground">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          "hidden lg:flex flex-col border-r border-border bg-surface sticky top-0 h-screen transition-all duration-200 shrink-0",
          collapsed ? "w-[74px]" : "w-[258px]"
        )}
      >
        <div
          className={cn(
            "h-16 flex items-center border-b border-border px-4",
            collapsed ? "justify-center" : "justify-between"
          )}
        >
          <NavLink to="/dashboard" className="min-w-0">
            <KarmchiveLogo size="sm" showWordmark={!collapsed} />
          </NavLink>
          {!collapsed && (
            <button
              onClick={() => setCollapsed(true)}
              className="p-1.5 rounded-md text-muted hover:bg-surface-muted hover:text-foreground transition-colors cursor-pointer"
              aria-label="Collapse sidebar"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>

        {collapsed && (
          <div className="flex justify-center pt-3">
            <button
              onClick={() => setCollapsed(false)}
              className="p-1.5 rounded-md text-muted hover:bg-surface-muted hover:text-foreground transition-colors cursor-pointer"
              aria-label="Expand sidebar"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        )}

        {renderNavLinks(collapsed)}

        <div className="p-3 border-t border-border">
          <div
            className={cn(
              "flex items-center gap-2.5 rounded-lg p-2 bg-surface-muted/60",
              collapsed && "justify-center"
            )}
          >
            <UserAvatar
              src={avatarBlobUrl}
              name={user?.profile.display_name || "K"}
              size="sm"
            />
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-foreground truncate">
                  {user?.profile.display_name}
                </p>
                <p className="text-[11px] text-muted truncate">{user?.email}</p>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 pb-[calc(4.75rem+env(safe-area-inset-bottom))] lg:pb-0">
        {/* Topbar */}
        <header className="sticky top-0 z-30 border-b border-border bg-surface/90 backdrop-blur-md pt-[env(safe-area-inset-top)]">
          <div className="min-h-16 px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-muted hover:bg-surface-muted hover:text-foreground cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="lg:hidden">
              <KarmchiveLogo size="sm" />
            </div>
            <h1 className="hidden lg:block font-display text-2xl font-semibold text-foreground truncate">
              {currentItem?.label || "KARMCHIVE"}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSearchOpen(true)}
              className="hidden sm:inline-flex text-muted font-normal"
              aria-label="Global search"
            >
              <Search className="h-3.5 w-3.5" />
              <span>Search</span>
              <kbd className="ml-1.5 rounded bg-surface-muted px-1.5 py-0.5 text-[10px] border border-border">
                Ctrl K
              </kbd>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setSearchOpen(true)}
              className="sm:hidden"
              aria-label="Search archive"
            >
              <Search className="h-4.5 w-4.5" />
            </Button>
            <NotificationsPopover />
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleQuickTheme}
              aria-label="Toggle color theme"
              title={`Switch to ${resolvedTheme === "dark" ? "light" : "dark"} mode`}
            >
              {resolvedTheme === "dark" ? (
                <Sun className="h-4.5 w-4.5" />
              ) : (
                <Moon className="h-4.5 w-4.5" />
              )}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => navigate("/settings")}
              aria-label="Settings"
              title="Settings"
              className="hidden sm:inline-flex"
            >
              <Settings className="h-4.5 w-4.5" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleLogout}
              className="hidden sm:inline-flex"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </Button>
          </div>
          </div>
        </header>

        {/* Mobile / PWA Install Banner */}
        {!isStandalone && !bannerDismissed && (
          <div
            className={cn(
              "border-b border-border bg-surface-muted/80 px-4 py-2.5 flex items-center justify-between gap-3",
              !canPromptNative && "lg:hidden"
            )}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="/icons/icon-192.png"
                alt="KARMCHIVE"
                className="h-8 w-8 rounded-lg border border-border shrink-0"
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-foreground truncate">
                  Get KARMCHIVE on your phone
                </p>
                <p className="text-[11px] text-muted truncate">
                  Free full-screen app for Android &amp; iOS
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button size="sm" onClick={() => void triggerInstall()} className="h-8 px-3 text-xs">
                <Download className="h-3.5 w-3.5" />
                Install
              </Button>
              <button
                type="button"
                onClick={dismissBanner}
                className="p-1.5 rounded-md text-muted hover:bg-surface hover:text-foreground cursor-pointer"
                aria-label="Dismiss install banner"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Offline Banner */}
        {isOffline && (
          <div className="bg-warning-soft border-b border-warning/30 px-4 py-2 text-xs text-warning flex items-center justify-center gap-2">
            <WifiOff className="h-3.5 w-3.5" />
            <span>You are currently offline. Static app shell is available, but your private archive requires a connection to sync.</span>
          </div>
        )}

        {/* Page Content */}
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-surface/95 backdrop-blur-md border-t border-border pb-[env(safe-area-inset-bottom)] select-none">
        <div className="h-16 grid grid-cols-5">
          {mobilePrimary.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.path}
                to={item.path}
                className={({ isActive }) =>
                  cn(
                    "flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors",
                    isActive ? "text-accent" : "text-muted"
                  )
                }
              >
                <Icon className="h-4.5 w-4.5" />
                <span className="truncate max-w-[64px]">
                  {item.label === "Photos & Videos" ? "Archive" : item.label}
                </span>
              </NavLink>
            );
          })}
          <button
            onClick={() => setMobileMenuOpen(true)}
            className="flex flex-col items-center justify-center gap-1 text-[11px] font-medium text-muted cursor-pointer"
          >
            <Menu className="h-4.5 w-4.5" />
            <span>More</span>
          </button>
        </div>
      </nav>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden fixed inset-0 z-40 bg-black/45 backdrop-blur-[2px]"
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", stiffness: 360, damping: 36 }}
              className="lg:hidden fixed inset-y-0 left-0 z-50 w-[280px] max-w-[85vw] bg-surface border-r border-border flex flex-col"
            >
              <div className="min-h-16 pt-[env(safe-area-inset-top)] px-4 border-b border-border flex items-center justify-between">
                <KarmchiveLogo size="sm" />
                <button
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-2 rounded-lg text-muted hover:bg-surface-muted cursor-pointer"
                  aria-label="Close menu"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              {renderNavLinks(false, () => setMobileMenuOpen(false))}
              <div className="p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] border-t border-border space-y-2">
                {!isStandalone && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      void triggerInstall();
                    }}
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    Install Mobile App
                  </Button>
                )}
                <div className="flex items-center gap-2.5 p-2 rounded-lg bg-surface-muted/60">
                  <UserAvatar
                    src={avatarBlobUrl}
                    name={user?.profile.display_name || "K"}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold truncate">{user?.profile.display_name}</p>
                    <p className="text-[11px] text-muted truncate">{user?.email}</p>
                  </div>
                </div>
                <Button variant="outline" size="sm" className="w-full" onClick={handleLogout}>
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </Button>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
      {/* Non-blocking Background Sync Pill */}
      {pendingUploads.length > 0 && (
        <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-5 left-4 z-30 flex items-center gap-2 rounded-full border border-border bg-surface/95 backdrop-blur-md px-3.5 py-2 text-xs font-medium text-foreground shadow-lg">
          {activeUploads > 0 ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent shrink-0" />
              <span>
                Saving {activeUploads} {activeUploads === 1 ? "memory" : "memories"}…
              </span>
            </>
          ) : (
            <>
              <AlertCircle className="h-3.5 w-3.5 text-danger shrink-0" />
              <span>{failedUploads} failed</span>
              <button
                type="button"
                onClick={retryAllFailed}
                className="ml-1 inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-0.5 text-[11px] font-semibold text-accent-fg cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
                Retry
              </button>
            </>
          )}
        </div>
      )}

      <GlobalSearchModal open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
}

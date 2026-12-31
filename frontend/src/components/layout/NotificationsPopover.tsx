import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bell, CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/api";
import type { NotificationItem, NotificationListResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

export function NotificationsPopover() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiRequest<NotificationListResponse>("/notifications?limit=8");
      setItems(data.items);
      setUnreadCount(data.unread_count);
    } catch {
      // ignore silently in topbar badge
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 60000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const handleMarkRead = async (n: NotificationItem) => {
    if (!n.is_read) {
      try {
        await apiRequest(`/notifications/${n.id}/read`, { method: "POST" });
        setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
        setUnreadCount((c) => Math.max(0, c - 1));
      } catch {
        // ignore
      }
    }
    setOpen(false);
    if (n.action_url) navigate(n.action_url);
  };

  const handleReadAll = async () => {
    try {
      await apiRequest("/notifications/read-all", { method: "POST" });
      setItems((prev) => prev.map((x) => ({ ...x, is_read: true })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  };

  return (
    <div ref={ref} className="relative">
      <Button
        variant="ghost"
        size="icon"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void load();
        }}
        aria-label="Notifications"
        className="relative"
      >
        <Bell className="h-4.5 w-4.5" />
        {unreadCount > 0 && (
          <span className="absolute right-1.5 top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </Button>

      {open && (
        <div
          className="absolute right-0 top-12 z-50 w-80 sm:w-96 rounded-xl border border-border bg-surface text-foreground overflow-hidden"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <span className="text-sm font-semibold">Notifications</span>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleReadAll}
                className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline cursor-pointer"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-border/70">
            {items.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-muted">
                You are all caught up. Gentle reminders will appear here.
              </p>
            ) : (
              items.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => handleMarkRead(n)}
                  className={cn(
                    "w-full px-4 py-3 text-left transition-colors hover:bg-surface-muted/60 cursor-pointer",
                    !n.is_read && "bg-accent-soft/35"
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">{n.title}</span>
                    {!n.is_read && <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-accent" />}
                  </div>
                  <p className="mt-0.5 text-xs text-muted line-clamp-2">{n.message}</p>
                </button>
              ))
            )}
          </div>

          <div className="flex items-center justify-between border-t border-border bg-surface-muted/40 px-4 py-2.5 text-xs">
            <Link to="/notifications" onClick={() => setOpen(false)} className="font-medium text-accent hover:underline">
              View all notifications
            </Link>
            <Link to="/settings" onClick={() => setOpen(false)} className="text-muted hover:text-foreground">
              Preferences
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

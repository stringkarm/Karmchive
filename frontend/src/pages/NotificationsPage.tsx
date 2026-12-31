import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Bell, CheckCheck, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-and-avatar";
import { apiRequest, ApiError } from "@/lib/api";
import type { NotificationItem, NotificationListResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

const CATEGORIES = [
  { id: "all", label: "All" },
  { id: "birthday", label: "Birthdays" },
  { id: "anniversary", label: "Anniversaries" },
  { id: "reminder", label: "Reminders" },
  { id: "letter_unlock", label: "Letters" },
  { id: "shared_invite", label: "Shared Invites" },
  { id: "backup", label: "Backups" },
  { id: "storage_warning", label: "Storage" },
];

export function NotificationsPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [category, setCategory] = useState("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (unreadOnly) params.set("unread_only", "true");
      if (category !== "all") params.set("category", category);
      const data = await apiRequest<NotificationListResponse>(`/notifications?${params.toString()}`);
      setItems(data.items);
      setUnreadCount(data.unread_count);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load notifications.");
    } finally {
      setLoading(false);
    }
  }, [category, unreadOnly]);

  useEffect(() => {
    void load();
  }, [load]);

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
    if (n.action_url) navigate(n.action_url);
  };

  const handleReadAll = async () => {
    try {
      const res = await apiRequest<{ message: string }>("/notifications/read-all", { method: "POST" });
      toast.success(res.message);
      void load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not update notifications.");
    }
  };

  const handleDismiss = async (id: string) => {
    try {
      await apiRequest(`/notifications/${id}`, { method: "DELETE" });
      setItems((prev) => prev.filter((x) => x.id !== id));
      toast.success("Notification dismissed.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not dismiss notification.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-semibold text-foreground sm:text-4xl">
            Notifications &amp; Reminders
          </h1>
          <p className="mt-1 text-sm text-muted">
            Gentle updates for upcoming dates, unlocked letters, backups, storage, and shared album invites.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant={unreadOnly ? "default" : "outline"} size="sm" onClick={() => setUnreadOnly((v) => !v)}>
            Unread only ({unreadCount})
          </Button>
          <Button variant="outline" size="sm" disabled={unreadCount === 0} onClick={handleReadAll}>
            <CheckCheck className="h-4 w-4" />
            Mark all read
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setCategory(c.id)}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer",
              category === c.id
                ? "bg-accent text-accent-fg"
                : "bg-surface-muted text-muted hover:text-foreground"
            )}
          >
            {c.label}
          </button>
        ))}
      </div>

      {loading ? (
        <Card><CardContent className="py-12 text-center text-sm text-muted">Loading notifications…</CardContent></Card>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Bell className="h-5 w-5" />}
          title="All quiet here"
          description="No notifications match this filter. You can adjust which reminders are enabled under Settings → Privacy."
        />
      ) : (
        <div className="space-y-2.5">
          {items.map((n) => (
            <Card key={n.id} className={cn(!n.is_read && "border-accent/40 bg-accent-soft/20")}>
              <CardContent className="flex items-start justify-between gap-4 p-4">
                <button
                  type="button"
                  onClick={() => handleMarkRead(n)}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">{n.title}</span>
                    <Badge variant="muted" className="capitalize">
                      {n.category.replace("_", " ")}
                    </Badge>
                    {!n.is_read && <Badge variant="default">New</Badge>}
                  </div>
                  <p className="mt-1 text-sm text-muted">{n.message}</p>
                  <p className="mt-1.5 text-[11px] text-subtle">
                    {new Date(n.created_at).toLocaleString()}
                  </p>
                </button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => handleDismiss(n.id)}
                  aria-label="Dismiss notification"
                >
                  <Trash2 className="h-4 w-4 text-muted" />
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, BookOpen, FileText, Film, FolderHeart, Image as ImageIcon, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-and-avatar";
import { apiRequest, ApiError } from "@/lib/api";
import type { TrashItem, TrashListResponse } from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";

export function TrashPage() {
  const [data, setData] = useState<TrashListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "photo" | "video" | "album" | "journal" | "document">("all");
  const [confirmAction, setConfirmAction] = useState<{ mode: "empty" } | { mode: "single"; item: TrashItem } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadTrash = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await apiRequest<TrashListResponse>("/trash");
      setData(resp);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load Trash.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTrash();
  }, [loadTrash]);

  const restoreItem = async (item: TrashItem) => {
    try {
      await apiRequest("/trash/restore", {
        method: "POST",
        body: JSON.stringify({ items: [{ item_type: item.item_type, id: item.id }] }),
      });
      toast.success(`Restored “${item.title}”.`);
      void loadTrash();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not restore item.");
    }
  };

  const executePermanentDelete = async () => {
    if (!confirmAction) return;
    setBusy(true);
    try {
      if (confirmAction.mode === "empty") {
        await apiRequest("/trash/empty", { method: "POST" });
        toast.success("Trash emptied permanently.");
      } else {
        await apiRequest("/trash/permanent-delete", {
          method: "POST",
          body: JSON.stringify({
            items: [{ item_type: confirmAction.item.item_type, id: confirmAction.item.id }],
          }),
        });
        toast.success("Item permanently deleted.");
      }
      setConfirmAction(null);
      void loadTrash();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Permanent deletion failed.");
    } finally {
      setBusy(false);
    }
  };

  const items = (data?.items || []).filter((i) => filter === "all" || i.item_type === filter);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-semibold text-foreground">Trash & Recovery</h2>
          <p className="text-sm text-muted mt-0.5">
            Deleted items are held for {data?.retention_days ?? 30} days before permanent removal.
          </p>
        </div>
        {(data?.total || 0) > 0 && (
          <Button variant="danger-outline" size="sm" onClick={() => setConfirmAction({ mode: "empty" })}>
            <Trash2 className="h-4 w-4" />
            Empty trash
          </Button>
        )}
      </div>

      {/* Filter pills */}
      <div className="flex flex-wrap gap-2">
        {(["all", "photo", "video", "album", "journal", "document"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={cn(
              "px-3 py-1.5 rounded-md text-xs font-medium capitalize border cursor-pointer transition-colors",
              filter === f
                ? "bg-accent-soft text-accent border-accent/40"
                : "bg-surface-muted text-muted border-border"
            )}
          >
            {f === "all" ? "All" : `${f}s`}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="h-40 rounded-xl bg-surface-muted animate-pulse border border-border" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Trash2 className="h-6 w-6" />}
          title="Trash is empty"
          description="Recently deleted photos, videos, and albums will appear here so you can safely recover them."
          className="py-16"
        />
      ) : (
        <div className="rounded-xl card-surface divide-y divide-border/70">
          {items.map((item) => (
            <div key={`${item.item_type}-${item.id}`} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="h-12 w-12 rounded-lg overflow-hidden bg-surface-muted border border-border flex items-center justify-center shrink-0">
                  {item.thumbnail_url ? (
                    <img src={item.thumbnail_url} alt="" className="h-full w-full object-cover" />
                  ) : item.item_type === "album" ? (
                    <FolderHeart className="h-5 w-5 text-accent" />
                  ) : item.item_type === "journal" ? (
                    <BookOpen className="h-5 w-5 text-accent" />
                  ) : item.item_type === "document" ? (
                    <FileText className="h-5 w-5 text-accent" />
                  ) : item.item_type === "video" ? (
                    <Film className="h-5 w-5 text-accent" />
                  ) : (
                    <ImageIcon className="h-5 w-5 text-accent" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-medium text-foreground truncate">{item.title}</p>
                    <Badge variant="muted" className="capitalize text-[10px]">
                      {item.item_type}
                    </Badge>
                  </div>
                  <p className="text-xs text-subtle">
                    {item.days_remaining} day(s) left
                    {item.file_size_bytes > 0 ? ` · ${formatBytes(item.file_size_bytes)}` : ""}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button size="sm" variant="outline" onClick={() => restoreItem(item)}>
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restore
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-danger hover:bg-danger-soft"
                  onClick={() => setConfirmAction({ mode: "single", item })}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete forever
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={Boolean(confirmAction)} onOpenChange={(o) => !o && setConfirmAction(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-danger flex items-center gap-2">
              <AlertTriangle className="h-5 w-5" />
              {confirmAction?.mode === "empty" ? "Empty Trash permanently?" : "Delete permanently?"}
            </DialogTitle>
            <DialogDescription>
              {confirmAction?.mode === "empty"
                ? "All items currently in Trash will be permanently erased. Media files inside deleted albums remain safe if they were not individually trashed."
                : confirmAction?.item.item_type === "album"
                  ? `Permanently delete album “${confirmAction.item.title}”? All original photos and videos remain safe in your archive.`
                  : `Permanently delete “${confirmAction?.item.title}” and its stored original file? This cannot be undone.`}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 mt-2">
            <Button variant="outline" onClick={() => setConfirmAction(null)}>Cancel</Button>
            <Button variant="danger" onClick={executePermanentDelete} disabled={busy}>
              {busy ? "Deleting…" : "Delete forever"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

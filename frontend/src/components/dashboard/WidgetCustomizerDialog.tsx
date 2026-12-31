import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { DashboardWidgetConfig } from "@/lib/types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  widgets: DashboardWidgetConfig[];
  onSave: (widgets: DashboardWidgetConfig[]) => Promise<void>;
}

export function WidgetCustomizerDialog({ open, onOpenChange, widgets, onSave }: Props) {
  const [draft, setDraft] = useState<DashboardWidgetConfig[]>(widgets);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft([...widgets].sort((a, b) => a.order - b.order));
    }
  }, [open, widgets]);

  const toggleWidget = (id: string, visible: boolean) => {
    setDraft((prev) => prev.map((w) => (w.id === id ? { ...w, visible } : w)));
  };

  const moveWidget = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draft.length) return;
    const copy = [...draft];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    setDraft(copy.map((item, idx) => ({ ...item, order: idx })));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(draft.map((item, idx) => ({ ...item, order: idx })));
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Customize Dashboard</DialogTitle>
          <DialogDescription>
            Choose which widgets appear on your personal home screen and arrange their order.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 max-h-[55vh] overflow-y-auto pr-1">
          {draft.map((widget, idx) => (
            <div
              key={widget.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-muted/40 px-3.5 py-2.5"
            >
              <div className="flex items-center gap-3 min-w-0">
                <Switch
                  checked={widget.visible}
                  onCheckedChange={(checked) => toggleWidget(widget.id, checked)}
                  aria-label={`Toggle ${widget.label}`}
                />
                <span className="text-sm font-medium text-foreground truncate">{widget.label}</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => moveWidget(idx, -1)}
                  className="p-1.5 rounded hover:bg-surface disabled:opacity-30 text-muted hover:text-foreground cursor-pointer"
                  aria-label={`Move ${widget.label} up`}
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === draft.length - 1}
                  onClick={() => moveWidget(idx, 1)}
                  className="p-1.5 rounded hover:bg-surface disabled:opacity-30 text-muted hover:text-foreground cursor-pointer"
                  aria-label={`Move ${widget.label} down`}
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-5 flex items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setDraft((prev) => prev.map((w) => ({ ...w, visible: true })))}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Show all
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? "Saving…" : "Save layout"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

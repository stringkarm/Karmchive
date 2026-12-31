import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Textarea } from "@/components/ui/input";
import { apiRequest, ApiError } from "@/lib/api";
import type { CalendarEvent, CalendarEventType } from "@/lib/types";
import { cn } from "@/lib/utils";

export const EVENT_TYPE_OPTIONS: { id: CalendarEventType; label: string; color: string }[] = [
  { id: "birthday", label: "Birthday", color: "#B4453B" },
  { id: "anniversary", label: "Anniversary", color: "#A95C42" },
  { id: "special_occasion", label: "Special Occasion", color: "#9C6B28" },
  { id: "milestone", label: "Milestone", color: "#7A5C48" },
  { id: "travel", label: "Travel Date", color: "#4E5E6F" },
  { id: "reminder", label: "Reminder", color: "#526C5B" },
  { id: "deadline", label: "Deadline", color: "#8C3B32" },
  { id: "note", label: "Note", color: "#665E57" },
];

export function EventFormModal({
  open,
  onOpenChange,
  event,
  defaultDate,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  event?: CalendarEvent | null;
  defaultDate?: string;
  onSaved: (ev: CalendarEvent) => void;
}) {
  const [title, setTitle] = useState("");
  const [eventType, setEventType] = useState<CalendarEventType>("reminder");
  const [eventDate, setEventDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [isAllDay, setIsAllDay] = useState(true);
  const [eventTime, setEventTime] = useState("09:00");
  const [recurring, setRecurring] = useState(false);
  const [locationLabel, setLocationLabel] = useState("");
  const [description, setDescription] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setTitle(event?.title || "");
      setEventType(event?.event_type || "reminder");
      setEventDate(event?.event_date || defaultDate || new Date().toISOString().slice(0, 10));
      setEndDate(event?.end_date || "");
      setIsAllDay(event ? event.is_all_day : true);
      setEventTime(event?.event_time || "09:00");
      setRecurring(event ? event.is_recurring_yearly : false);
      setLocationLabel(event?.location_label || "");
      setDescription(event?.description || "");
      setTagsText((event?.tags || []).join(", "));
    }
  }, [open, event, defaultDate]);

  const handleTypeSelect = (type: CalendarEventType) => {
    setEventType(type);
    if (!event && (type === "birthday" || type === "anniversary")) {
      setRecurring(true);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !eventDate) return;
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        event_type: eventType,
        event_date: eventDate,
        end_date: endDate || null,
        is_all_day: isAllDay,
        event_time: isAllDay ? null : eventTime || null,
        is_recurring_yearly: recurring,
        location_label: locationLabel.trim() || null,
        description: description.trim() || null,
        tags: tagsText
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      };
      const saved = event
        ? await apiRequest<CalendarEvent>(`/calendar/events/${event.id}`, {
            method: "PATCH",
            body: JSON.stringify(payload),
          })
        : await apiRequest<CalendarEvent>("/calendar/events", {
            method: "POST",
            body: JSON.stringify(payload),
          });
      toast.success(event ? "Event updated." : "Event added to your calendar.");
      onSaved(saved);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save event.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{event ? "Edit Important Date" : "Add Event or Milestone"}</DialogTitle>
          <DialogDescription>
            Preserve birthdays, anniversaries, travel dates, reminders, and life milestones.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="ev-title">Title</Label>
            <Input
              id="ev-title"
              placeholder="e.g., Mom's Birthday, Graduation Day"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </div>

          <div className="space-y-2">
            <Label>Event type</Label>
            <div className="flex flex-wrap gap-1.5">
              {EVENT_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleTypeSelect(opt.id)}
                  className={cn(
                    "px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer transition-colors",
                    eventType === opt.id
                      ? "bg-accent-soft text-accent border-accent/40"
                      : "bg-surface-muted text-muted border-border hover:text-foreground"
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="ev-date">Date</Label>
              <Input
                id="ev-date"
                type="date"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ev-end">End date (optional)</Label>
              <Input
                id="ev-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg bg-surface-muted/50 border border-border px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <Switch checked={isAllDay} onCheckedChange={setIsAllDay} id="ev-allday" />
              <Label htmlFor="ev-allday" className="cursor-pointer text-xs">
                All day
              </Label>
            </div>
            {!isAllDay && (
              <Input
                type="time"
                value={eventTime}
                onChange={(e) => setEventTime(e.target.value)}
                className="w-32 h-8 text-xs"
              />
            )}
            <div className="flex items-center gap-2.5">
              <Switch checked={recurring} onCheckedChange={setRecurring} id="ev-recur" />
              <Label htmlFor="ev-recur" className="cursor-pointer text-xs">
                Repeat yearly
              </Label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="ev-loc">Location (optional)</Label>
              <Input
                id="ev-loc"
                value={locationLabel}
                onChange={(e) => setLocationLabel(e.target.value)}
                placeholder="City, venue…"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ev-tags">Tags (comma-separated)</Label>
              <Input
                id="ev-tags"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="family, celebration"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ev-desc">Notes</Label>
            <Textarea
              id="ev-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Add details or memories associated with this date…"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : event ? "Save changes" : "Add event"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

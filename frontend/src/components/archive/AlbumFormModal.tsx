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
import type { Album } from "@/lib/types";
import { cn } from "@/lib/utils";

const PRESET_CATEGORIES = [
  "Personal",
  "Family",
  "Friends",
  "Travel",
  "School",
  "Work",
  "Birthdays",
  "Anniversaries",
  "Celebrations",
  "Special occasions",
];

export function AlbumFormModal({
  open,
  onOpenChange,
  album,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  album?: Album | null;
  onSaved: (album: Album) => void;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Personal");
  const [eventDate, setEventDate] = useState("");
  const [locationLabel, setLocationLabel] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [isFavorite, setIsFavorite] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setTitle(album?.title || "");
      setDescription(album?.description || "");
      setCategory(album?.category || "Personal");
      setEventDate(album?.event_date || "");
      setLocationLabel(album?.location_label || "");
      setTagsText((album?.tags || []).join(", "));
      setIsFavorite(Boolean(album?.is_favorite));
    }
  }, [open, album]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim() || null,
        category: category.trim() || "Personal",
        event_date: eventDate || null,
        location_label: locationLabel.trim() || null,
        tags: tagsText
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        is_favorite: isFavorite,
      };
      const saved = album
        ? await apiRequest<Album>(`/albums/${album.id}`, {
            method: "PATCH",
            body: JSON.stringify(payload),
          })
        : await apiRequest<Album>("/albums", {
            method: "POST",
            body: JSON.stringify(payload),
          });
      toast.success(album ? "Album updated." : "Album created.");
      onSaved(saved);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save album.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{album ? "Edit Album" : "Create Album"}</DialogTitle>
          <DialogDescription>
            Curate your photos and videos into a meaningful collection.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="alb-title">Album title</Label>
            <Input
              id="alb-title"
              placeholder="e.g., Baguio Trip 2026"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="alb-cat">Category (choose or type custom)</Label>
            <Input
              id="alb-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Personal, Travel, or custom…"
            />
            <div className="flex flex-wrap gap-1.5">
              {PRESET_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={cn(
                    "px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer",
                    category.toLowerCase() === cat.toLowerCase()
                      ? "bg-accent-soft text-accent border-accent/40"
                      : "bg-surface-muted text-muted border-border hover:text-foreground"
                  )}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="alb-desc">Description</Label>
            <Textarea
              id="alb-desc"
              placeholder="What makes this collection special?"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="alb-date">Date</Label>
              <Input
                id="alb-date"
                type="date"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="alb-loc">Location</Label>
              <Input
                id="alb-loc"
                placeholder="City or venue"
                value={locationLabel}
                onChange={(e) => setLocationLabel(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="alb-tags">Tags (comma-separated)</Label>
            <Input
              id="alb-tags"
              placeholder="memories, holiday, family"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
            />
          </div>

          <div className="flex items-center justify-between pt-1">
            <Label htmlFor="alb-fav" className="cursor-pointer">
              Mark as favorite album
            </Label>
            <Switch id="alb-fav" checked={isFavorite} onCheckedChange={setIsFavorite} />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : album ? "Save changes" : "Create album"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

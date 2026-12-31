import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BookOpen, CalendarDays, FileText, Film, FolderHeart, Image as ImageIcon, Loader2, MapPin, Search, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { apiRequest } from "@/lib/api";
import type { SearchResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

export function GlobalSearchModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<"all" | "photo" | "video" | "album" | "journal" | "event" | "person" | "place" | "document">("all");
  const [tag, setTag] = useState("");
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handle = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set("q", query.trim());
        if (category !== "all") params.set("category", category);
        if (tag) params.set("tag", tag);
        const data = await apiRequest<SearchResponse>(`/search?${params.toString()}`);
        setResults(data);
      } catch {
        setResults(null);
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => clearTimeout(handle);
  }, [open, query, category, tag]);

  const jump = (path: string) => {
    onOpenChange(false);
    navigate(path);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Search your archive</DialogTitle>
          <DialogDescription>
            Find photos, videos, albums, journals, and events. Private Vault contents are never included in global search.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="relative">
            <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search captions, filenames, locations, tags, or albums…"
              className="pl-9"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(["all", "photo", "video", "album", "journal", "event", "person", "place", "document"] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={cn(
                  "px-2.5 py-1 rounded-md text-xs font-medium capitalize border cursor-pointer transition-colors",
                  category === cat
                    ? "bg-accent-soft text-accent border-accent/40"
                    : "bg-surface-muted text-muted border-border"
                )}
              >
                {cat === "all" ? "All" : `${cat}s`}
              </button>
            ))}

            {results && results.available_tags.length > 0 && (
              <select
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                className="ml-auto h-7 rounded-md border border-border bg-surface px-2 text-xs text-foreground"
              >
                <option value="">All tags</option>
                {results.available_tags.map((t) => (
                  <option key={t} value={t}>
                    #{t}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        <div className="mt-4 max-h-[50vh] overflow-y-auto space-y-4 pr-1">
          {loading && (
            <div className="flex items-center justify-center py-8 text-sm text-muted gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Searching…
            </div>
          )}

          {!loading && results && results.total === 0 && (
            <p className="text-sm text-muted text-center py-8">No matching memories found.</p>
          )}

          {!loading && results && results.journals?.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle">Journal Entries</p>
              <div className="space-y-1.5">
                {results.journals.map((j) => (
                  <button
                    key={j.id}
                    type="button"
                    onClick={() => jump(`/journal?entry=${j.id}`)}
                    className="w-full flex items-center gap-3 p-2 rounded-lg border border-border/70 bg-surface-muted/40 hover:bg-accent-soft/50 text-left cursor-pointer transition-colors"
                  >
                    <div className="h-10 w-10 rounded-md bg-success-soft text-success flex items-center justify-center shrink-0">
                      <BookOpen className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground truncate">{j.title}</p>
                      <p className="text-xs text-subtle truncate">{j.entry_date}{j.mood ? ` · ${j.mood}` : ""}</p>
                    </div>
                    <Badge variant="muted">Journal</Badge>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!loading && results && results.events?.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle">Events & Dates</p>
              <div className="space-y-1.5">
                {results.events.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => jump(`/calendar?date=${ev.event_date}`)}
                    className="w-full flex items-center gap-3 p-2 rounded-lg border border-border/70 bg-surface-muted/40 hover:bg-accent-soft/50 text-left cursor-pointer transition-colors"
                  >
                    <div className="h-10 w-10 rounded-md bg-accent-soft text-accent flex items-center justify-center shrink-0">
                      <CalendarDays className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground truncate">{ev.title}</p>
                      <p className="text-xs text-subtle truncate">{ev.event_date}</p>
                    </div>
                    <Badge variant="muted" className="capitalize">{ev.event_type.replace("_", " ")}</Badge>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!loading && results && results.people?.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle">People</p>
              <div className="space-y-1.5">
                {results.people.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => jump("/people")}
                    className="w-full flex items-center gap-3 p-2 rounded-lg border border-border/70 bg-surface-muted/40 hover:bg-accent-soft/50 text-left cursor-pointer"
                  >
                    <div className="h-9 w-9 rounded-full bg-accent-soft text-accent flex items-center justify-center shrink-0">
                      <Users className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">{p.name}</p>
                      <p className="text-xs text-subtle truncate">{p.relationship_label || "Person"}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!loading && results && results.places?.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle">Places</p>
              <div className="space-y-1.5">
                {results.places.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => jump("/places")}
                    className="w-full flex items-center gap-3 p-2 rounded-lg border border-border/70 bg-surface-muted/40 hover:bg-accent-soft/50 text-left cursor-pointer"
                  >
                    <div className="h-9 w-9 rounded-md bg-accent-soft text-accent flex items-center justify-center shrink-0">
                      <MapPin className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">{pl.name}</p>
                      <p className="text-xs text-subtle truncate">{pl.address_label || (pl.has_visited ? "Visited" : "Saved")}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!loading && results && results.documents?.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle">Documents</p>
              <div className="space-y-1.5">
                {results.documents.map((doc) => (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => jump("/documents")}
                    className="w-full flex items-center gap-3 p-2 rounded-lg border border-border/70 bg-surface-muted/40 hover:bg-accent-soft/50 text-left cursor-pointer"
                  >
                    <div className="h-9 w-9 rounded-md bg-accent-soft text-accent flex items-center justify-center shrink-0">
                      <FileText className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">{doc.title}</p>
                      <p className="text-xs text-subtle truncate">{doc.category}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!loading && results && results.albums.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle">Albums</p>
              <div className="space-y-1.5">
                {results.albums.map((album) => (
                  <button
                    key={album.id}
                    type="button"
                    onClick={() => jump(`/albums/${album.id}`)}
                    className="w-full flex items-center gap-3 p-2 rounded-lg border border-border/70 bg-surface-muted/40 hover:bg-accent-soft/50 text-left cursor-pointer transition-colors"
                  >
                    <div className="h-10 w-10 rounded-md overflow-hidden bg-surface border border-border flex items-center justify-center shrink-0">
                      {album.cover_url ? (
                        <img src={album.cover_url} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <FolderHeart className="h-4 w-4 text-accent" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground truncate">{album.title}</p>
                      <p className="text-xs text-subtle">
                        {album.category} · {album.media_count} item(s)
                      </p>
                    </div>
                    <Badge variant="muted">Album</Badge>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!loading && results && results.media.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle">Photos & Videos</p>
              <div className="space-y-1.5">
                {results.media.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => jump(`/media?q=${encodeURIComponent(m.caption || m.original_filename)}`)}
                    className="w-full flex items-center gap-3 p-2 rounded-lg border border-border/70 bg-surface-muted/40 hover:bg-accent-soft/50 text-left cursor-pointer transition-colors"
                  >
                    <div className="h-10 w-10 rounded-md overflow-hidden bg-surface border border-border flex items-center justify-center shrink-0">
                      {m.thumbnail_url ? (
                        <img src={m.thumbnail_url} alt="" className="h-full w-full object-cover" />
                      ) : m.media_type === "video" ? (
                        <Film className="h-4 w-4 text-accent" />
                      ) : (
                        <ImageIcon className="h-4 w-4 text-accent" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground truncate">
                        {m.caption || m.original_filename}
                      </p>
                      <p className="text-xs text-subtle truncate">
                        {m.location_label || m.original_filename}
                      </p>
                    </div>
                    <Badge variant="muted" className="capitalize">
                      {m.media_type}
                    </Badge>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

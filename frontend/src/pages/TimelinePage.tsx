import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  BookOpen,
  CalendarDays,
  Clock,
  Film,
  Heart,
  Image as ImageIcon,
  MapPin,
  Search,
} from "lucide-react";
import { toast } from "sonner";
import { MediaViewerModal } from "@/components/archive/MediaViewerModal";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-and-avatar";
import { Input } from "@/components/ui/input";
import { apiRequest, ApiError } from "@/lib/api";
import type { MediaItem, TimelineItem, TimelineResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

export function TimelinePage() {
  const [data, setData] = useState<TimelineResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [granularity, setGranularity] = useState<"day" | "month" | "year">("month");
  const [itemType, setItemType] = useState<"all" | "photo" | "video" | "journal" | "event">("all");
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [query, setQuery] = useState("");
  const [favOnly, setFavOnly] = useState(false);

  const [viewerItems, setViewerItems] = useState<MediaItem[]>([]);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const loadTimeline = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("granularity", granularity);
      if (itemType !== "all") params.set("item_type", itemType);
      if (selectedYear) params.set("year", String(selectedYear));
      if (dateFrom) params.set("date_from", dateFrom);
      if (dateTo) params.set("date_to", dateTo);
      if (query.trim()) params.set("q", query.trim());
      if (favOnly) params.set("favorite", "true");
      const resp = await apiRequest<TimelineResponse>(`/memories/timeline?${params.toString()}`);
      setData(resp);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load timeline.");
    } finally {
      setLoading(false);
    }
  }, [granularity, itemType, selectedYear, dateFrom, dateTo, query, favOnly]);

  useEffect(() => {
    const t = setTimeout(() => void loadTimeline(), 150);
    return () => clearTimeout(t);
  }, [loadTimeline]);

  const openMediaItem = (item: TimelineItem) => {
    if (!item.media) return;
    setViewerItems([item.media]);
    setViewerIndex(0);
  };

  return (
    <div className="space-y-5 max-w-5xl">
      <div>
        <h2 className="font-display text-3xl font-semibold text-foreground">Life Timeline</h2>
        <p className="text-sm text-muted mt-0.5">
          Every photo, video, journal reflection, and milestone woven chronologically into your story.
        </p>
      </div>

      {/* Filters */}
      <div className="rounded-xl card-surface p-3.5 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your timeline…"
              className="pl-9 h-9"
            />
          </div>

          <div className="inline-flex rounded-lg bg-surface-muted p-0.5 border border-border">
            {(["day", "month", "year"] as const).map((g) => (
              <button
                key={g}
                onClick={() => setGranularity(g)}
                className={cn(
                  "px-3 py-1 rounded-md text-xs font-medium capitalize cursor-pointer",
                  granularity === g ? "bg-surface text-accent shadow-sm" : "text-muted"
                )}
              >
                {g}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 ml-auto flex-wrap">
            <Input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-36 h-8.5 text-xs"
              title="From date"
            />
            <span className="text-xs text-subtle">to</span>
            <Input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-36 h-8.5 text-xs"
              title="To date"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(["all", "photo", "video", "journal", "event"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setItemType(t)}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-medium capitalize border cursor-pointer",
                itemType === t
                  ? "bg-accent-soft text-accent border-accent/40"
                  : "bg-surface-muted text-muted border-border"
              )}
            >
              {t === "all" ? "All" : `${t}s`}
            </button>
          ))}
          <button
            onClick={() => setFavOnly((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer",
              favOnly ? "bg-danger-soft text-danger border-danger/30" : "bg-surface-muted text-muted border-border"
            )}
          >
            <Heart className={cn("h-3 w-3", favOnly && "fill-current")} />
            Favorites
          </button>

          {data && data.available_years.length > 0 && (
            <div className="flex items-center gap-1 ml-auto overflow-x-auto">
              <button
                onClick={() => setSelectedYear(null)}
                className={cn(
                  "px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer",
                  selectedYear === null ? "bg-foreground text-surface" : "text-muted hover:text-foreground"
                )}
              >
                All years
              </button>
              {data.available_years.map((yr) => (
                <button
                  key={yr}
                  onClick={() => setSelectedYear(yr)}
                  className={cn(
                    "px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer",
                    selectedYear === yr ? "bg-foreground text-surface" : "text-muted hover:text-foreground"
                  )}
                >
                  {yr}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Chronological Rail */}
      {loading ? (
        <div className="h-48 rounded-xl bg-surface-muted animate-pulse border border-border" />
      ) : !data || data.buckets.length === 0 ? (
        <EmptyState
          icon={<Clock className="h-6 w-6" />}
          title="Your timeline starts with one memory"
          description="Upload a photo, write a journal entry, or add an important date to begin building your chronological story."
          className="py-16"
        />
      ) : (
        <div className="relative pl-6 sm:pl-8 space-y-8 before:absolute before:left-2.5 sm:before:left-3 before:top-2 before:bottom-2 before:w-px before:bg-border">
          {data.buckets.map((bucket) => (
            <section key={bucket.key} className="relative space-y-3">
              <div className="absolute -left-[19px] sm:-left-[23px] top-1.5 h-3 w-3 rounded-full bg-accent ring-4 ring-background" />
              <div className="flex items-baseline gap-2.5">
                <h3 className="font-display text-2xl font-semibold text-foreground">{bucket.label}</h3>
                <span className="text-xs text-subtle">{bucket.count} memory item(s)</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {bucket.items.map((item) => {
                  const content = (
                    <div className="rounded-xl card-surface p-3.5 flex gap-3.5 hover:border-accent/50 transition-colors h-full">
                      {(item.item_type === "photo" || item.item_type === "video") && (
                        <div className="h-20 w-20 rounded-lg overflow-hidden bg-surface-muted border border-border shrink-0 flex items-center justify-center">
                          {item.thumbnail_url ? (
                            <img src={item.thumbnail_url} alt="" className="h-full w-full object-cover" />
                          ) : item.item_type === "video" ? (
                            <Film className="h-6 w-6 text-accent" />
                          ) : (
                            <ImageIcon className="h-6 w-6 text-accent" />
                          )}
                        </div>
                      )}
                      {item.item_type === "journal" && (
                        <div className="h-10 w-10 rounded-lg bg-success-soft text-success shrink-0 flex items-center justify-center">
                          <BookOpen className="h-4.5 w-4.5" />
                        </div>
                      )}
                      {item.item_type === "event" && (
                        <div className="h-10 w-10 rounded-lg bg-accent-soft text-accent shrink-0 flex items-center justify-center">
                          <CalendarDays className="h-4.5 w-4.5" />
                        </div>
                      )}

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant="muted" className="text-[10px] capitalize">
                            {item.item_type === "event"
                              ? (item.event_type || "event").replace("_", " ")
                              : item.item_type}
                          </Badge>
                          <span className="text-[11px] text-subtle">{item.item_date}</span>
                          {item.journal_mood && (
                            <span className="text-[10px] text-accent">{item.journal_mood}</span>
                          )}
                        </div>
                        <p className="text-sm font-semibold text-foreground line-clamp-1">{item.title}</p>
                        {item.subtitle && (
                          <p className="text-xs text-muted line-clamp-2">{item.subtitle}</p>
                        )}
                        {item.location_label && (
                          <p className="text-[11px] text-subtle inline-flex items-center gap-1">
                            <MapPin className="h-3 w-3" />
                            {item.location_label}
                          </p>
                        )}
                      </div>
                    </div>
                  );

                  if (item.item_type === "photo" || item.item_type === "video") {
                    return (
                      <button
                        key={`${item.item_type}-${item.id}`}
                        type="button"
                        onClick={() => openMediaItem(item)}
                        className="text-left cursor-pointer"
                      >
                        {content}
                      </button>
                    );
                  }
                  if (item.item_type === "journal") {
                    return (
                      <Link key={`${item.item_type}-${item.id}`} to={`/journal?entry=${item.id}`}>
                        {content}
                      </Link>
                    );
                  }
                  return (
                    <Link key={`${item.item_type}-${item.id}`} to={`/calendar?date=${item.item_date}`}>
                      {content}
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <MediaViewerModal
        items={viewerItems}
        currentIndex={viewerIndex}
        onClose={() => setViewerIndex(null)}
        onIndexChange={setViewerIndex}
        onUpdated={() => void loadTimeline()}
        onTrashed={() => {
          setViewerIndex(null);
          void loadTimeline();
        }}
      />
    </div>
  );
}

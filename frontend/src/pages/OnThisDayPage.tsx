import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { BookOpen, CalendarDays, Film, History, Image as ImageIcon } from "lucide-react";
import { toast } from "sonner";
import { MediaViewerModal } from "@/components/archive/MediaViewerModal";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-and-avatar";
import { Input } from "@/components/ui/input";
import { apiRequest, ApiError } from "@/lib/api";
import type { MediaItem, OnThisDayResponse } from "@/lib/types";

export function OnThisDayPage() {
  const [targetDate, setTargetDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<OnThisDayResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [viewerItems, setViewerItems] = useState<MediaItem[]>([]);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await apiRequest<OnThisDayResponse>(`/memories/on-this-day?target_date=${targetDate}`);
      setData(resp);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load On This Day.");
    } finally {
      setLoading(false);
    }
  }, [targetDate]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-semibold text-foreground">On This Day</h2>
          <p className="text-sm text-muted mt-0.5">
            Rediscover photos, videos, journal entries, and milestones from previous years.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-subtle">Explore date:</span>
          <Input
            type="date"
            value={targetDate}
            onChange={(e) => e.target.value && setTargetDate(e.target.value)}
            className="w-44 h-9 text-xs"
          />
        </div>
      </div>

      {loading ? (
        <div className="h-48 rounded-xl bg-surface-muted animate-pulse border border-border" />
      ) : !data || data.groups.length === 0 ? (
        <EmptyState
          icon={<History className="h-6 w-6" />}
          title="No memories from previous years on this date"
          description="Keep archiving photos, videos, journals, and special dates — in years ahead, KARMCHIVE will automatically bring them back here."
          className="py-16"
        />
      ) : (
        <div className="space-y-6">
          {data.groups.map((group) => {
            const mediaList = [...group.photos, ...group.videos];
            return (
              <Card key={group.year}>
                <CardHeader>
                  <div className="flex items-center gap-2.5">
                    <Badge>{group.years_ago === 1 ? "1 year ago" : `${group.years_ago} years ago`}</Badge>
                    <CardTitle>{group.year}</CardTitle>
                  </div>
                  <CardDescription>
                    {mediaList.length} media · {group.journals.length} journal · {group.events.length} event(s)
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">
                  {mediaList.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                      {mediaList.map((m, idx) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setViewerItems(mediaList);
                            setViewerIndex(idx);
                          }}
                          className="group relative aspect-square rounded-xl overflow-hidden border border-border bg-surface-muted cursor-pointer"
                        >
                          {m.thumbnail_url ? (
                            <img src={m.thumbnail_url} alt="" className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-accent">
                              {m.media_type === "video" ? <Film className="h-7 w-7" /> : <ImageIcon className="h-7 w-7" />}
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  )}

                  {group.journals.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {group.journals.map((j) => (
                        <Link
                          key={j.id}
                          to={`/journal?entry=${j.id}`}
                          className="rounded-xl border border-border bg-surface-muted/40 p-4 hover:border-accent/50 transition-colors"
                        >
                          <div className="flex items-center gap-2 text-accent text-xs font-medium mb-1">
                            <BookOpen className="h-3.5 w-3.5" />
                            Journal Entry
                          </div>
                          <p className="font-display text-xl font-semibold text-foreground">{j.title}</p>
                          <p className="text-sm text-muted line-clamp-3 mt-1">{j.content_text}</p>
                        </Link>
                      ))}
                    </div>
                  )}

                  {group.events.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {group.events.map((ev) => (
                        <Link
                          key={ev.id}
                          to={`/calendar?date=${ev.event_date}`}
                          className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface-muted/50 px-3 py-2 text-xs hover:border-accent/50"
                        >
                          <CalendarDays className="h-3.5 w-3.5 text-accent" />
                          <span className="font-medium">{ev.title}</span>
                          <span className="text-subtle capitalize">({ev.event_type.replace("_", " ")})</span>
                        </Link>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <MediaViewerModal
        items={viewerItems}
        currentIndex={viewerIndex}
        onClose={() => setViewerIndex(null)}
        onIndexChange={setViewerIndex}
        onUpdated={() => void loadData()}
        onTrashed={() => {
          setViewerIndex(null);
          void loadData();
        }}
      />
    </div>
  );
}

import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  BookOpen,
  CalendarDays,
  FolderHeart,
  Image as ImageIcon,
  MapPin,
  Play,
  Sparkles,
  Tag,
  Video,
} from "lucide-react";
import { KarmchiveLogo } from "@/components/brand/KarmchiveLogo";
import { RecapStoryModal } from "@/components/recap/RecapStoryModal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiRequest, ApiError } from "@/lib/api";
import type { SharedRecapItem } from "@/lib/types";
import { cn } from "@/lib/utils";

export function SharedRecapPage() {
  const { token } = useParams<{ token: string }>();
  const [recap, setRecap] = useState<SharedRecapItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [storyOpen, setStoryOpen] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      if (!token) {
        setError("Invalid share link.");
        setLoading(false);
        return;
      }
      try {
        const data = await apiRequest<SharedRecapItem>(`/recaps/shared/${encodeURIComponent(token)}`, {
          auth: false,
        });
        if (active) setRecap(data);
      } catch (err) {
        if (active) {
          setError(err instanceof ApiError ? err.message : "This shared recap is unavailable or expired.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [token]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6 text-sm text-muted">
        Loading shared recap…
      </div>
    );
  }

  if (error || !recap) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-center">
        <KarmchiveLogo />
        <h1 className="mt-6 font-display text-3xl font-semibold text-foreground">Recap unavailable</h1>
        <p className="mt-2 max-w-sm text-sm text-muted">{error || "This link may have expired or been revoked."}</p>
        <Link to="/" className="mt-6">
          <Button variant="outline">Back to KARMCHIVE</Button>
        </Link>
      </div>
    );
  }

  const { payload } = recap;
  const maxMonthCount = Math.max(1, ...payload.monthly_breakdown.map((b) => b.total_count));

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-surface/80 backdrop-blur-sm">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-5 py-4">
          <Link to="/">
            <KarmchiveLogo size="sm" />
          </Link>
          <Button size="sm" onClick={() => setStoryOpen(true)}>
            <Play className="h-3.5 w-3.5" />
            Play Story
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-6 px-5 py-8 sm:py-12">
        <div className="rounded-2xl bg-gradient-to-br from-[#0D0D0D] via-[#1A1A1A] to-[#050505] p-7 text-[#F5F5F5] sm:p-10">
          <div className="flex items-center gap-2 text-xs uppercase tracking-[0.2em] text-[#D4D4D4]">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Shared {recap.period_type} recap</span>
          </div>
          <h1 className="mt-2 font-serif text-4xl font-semibold sm:text-5xl">{recap.title}</h1>
          <p className="mt-2 text-sm text-white/75">
            Curated by {recap.owner_display_name} • {recap.start_date} to {recap.end_date}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {[
            { label: "Photos", value: payload.stats.total_photos, icon: ImageIcon },
            { label: "Videos", value: payload.stats.total_videos, icon: Video },
            { label: "Journal Entries", value: payload.stats.total_journals, icon: BookOpen },
            { label: "Journal Words", value: payload.stats.total_journal_words, icon: BookOpen },
            { label: "Events", value: payload.stats.total_events, icon: CalendarDays },
            { label: "Places Visited", value: payload.stats.total_places_visited, icon: MapPin },
          ].map((stat) => {
            const Icon = stat.icon;
            return (
              <Card key={stat.label}>
                <CardContent className="p-4">
                  <Icon className="h-4 w-4 text-accent" />
                  <div className="mt-2 text-2xl font-semibold">{stat.value.toLocaleString()}</div>
                  <div className="text-xs text-muted">{stat.label}</div>
                </CardContent>
              </Card>
            );
          })}
        </div>

        {payload.monthly_breakdown.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Monthly Rhythm</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex h-40 items-end gap-2 overflow-x-auto">
                {payload.monthly_breakdown.map((b) => {
                  const pct = b.total_count > 0 ? Math.max(10, (b.total_count / maxMonthCount) * 100) : 3;
                  return (
                    <div key={b.month_key} className="flex h-full min-w-[34px] flex-1 flex-col items-center justify-end gap-1.5">
                      <span className="text-[11px] text-muted">{b.total_count > 0 ? b.total_count : ""}</span>
                      <div
                        className={cn(
                          "w-full rounded-t-md",
                          b.total_count > 0 ? "bg-accent" : "bg-surface-muted"
                        )}
                        style={{ height: `${pct}%` }}
                      />
                      <span className="text-[10px] text-muted">{b.label}</span>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}

        <div className="grid gap-5 sm:grid-cols-2">
          {payload.visited_places.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <MapPin className="h-4 w-4 text-accent" />
                  Places Visited
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {payload.visited_places.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-2 rounded-lg bg-surface-muted/60 px-3 py-2">
                    <span className="truncate font-medium">{p.name}</span>
                    <span className="text-xs text-muted">{p.visited_date || "Visited"}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {payload.favorite_albums.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <FolderHeart className="h-4 w-4 text-accent" />
                  Albums
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {payload.favorite_albums.map((a) => (
                  <div key={a.id} className="flex items-center justify-between gap-2 rounded-lg bg-surface-muted/60 px-3 py-2">
                    <span className="truncate font-medium">{a.title}</span>
                    <Badge variant="default">{a.media_count}</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>

        {payload.top_tags.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Tag className="h-4 w-4 text-accent" />
                Top Tags
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {payload.top_tags.map((t) => (
                <Badge key={t.tag} variant="default">#{t.tag} · {t.count}</Badge>
              ))}
            </CardContent>
          </Card>
        )}

        <footer className="border-t border-border pt-6 text-center text-xs text-muted">
          KARMCHIVE — “Your life, your stories, your memories — kept forever.”
        </footer>
      </main>

      <RecapStoryModal
        open={storyOpen}
        onClose={() => setStoryOpen(false)}
        title={recap.title}
        periodType={recap.period_type}
        startDate={recap.start_date}
        endDate={recap.end_date}
        payload={recap.payload}
        ownerLabel={recap.owner_display_name}
      />
    </div>
  );
}

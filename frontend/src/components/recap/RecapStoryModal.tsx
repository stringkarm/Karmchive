import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  FolderHeart,
  Heart,
  Image as ImageIcon,
  MapPin,
  Pause,
  Play,
  Sparkles,
  Tag,
  Video,
  X,
} from "lucide-react";
import type { RecapPayload, RecapPeriodType } from "@/lib/types";
import { cn } from "@/lib/utils";

interface RecapStoryModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  periodType: RecapPeriodType;
  startDate: string;
  endDate: string;
  payload: RecapPayload;
  ownerLabel?: string;
}

function AnimatedNumber({ value }: { value: number }) {
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    const duration = 650;
    const start = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(eased * value));
      if (progress < 1) raf = requestAnimationFrame(tick);
    };

    setDisplay(0);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return <span>{display.toLocaleString()}</span>;
}

function formatReadableDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

const SLIDE_DURATION_MS = 6500;

export function RecapStoryModal({
  open,
  onClose,
  title,
  periodType,
  startDate,
  endDate,
  payload,
  ownerLabel,
}: RecapStoryModalProps) {
  const [slideIndex, setSlideIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const [isPlaying, setIsPlaying] = useState(true);
  const [progress, setProgress] = useState(0);

  const slides = useMemo(() => {
    const list: Array<{ id: string; label: string }> = [
      { id: "cover", label: "Cover" },
      { id: "numbers", label: "Your Numbers" },
      { id: "rhythm", label: "Monthly Rhythm" },
    ];
    if (payload.collage_media.length > 0) {
      list.push({ id: "collage", label: "Visual Highlights" });
    }
    if (payload.visited_places.length > 0 || payload.favorite_albums.length > 0) {
      list.push({ id: "places_albums", label: "Places & Albums" });
    }
    if (payload.milestones.length > 0 || payload.memorable_moments.length > 0) {
      list.push({ id: "moments", label: "Key Moments" });
    }
    if (payload.top_tags.length > 0 || payload.top_moods.length > 0) {
      list.push({ id: "themes", label: "Themes" });
    }
    list.push({ id: "closing", label: "Closing" });
    return list;
  }, [payload]);

  useEffect(() => {
    if (open) {
      setSlideIndex(0);
      setDirection(1);
      setIsPlaying(true);
      setProgress(0);
    }
  }, [open, title]);

  const goTo = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(slides.length - 1, nextIdx));
    setDirection(clamped >= slideIndex ? 1 : -1);
    setSlideIndex(clamped);
    setProgress(0);
  };

  const next = () => {
    if (slideIndex < slides.length - 1) {
      goTo(slideIndex + 1);
    } else {
      setIsPlaying(false);
      setProgress(100);
    }
  };

  const prev = () => {
    if (slideIndex > 0) {
      goTo(slideIndex - 1);
    }
  };

  useEffect(() => {
    if (!open || !isPlaying) return;
    const stepMs = 100;
    const timer = window.setInterval(() => {
      setProgress((prevPct) => {
        const nextPct = prevPct + (stepMs / SLIDE_DURATION_MS) * 100;
        if (nextPct >= 100) {
          setSlideIndex((idx) => {
            if (idx < slides.length - 1) {
              setDirection(1);
              return idx + 1;
            }
            setIsPlaying(false);
            return idx;
          });
          return 0;
        }
        return nextPct;
      });
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [open, isPlaying, slides.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
      else if (e.key === " ") {
        e.preventDefault();
        setIsPlaying((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!open) return null;

  const activeSlide = slides[slideIndex] ?? slides[0];
  const maxMonthCount = Math.max(1, ...payload.monthly_breakdown.map((b) => b.total_count));

  const slideTheme: Record<string, string> = {
    cover: "from-[#0D0D0D] via-[#1A1A1A] to-[#050505]",
    numbers: "from-[#121212] via-[#222222] to-[#080808]",
    rhythm: "from-[#0F0F0F] via-[#1F1F1F] to-[#060606]",
    collage: "from-[#0A0A0A] via-[#181818] to-[#040404]",
    places_albums: "from-[#111111] via-[#202020] to-[#070707]",
    moments: "from-[#141414] via-[#242424] to-[#090909]",
    themes: "from-[#101010] via-[#1D1D1D] to-[#050505]",
    closing: "from-[#0D0D0D] via-[#1B1B1B] to-[#040404]",
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} story presentation`}
    >
      <div
        className={cn(
          "relative flex h-full w-full flex-col overflow-hidden bg-gradient-to-br text-[#F5F5F5] transition-colors duration-700 sm:h-[90vh] sm:max-w-4xl sm:rounded-3xl sm:border sm:border-white/15 sm:shadow-2xl",
          slideTheme[activeSlide.id] ?? slideTheme.cover
        )}
      >
        {/* Subtle decorative aura */}
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-white/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-24 h-80 w-80 rounded-full bg-neutral-400/10 blur-3xl" />

        {/* Progress bars + top controls */}
        <div className="relative z-10 flex flex-col gap-3 px-5 pt-5 sm:px-8 sm:pt-6">
          <div className="flex gap-1.5">
            {slides.map((s, i) => (
              <button
                key={s.id}
                type="button"
                onClick={() => goTo(i)}
                className="h-1 flex-1 overflow-hidden rounded-full bg-white/20 cursor-pointer"
                aria-label={`Jump to slide ${i + 1}: ${s.label}`}
              >
                <div
                  className="h-full bg-[#FFFFFF] transition-[width] duration-100"
                  style={{
                    width: i < slideIndex ? "100%" : i === slideIndex ? `${progress}%` : "0%",
                  }}
                />
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between gap-2 text-xs text-white/75">
            <div className="flex items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 text-[#FFFFFF]" />
              <span className="font-medium tracking-wider uppercase">KARMCHIVE RECAP</span>
              <span className="hidden text-white/40 sm:inline">•</span>
              <span className="hidden sm:inline">{activeSlide.label}</span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 transition-colors cursor-pointer"
                aria-label={isPlaying ? "Pause story" : "Play story"}
              >
                {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 transition-colors cursor-pointer"
                aria-label="Close recap story"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Slide Body */}
        <div className="relative z-10 flex flex-1 items-center justify-center overflow-y-auto px-6 py-6 sm:px-12">
          <AnimatePresence mode="wait" custom={direction}>
            <motion.div
              key={activeSlide.id}
              custom={direction}
              initial={{ opacity: 0, x: direction > 0 ? 36 : -36 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: direction > 0 ? -36 : 36 }}
              transition={{ duration: 0.35, ease: "easeOut" }}
              className="w-full max-w-2xl"
            >
              {activeSlide.id === "cover" && (
                <div className="text-center space-y-6">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FFFFFF]/30 bg-white/10 px-4 py-1 text-xs font-medium uppercase tracking-widest text-[#FFFFFF]">
                    {periodType} edition
                  </span>
                  <h2 className="font-serif text-4xl font-semibold leading-tight tracking-tight sm:text-6xl">
                    {title}
                  </h2>
                  <p className="text-sm text-white/75 sm:text-base">
                    {formatReadableDate(startDate)} — {formatReadableDate(endDate)}
                  </p>
                  {ownerLabel && (
                    <p className="text-xs uppercase tracking-[0.2em] text-[#FFFFFF]/90">
                      Archived by {ownerLabel}
                    </p>
                  )}
                  <div className="mx-auto max-w-md border-t border-white/15 pt-5 text-sm leading-relaxed text-white/70">
                    {payload.has_data
                      ? `Every number and moment ahead comes strictly from your real KARMCHIVE records — ${payload.stats.total_memories.toLocaleString()} captured memories across ${payload.stats.active_days.toLocaleString()} active day${payload.stats.active_days === 1 ? "" : "s"}.`
                      : "No archived memories were recorded in this period yet. KARMCHIVE never invents moments — add photos, journals, or dates and regenerate anytime."}
                  </div>
                </div>
              )}

              {activeSlide.id === "numbers" && (
                <div className="space-y-7">
                  <div className="text-center">
                    <p className="text-xs uppercase tracking-[0.2em] text-[#FFFFFF]">In real numbers</p>
                    <h3 className="mt-2 font-serif text-3xl font-semibold sm:text-4xl">
                      <AnimatedNumber value={payload.stats.total_memories} /> memories preserved
                    </h3>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
                    {[
                      { label: "Photos", value: payload.stats.total_photos, icon: ImageIcon },
                      { label: "Videos", value: payload.stats.total_videos, icon: Video },
                      { label: "Journal Entries", value: payload.stats.total_journals, icon: BookOpen },
                      { label: "Journal Words", value: payload.stats.total_journal_words, icon: BookOpen },
                      { label: "Events & Milestones", value: payload.stats.total_events, icon: CalendarDays },
                      { label: "Favorites", value: payload.stats.favorite_memories, icon: Heart },
                    ].map((metric) => {
                      const Icon = metric.icon;
                      return (
                        <div
                          key={metric.label}
                          className="rounded-2xl border border-white/15 bg-white/8 p-4 backdrop-blur-sm"
                        >
                          <Icon className="h-4 w-4 text-[#FFFFFF]" />
                          <div className="mt-3 font-serif text-3xl font-semibold sm:text-4xl">
                            <AnimatedNumber value={metric.value} />
                          </div>
                          <div className="mt-1 text-xs text-white/70">{metric.label}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {activeSlide.id === "rhythm" && (
                <div className="space-y-6">
                  <div className="text-center">
                    <p className="text-xs uppercase tracking-[0.2em] text-[#FFFFFF]">Your rhythm</p>
                    <h3 className="mt-2 font-serif text-3xl font-semibold sm:text-4xl">
                      {payload.highlights.most_active_month_label
                        ? `${payload.highlights.most_active_month_label} stood out`
                        : "Waiting for your first chapter"}
                    </h3>
                    {payload.highlights.most_active_month_label && (
                      <p className="mt-2 text-sm text-white/75">
                        {payload.highlights.most_active_month_count} memor
                        {payload.highlights.most_active_month_count === 1 ? "y" : "ies"} captured in your most active month
                        {payload.highlights.most_active_day
                          ? ` • Peak day: ${formatReadableDate(payload.highlights.most_active_day)} (${payload.highlights.most_active_day_count})`
                          : ""}
                      </p>
                    )}
                  </div>

                  <div className="rounded-2xl border border-white/15 bg-white/8 p-5">
                    <div className="flex h-44 items-end gap-1.5 sm:gap-2.5">
                      {payload.monthly_breakdown.slice(-12).map((b) => {
                        const pct = b.total_count > 0 ? Math.max(10, (b.total_count / maxMonthCount) * 100) : 4;
                        const isPeak = b.month_key === payload.highlights.most_active_month_key && b.total_count > 0;
                        return (
                          <div key={b.month_key} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
                            <span className="text-[10px] text-white/65">{b.total_count > 0 ? b.total_count : ""}</span>
                            <motion.div
                              initial={{ height: 0 }}
                              animate={{ height: `${pct}%` }}
                              transition={{ duration: 0.55, ease: "easeOut" }}
                              className={cn(
                                "w-full rounded-t-md",
                                isPeak
                                  ? "bg-[#FFFFFF]"
                                  : b.total_count > 0
                                    ? "bg-white/45"
                                    : "bg-white/12"
                              )}
                              title={`${b.label}: ${b.total_count}`}
                            />
                            <span className="truncate text-[10px] text-white/70">{b.label.split(" ")[0]}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {activeSlide.id === "collage" && (
                <div className="space-y-5">
                  <div className="text-center">
                    <p className="text-xs uppercase tracking-[0.2em] text-[#FFFFFF]">Captured frames</p>
                    <h3 className="mt-2 font-serif text-3xl font-semibold sm:text-4xl">A glimpse back</h3>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3">
                    {payload.collage_media.slice(0, 6).map((item) => (
                      <div
                        key={item.id}
                        className="group relative aspect-square overflow-hidden rounded-2xl border border-white/15 bg-white/10"
                      >
                        {item.thumbnail_url || item.preview_url ? (
                          <img
                            src={item.preview_url || item.thumbnail_url || ""}
                            alt={item.caption || "Archived memory"}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-white/40">
                            <ImageIcon className="h-6 w-6" />
                          </div>
                        )}
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent p-2.5">
                          <p className="truncate text-xs font-medium text-white">
                            {item.caption || item.taken_date || "Memory"}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeSlide.id === "places_albums" && (
                <div className="space-y-6">
                  <div className="text-center">
                    <p className="text-xs uppercase tracking-[0.2em] text-[#FFFFFF]">Where & how you organized it</p>
                    <h3 className="mt-2 font-serif text-3xl font-semibold sm:text-4xl">Places & Collections</h3>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="rounded-2xl border border-white/15 bg-white/8 p-5 space-y-3">
                      <div className="flex items-center gap-2 text-sm font-medium text-[#FFFFFF]">
                        <MapPin className="h-4 w-4" />
                        <span>Visited Places ({payload.stats.total_places_visited})</span>
                      </div>
                      {payload.visited_places.length > 0 ? (
                        <ul className="space-y-2 text-sm">
                          {payload.visited_places.slice(0, 5).map((p) => (
                            <li key={p.id} className="flex items-center justify-between gap-2 border-b border-white/10 pb-2 last:border-0 last:pb-0">
                              <span className="truncate font-medium">{p.name}</span>
                              <span className="shrink-0 text-xs text-white/60">
                                {p.visited_date || "Visited"}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-white/60">No places marked as visited in this range.</p>
                      )}
                    </div>

                    <div className="rounded-2xl border border-white/15 bg-white/8 p-5 space-y-3">
                      <div className="flex items-center gap-2 text-sm font-medium text-[#FFFFFF]">
                        <FolderHeart className="h-4 w-4" />
                        <span>Albums ({payload.stats.total_albums})</span>
                      </div>
                      {payload.favorite_albums.length > 0 ? (
                        <ul className="space-y-2 text-sm">
                          {payload.favorite_albums.slice(0, 5).map((a) => (
                            <li key={a.id} className="flex items-center justify-between gap-2 border-b border-white/10 pb-2 last:border-0 last:pb-0">
                              <span className="truncate font-medium">{a.title}</span>
                              <span className="shrink-0 text-xs text-white/60">{a.media_count} items</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-white/60">No albums created in this range.</p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {activeSlide.id === "moments" && (
                <div className="space-y-5">
                  <div className="text-center">
                    <p className="text-xs uppercase tracking-[0.2em] text-[#FFFFFF]">Milestones & highlights</p>
                    <h3 className="mt-2 font-serif text-3xl font-semibold sm:text-4xl">Moments worth keeping</h3>
                  </div>
                  <div className="space-y-2.5 max-h-[52vh] overflow-y-auto pr-1">
                    {(payload.milestones.length > 0
                      ? payload.milestones.slice(0, 6).map((m) => ({
                          id: m.id,
                          title: m.title,
                          meta: `${m.event_type.replace("_", " ")} • ${formatReadableDate(m.event_date)}`,
                          location: m.location_label,
                        }))
                      : payload.memorable_moments.slice(0, 6).map((m) => ({
                          id: m.id,
                          title: m.title,
                          meta: `${m.moment_type} • ${formatReadableDate(m.moment_date)}`,
                          location: m.location_label,
                        }))
                    ).map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-center justify-between gap-4 rounded-xl border border-white/15 bg-white/8 px-4 py-3"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold">{entry.title}</div>
                          <div className="mt-0.5 text-xs capitalize text-white/65">{entry.meta}</div>
                        </div>
                        {entry.location && (
                          <span className="hidden shrink-0 items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[11px] text-white/80 sm:inline-flex">
                            <MapPin className="h-3 w-3" />
                            {entry.location}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeSlide.id === "themes" && (
                <div className="space-y-6 text-center">
                  <div>
                    <p className="text-xs uppercase tracking-[0.2em] text-[#FFFFFF]">Themes of this chapter</p>
                    <h3 className="mt-2 font-serif text-3xl font-semibold sm:text-4xl">Words & Moods</h3>
                  </div>
                  {payload.top_tags.length > 0 && (
                    <div className="flex flex-wrap justify-center gap-2.5">
                      {payload.top_tags.map((t) => (
                        <span
                          key={t.tag}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[#FFFFFF]/35 bg-white/10 px-4 py-1.5 text-sm font-medium"
                        >
                          <Tag className="h-3.5 w-3.5 text-[#FFFFFF]" />
                          {t.tag}
                          <span className="text-xs text-white/60">×{t.count}</span>
                        </span>
                      ))}
                    </div>
                  )}
                  {payload.top_moods.length > 0 && (
                    <div className="pt-2">
                      <p className="mb-2.5 text-xs uppercase tracking-widest text-white/60">Journal moods</p>
                      <div className="flex flex-wrap justify-center gap-2">
                        {payload.top_moods.map((m) => (
                          <span
                            key={m.tag}
                            className="rounded-full bg-white/20 px-3.5 py-1 text-xs font-medium text-white"
                          >
                            {m.tag} ({m.count})
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {activeSlide.id === "closing" && (
                <div className="space-y-6 text-center">
                  <Sparkles className="mx-auto h-9 w-9 text-[#FFFFFF]" />
                  <h3 className="font-serif text-4xl font-semibold leading-tight sm:text-5xl">
                    Kept forever.
                  </h3>
                  <p className="mx-auto max-w-md text-sm leading-relaxed text-white/75 sm:text-base">
                    “Your life, your stories, your memories — kept forever.”
                  </p>
                  <p className="text-xs text-white/55">
                    KARMCHIVE Recap • {title} • Timezone {payload.timezone}
                  </p>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Navigation footer */}
        <div className="relative z-10 flex items-center justify-between px-5 pb-5 sm:px-8 sm:pb-6">
          <button
            type="button"
            onClick={prev}
            disabled={slideIndex === 0}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-4 py-2 text-xs font-medium hover:bg-white/20 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
            Previous
          </button>

          <span className="text-xs text-white/60">
            {slideIndex + 1} / {slides.length}
          </span>

          <button
            type="button"
            onClick={slideIndex === slides.length - 1 ? onClose : next}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#0D0D0D] hover:bg-[#E5E5E5] transition-colors cursor-pointer"
          >
            {slideIndex === slides.length - 1 ? "Done" : "Next"}
            {slideIndex < slides.length - 1 && <ChevronRight className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}

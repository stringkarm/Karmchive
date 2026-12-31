import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Bold,
  BookOpen,
  Check,
  Film,
  Heading2,
  Heart,
  Image as ImageIcon,
  ImagePlus,
  Italic,
  List,
  ListOrdered,
  Lock,
  Maximize2,
  Minimize2,
  Minus,
  PenLine,
  Quote,
  Search,
  Sparkles,
  Trash2,
  Underline,
  X,
} from "lucide-react";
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
import { Input, Label } from "@/components/ui/input";
import { Switch } from "@/components/ui/controls";
import { apiRequest, ApiError } from "@/lib/api";
import type { JournalEntry, JournalListResponse, MediaItem, MediaListResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

const MOODS = [
  "Happy",
  "Grateful",
  "Calm",
  "Nostalgic",
  "Reflective",
  "Excited",
  "Proud",
  "Loved",
  "Tired",
  "Anxious",
];

export function JournalPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const editorRef = useRef<HTMLDivElement>(null);

  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [prompts, setPrompts] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [focusMode, setFocusMode] = useState(false);

  // Filters
  const [query, setQuery] = useState("");
  const [moodFilter, setMoodFilter] = useState("");
  const [draftsOnly, setDraftsOnly] = useState(false);
  const [favOnly, setFavOnly] = useState(false);

  // Active editor state
  const [activeId, setActiveId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [contentHtml, setContentHtml] = useState("");
  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [mood, setMood] = useState<string | null>(null);
  const [promptUsed, setPromptUsed] = useState<string | null>(null);
  const [locationLabel, setLocationLabel] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [isPrivate, setIsPrivate] = useState(true);
  const [isFavorite, setIsFavorite] = useState(false);
  const [isDraft, setIsDraft] = useState(true);
  const [attachedMedia, setAttachedMedia] = useState<MediaItem[]>([]);

  const [saveState, setSaveState] = useState<"idle" | "saving" | "draft" | "saved">("idle");
  const dirtyRef = useRef(false);

  // Media picker modal
  const [pickerOpen, setPickerOpen] = useState(false);
  const [libraryMedia, setLibraryMedia] = useState<MediaItem[]>([]);
  const [pickedIds, setPickedIds] = useState<Set<string>>(new Set());

  const hydrateEditor = useCallback((entry: JournalEntry | null, defaultDate?: string) => {
    dirtyRef.current = false;
    if (!entry) {
      setActiveId(null);
      setTitle("");
      setContentHtml("");
      setEntryDate(defaultDate || new Date().toISOString().slice(0, 10));
      setMood(null);
      setPromptUsed(null);
      setLocationLabel("");
      setTagsText("");
      setIsPrivate(true);
      setIsFavorite(false);
      setIsDraft(true);
      setAttachedMedia([]);
      setSaveState("idle");
      if (editorRef.current) editorRef.current.innerHTML = "";
      return;
    }
    setActiveId(entry.id);
    setTitle(entry.title);
    setContentHtml(entry.content_html || "");
    setEntryDate(entry.entry_date);
    setMood(entry.mood);
    setPromptUsed(entry.prompt_used);
    setLocationLabel(entry.location_label || "");
    setTagsText((entry.tags || []).join(", "));
    setIsPrivate(entry.is_private);
    setIsFavorite(entry.is_favorite);
    setIsDraft(entry.is_draft);
    setAttachedMedia(entry.media || []);
    setSaveState(entry.is_draft ? "draft" : "saved");
    if (editorRef.current) editorRef.current.innerHTML = entry.content_html || "";
  }, []);

  const loadEntries = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (moodFilter) params.set("mood", moodFilter);
      if (draftsOnly) params.set("is_draft", "true");
      if (favOnly) params.set("favorite", "true");

      const [list, promptList] = await Promise.all([
        apiRequest<JournalListResponse>(`/journals?${params.toString()}`),
        apiRequest<string[]>("/journals/prompts"),
      ]);
      setEntries(list.items);
      setPrompts(promptList);
      return list.items;
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load journal.");
      return [];
    } finally {
      setLoading(false);
    }
  }, [query, moodFilter, draftsOnly, favOnly]);

  useEffect(() => {
    void loadEntries().then((items) => {
      const entryParam = searchParams.get("entry");
      const isNew = searchParams.get("new") === "1";
      const dateParam = searchParams.get("date") || undefined;

      if (isNew) {
        hydrateEditor(null, dateParam);
        const next = new URLSearchParams(searchParams);
        next.delete("new");
        setSearchParams(next, { replace: true });
      } else if (entryParam) {
        const match = items.find((i) => i.id === entryParam);
        if (match) hydrateEditor(match);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, moodFilter, draftsOnly, favOnly]);

  const persistEntry = useCallback(
    async (publishMode?: boolean) => {
      const nextIsDraft = publishMode === true ? false : isDraft;
      const htmlContent = editorRef.current?.innerHTML ?? contentHtml;
      if (!activeId && !title.trim() && !htmlContent.replace(/<[^>]*>/g, "").trim()) {
        return;
      }

      setSaveState("saving");
      const payload = {
        title: title.trim() || "Untitled Entry",
        content_html: htmlContent,
        entry_date: entryDate,
        mood,
        prompt_used: promptUsed,
        location_label: locationLabel.trim() || null,
        tags: tagsText
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        is_private: isPrivate,
        is_favorite: isFavorite,
        is_draft: nextIsDraft,
        media_ids: attachedMedia.map((m) => m.id),
      };

      try {
        const saved = activeId
          ? await apiRequest<JournalEntry>(`/journals/${activeId}`, {
              method: "PATCH",
              body: JSON.stringify(payload),
            })
          : await apiRequest<JournalEntry>("/journals", {
              method: "POST",
              body: JSON.stringify(payload),
            });
        dirtyRef.current = false;
        setActiveId(saved.id);
        setIsDraft(saved.is_draft);
        setSaveState(saved.is_draft ? "draft" : "saved");
        setEntries((prev) => {
          const exists = prev.some((p) => p.id === saved.id);
          return exists ? prev.map((p) => (p.id === saved.id ? saved : p)) : [saved, ...prev];
        });
        if (publishMode === true) {
          toast.success("Journal entry saved.");
        }
      } catch (err) {
        setSaveState("idle");
        if (publishMode === true) {
          toast.error(err instanceof ApiError ? err.message : "Could not save entry.");
        }
      }
    },
    [
      activeId,
      attachedMedia,
      contentHtml,
      entryDate,
      isDraft,
      isFavorite,
      isPrivate,
      locationLabel,
      mood,
      promptUsed,
      tagsText,
      title,
    ]
  );

  // Debounced autosave (1.5s)
  useEffect(() => {
    if (!dirtyRef.current) return;
    const timer = setTimeout(() => {
      void persistEntry();
    }, 1500);
    return () => clearTimeout(timer);
  }, [title, contentHtml, entryDate, mood, locationLabel, tagsText, isPrivate, isFavorite, attachedMedia, persistEntry]);

  const markDirty = () => {
    dirtyRef.current = true;
    setSaveState("idle");
  };

  const execFormat = (cmd: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(cmd, false, value);
    setContentHtml(editorRef.current?.innerHTML || "");
    markDirty();
  };

  const applyPrompt = (prompt: string) => {
    setPromptUsed(prompt);
    if (!title.trim()) setTitle(prompt);
    markDirty();
    editorRef.current?.focus();
  };

  const openMediaPicker = async () => {
    setPickedIds(new Set(attachedMedia.map((m) => m.id)));
    setPickerOpen(true);
    try {
      const resp = await apiRequest<MediaListResponse>("/media?limit=200");
      setLibraryMedia(resp.items);
    } catch {
      setLibraryMedia([]);
    }
  };

  const confirmAttachedMedia = () => {
    const selected = libraryMedia.filter((m) => pickedIds.has(m.id));
    setAttachedMedia(selected);
    setPickerOpen(false);
    markDirty();
  };

  const trashActive = async () => {
    if (!activeId) return;
    try {
      await apiRequest(`/journals/${activeId}`, { method: "DELETE" });
      toast.success("Journal entry moved to Trash.");
      setEntries((prev) => prev.filter((e) => e.id !== activeId));
      hydrateEditor(null);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete entry.");
    }
  };

  const plainWordCount = (contentHtml.replace(/<[^>]*>/g, " ").trim().split(/\s+/).filter(Boolean)).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-3xl font-semibold text-foreground">Personal Journal</h2>
          <p className="text-sm text-muted mt-0.5">
            A calm, private place to reflect, remember, and write to your future self.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setFocusMode((f) => !f)}>
            {focusMode ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            {focusMode ? "Show entries" : "Focus mode"}
          </Button>
          <Button size="sm" onClick={() => hydrateEditor(null)}>
            <PenLine className="h-3.5 w-3.5" />
            New entry
          </Button>
        </div>
      </div>

      <div className={cn("grid grid-cols-1 gap-5", !focusMode && "lg:grid-cols-12")}>
        {/* Left Entry List */}
        {!focusMode && (
          <aside className="lg:col-span-4 space-y-3">
            <div className="rounded-xl card-surface p-3 space-y-2.5">
              <div className="relative">
                <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search entries…"
                  className="pl-9 h-9"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => setDraftsOnly((v) => !v)}
                  className={cn(
                    "px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer",
                    draftsOnly ? "bg-warning-soft text-warning border-warning/30" : "bg-surface-muted text-muted border-border"
                  )}
                >
                  Drafts
                </button>
                <button
                  onClick={() => setFavOnly((v) => !v)}
                  className={cn(
                    "px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer inline-flex items-center gap-1",
                    favOnly ? "bg-danger-soft text-danger border-danger/30" : "bg-surface-muted text-muted border-border"
                  )}
                >
                  <Heart className={cn("h-3 w-3", favOnly && "fill-current")} />
                  Favorites
                </button>
                <select
                  value={moodFilter}
                  onChange={(e) => setMoodFilter(e.target.value)}
                  className="h-6.5 rounded-md border border-border bg-surface px-2 text-[11px] text-foreground ml-auto"
                >
                  <option value="">All moods</option>
                  {MOODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="rounded-xl card-surface divide-y divide-border/70 max-h-[65vh] overflow-y-auto">
              {loading ? (
                <p className="p-5 text-sm text-muted">Loading entries…</p>
              ) : entries.length === 0 ? (
                <div className="p-5">
                  <EmptyState
                    icon={<BookOpen className="h-5 w-5" />}
                    title="No entries yet"
                    description="Pick a writing prompt on the right and start your first reflection."
                  />
                </div>
              ) : (
                entries.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => hydrateEditor(entry)}
                    className={cn(
                      "w-full text-left p-4 transition-colors cursor-pointer hover:bg-surface-muted/60",
                      activeId === entry.id && "bg-accent-soft/50 border-l-2 border-l-accent"
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-foreground line-clamp-1">{entry.title}</p>
                      {entry.is_favorite && <Heart className="h-3.5 w-3.5 fill-danger text-danger shrink-0 mt-0.5" />}
                    </div>
                    <p className="text-xs text-muted line-clamp-2 mt-1">
                      {entry.content_text || "Empty entry…"}
                    </p>
                    <div className="mt-2 flex items-center gap-2 flex-wrap text-[10px] text-subtle">
                      <span>{entry.entry_date}</span>
                      {entry.mood && <Badge variant="muted" className="text-[10px] py-0">{entry.mood}</Badge>}
                      {entry.is_draft && <Badge variant="warning" className="text-[10px] py-0">Draft</Badge>}
                    </div>
                  </button>
                ))
              )}
            </div>
          </aside>
        )}

        {/* Right Writing Studio */}
        <section className={cn("rounded-2xl card-surface p-5 sm:p-7 space-y-5", focusMode ? "max-w-3xl mx-auto w-full" : "lg:col-span-8")}>
          {/* Status & Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border/70">
            <div className="flex items-center gap-2 text-xs text-subtle">
              <span>{plainWordCount} words</span>
              <span>·</span>
              {saveState === "saving" && <span className="text-accent">Autosaving…</span>}
              {saveState === "draft" && <span className="text-warning">Draft saved</span>}
              {saveState === "saved" && (
                <span className="text-success inline-flex items-center gap-1">
                  <Check className="h-3 w-3" />
                  Saved
                </span>
              )}
              {saveState === "idle" && <span>Ready</span>}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsFavorite((v) => !v);
                  markDirty();
                }}
                className="p-2 rounded-lg hover:bg-surface-muted text-muted hover:text-danger cursor-pointer"
                title="Favorite entry"
              >
                <Heart className={cn("h-4 w-4", isFavorite && "fill-danger text-danger")} />
              </button>
              <Button variant="outline" size="sm" onClick={openMediaPicker}>
                <ImagePlus className="h-3.5 w-3.5" />
                Attach media
              </Button>
              {activeId && (
                <Button variant="ghost" size="sm" className="text-danger hover:bg-danger-soft" onClick={trashActive}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
              <Button size="sm" onClick={() => void persistEntry(true)}>
                Save entry
              </Button>
            </div>
          </div>

          {/* Prompts */}
          {!activeId && prompts.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-subtle inline-flex items-center gap-1">
                <Sparkles className="h-3 w-3 text-accent" />
                Need a writing prompt?
              </p>
              <div className="flex flex-wrap gap-1.5">
                {prompts.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => applyPrompt(p)}
                    className="shrink-0 rounded-full border border-border bg-surface-muted/60 hover:bg-accent-soft/60 hover:border-accent/40 px-3 py-1 text-xs text-muted hover:text-foreground cursor-pointer transition-colors"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Title & Date */}
          <div className="space-y-3">
            <input
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                markDirty();
              }}
              placeholder="Give this moment a title…"
              className="w-full bg-transparent font-display text-3xl sm:text-4xl font-semibold text-foreground placeholder:text-subtle/60 focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <Input
                type="date"
                value={entryDate}
                onChange={(e) => {
                  setEntryDate(e.target.value);
                  markDirty();
                }}
                className="w-40 h-8 text-xs"
              />
              <Input
                value={locationLabel}
                onChange={(e) => {
                  setLocationLabel(e.target.value);
                  markDirty();
                }}
                placeholder="Location (optional)"
                className="w-44 h-8 text-xs"
              />
              <Input
                value={tagsText}
                onChange={(e) => {
                  setTagsText(e.target.value);
                  markDirty();
                }}
                placeholder="Tags: gratitude, family…"
                className="w-52 h-8 text-xs"
              />
              <div className="flex items-center gap-2 ml-auto">
                <Lock className="h-3.5 w-3.5 text-accent" />
                <Label htmlFor="j-priv" className="text-xs cursor-pointer">
                  Private
                </Label>
                <Switch
                  id="j-priv"
                  checked={isPrivate}
                  onCheckedChange={(v) => {
                    setIsPrivate(v);
                    markDirty();
                  }}
                />
              </div>
            </div>
          </div>

          {/* Mood Pills */}
          <div className="flex flex-wrap gap-1.5">
            {MOODS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMood((cur) => (cur === m ? null : m));
                  markDirty();
                }}
                className={cn(
                  "px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer transition-colors",
                  mood === m
                    ? "bg-accent text-accent-fg border-accent"
                    : "bg-surface-muted/60 text-muted border-border hover:text-foreground"
                )}
              >
                {m}
              </button>
            ))}
          </div>

          {/* Rich Text Toolbar */}
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-surface-muted/70 border border-border p-1">
            {[
              { icon: Bold, cmd: "bold", title: "Bold" },
              { icon: Italic, cmd: "italic", title: "Italic" },
              { icon: Underline, cmd: "underline", title: "Underline" },
              { icon: Heading2, cmd: "formatBlock", val: "H2", title: "Heading" },
              { icon: Quote, cmd: "formatBlock", val: "BLOCKQUOTE", title: "Quote" },
              { icon: List, cmd: "insertUnorderedList", title: "Bullet list" },
              { icon: ListOrdered, cmd: "insertOrderedList", title: "Numbered list" },
              { icon: Minus, cmd: "insertHorizontalRule", title: "Divider" },
            ].map((btn) => {
              const Icon = btn.icon;
              return (
                <button
                  key={btn.title}
                  type="button"
                  title={btn.title}
                  onClick={() => execFormat(btn.cmd, btn.val)}
                  className="p-1.5 rounded hover:bg-surface text-muted hover:text-foreground cursor-pointer transition-colors"
                >
                  <Icon className="h-4 w-4" />
                </button>
              );
            })}
          </div>

          {/* Editable Canvas */}
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            onInput={(e) => {
              setContentHtml((e.target as HTMLDivElement).innerHTML);
              markDirty();
            }}
            data-placeholder="Start writing your story…"
            className="min-h-[280px] rounded-xl bg-surface-muted/25 border border-border/70 p-5 text-[15px] leading-relaxed text-foreground focus:outline-none focus:border-accent/50 [&_h2]:font-display [&_h2]:text-2xl [&_h2]:font-semibold [&_h2]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-accent [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:text-muted [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6"
          />

          {/* Attached Media Strip */}
          {attachedMedia.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-border/70">
              <p className="text-xs font-medium text-muted">Attached memories ({attachedMedia.length})</p>
              <div className="flex gap-2.5 overflow-x-auto pb-1">
                {attachedMedia.map((m) => (
                  <div key={m.id} className="relative h-20 w-20 rounded-lg overflow-hidden border border-border shrink-0 bg-surface-muted">
                    {m.thumbnail_url ? (
                      <img src={m.thumbnail_url} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center text-accent">
                        {m.media_type === "video" ? <Film className="h-5 w-5" /> : <ImageIcon className="h-5 w-5" />}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setAttachedMedia((prev) => prev.filter((x) => x.id !== m.id));
                        markDirty();
                      }}
                      className="absolute top-1 right-1 h-5 w-5 rounded-full bg-black/65 text-white flex items-center justify-center cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Attach Media Picker */}
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Attach photos or videos</DialogTitle>
            <DialogDescription>Link archived media directly to this journal entry.</DialogDescription>
          </DialogHeader>
          {libraryMedia.length === 0 ? (
            <p className="text-sm text-muted py-6 text-center">No media uploaded yet. Upload photos or videos first.</p>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-[50vh] overflow-y-auto pr-1">
              {libraryMedia.map((m) => {
                const picked = pickedIds.has(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() =>
                      setPickedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(m.id)) next.delete(m.id);
                        else next.add(m.id);
                        return next;
                      })
                    }
                    className={cn(
                      "aspect-square rounded-lg overflow-hidden border-2 cursor-pointer",
                      picked ? "border-accent ring-2 ring-accent/40" : "border-border"
                    )}
                  >
                    {m.thumbnail_url ? (
                      <img src={m.thumbnail_url} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-surface-muted text-accent">
                        {m.media_type === "video" ? <Film className="h-6 w-6" /> : <ImageIcon className="h-6 w-6" />}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPickerOpen(false)}>Cancel</Button>
            <Button onClick={confirmAttachedMedia}>Attach ({pickedIds.size})</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

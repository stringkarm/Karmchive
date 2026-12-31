import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Calendar,
  Heart,
  Image as ImageIcon,
  ImagePlus,
  Lock,
  Mail,
  MailOpen,
  PenLine,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-and-avatar";
import { Input, Label, Textarea } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, ApiError } from "@/lib/api";
import type { FutureLetter, MediaItem, MediaListResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

function addYearsIso(years: number): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() + years);
  return d.toISOString().slice(0, 10);
}

function nextBirthdayIso(birthday: string | null | undefined): string | null {
  if (!birthday) return null;
  const [, mm, dd] = birthday.split("-");
  if (!mm || !dd) return null;
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const thisYear = `${now.getFullYear()}-${mm}-${dd}`;
  if (thisYear > todayIso) return thisYear;
  return `${now.getFullYear() + 1}-${mm}-${dd}`;
}

export function LettersPage() {
  const { user } = useAuth();
  const [letters, setLetters] = useState<FutureLetter[]>([]);
  const [loading, setLoading] = useState(true);

  const [composeOpen, setComposeOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [unlockDate, setUnlockDate] = useState(() => addYearsIso(1));
  const [tagsText, setTagsText] = useState("");
  const [attachedIds, setAttachedIds] = useState<Set<string>>(new Set());
  const [mediaChoices, setMediaChoices] = useState<MediaItem[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [readingLetter, setReadingLetter] = useState<FutureLetter | null>(null);

  const loadLetters = useCallback(async () => {
    setLoading(true);
    try {
      const list = await apiRequest<FutureLetter[]>("/letters");
      setLetters(list);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load letters.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLetters();
  }, [loadLetters]);

  const openLetter = async (letter: FutureLetter) => {
    if (letter.is_locked) {
      toast.info(`This letter is sealed until ${letter.unlock_date} (${letter.days_until_unlock} day(s) left).`);
      return;
    }
    try {
      const full = await apiRequest<FutureLetter>(`/letters/${letter.id}`);
      setReadingLetter(full);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not open letter.");
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !unlockDate) return;
    setSaving(true);
    try {
      const htmlBody = body
        .split("\n\n")
        .map((p) => `<p>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>`)
        .join("");
      await apiRequest("/letters", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          body_html: htmlBody,
          unlock_date: unlockDate,
          tags: tagsText.split(",").map((t) => t.trim()).filter(Boolean),
          media_ids: Array.from(attachedIds),
        }),
      });
      toast.success(`Letter sealed until ${unlockDate}.`);
      setComposeOpen(false);
      setTitle("");
      setBody("");
      setTagsText("");
      setAttachedIds(new Set());
      void loadLetters();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not seal letter.");
    } finally {
      setSaving(false);
    }
  };

  const deleteLetter = async (id: string) => {
    try {
      await apiRequest(`/letters/${id}`, { method: "DELETE" });
      toast.success("Letter deleted.");
      if (readingLetter?.id === id) setReadingLetter(null);
      void loadLetters();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete letter.");
    }
  };

  const openMediaPicker = async () => {
    setPickerOpen(true);
    const resp = await apiRequest<MediaListResponse>("/media?limit=100").catch(() => ({ items: [] as MediaItem[] }));
    setMediaChoices(resp.items);
  };

  const locked = letters.filter((l) => l.is_locked);
  const unlocked = letters.filter((l) => !l.is_locked);
  const bdayPreset = nextBirthdayIso(user?.profile.birthday);

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-semibold text-foreground">Letters to Future Me</h2>
          <p className="text-sm text-muted mt-0.5">
            Write a note today, seal it until a chosen date, and open it when the time arrives.
          </p>
        </div>
        <Button size="sm" onClick={() => setComposeOpen(true)}>
          <PenLine className="h-4 w-4" />
          Write a letter
        </Button>
      </div>

      {loading ? (
        <div className="h-44 rounded-xl bg-surface-muted animate-pulse border border-border" />
      ) : letters.length === 0 ? (
        <EmptyState
          icon={<Mail className="h-6 w-6" />}
          title="No letters sealed yet"
          description="Send a message to yourself one year, five years, or a birthday from now. Sealed letters remain locked on the server until their unlock date arrives."
          action={
            <Button onClick={() => setComposeOpen(true)}>
              <PenLine className="h-4 w-4" />
              Write your first letter
            </Button>
          }
          className="py-16"
        />
      ) : (
        <div className="space-y-8">
          {/* Sealed Letters */}
          <section className="space-y-3">
            <h3 className="font-display text-2xl font-semibold text-foreground flex items-center gap-2">
              <Lock className="h-5 w-5 text-accent" />
              Sealed Letters ({locked.length})
            </h3>
            {locked.length === 0 ? (
              <p className="text-sm text-subtle">No sealed letters waiting to unlock.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {locked.map((letter) => (
                  <Card key={letter.id} className="paper-grain border-accent/25 relative overflow-hidden">
                    <CardHeader>
                      <div className="flex items-center justify-between">
                        <Badge variant="default">
                          <Lock className="h-3 w-3" />
                          Sealed
                        </Badge>
                        <button
                          onClick={() => deleteLetter(letter.id)}
                          className="p-1 rounded hover:bg-danger-soft text-muted hover:text-danger cursor-pointer"
                          title="Delete letter"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <CardTitle className="mt-2 line-clamp-2">{letter.title}</CardTitle>
                      <CardDescription>Written {letter.written_date}</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="rounded-lg bg-accent-soft/70 border border-accent/20 p-3 text-center">
                        <p className="font-display text-3xl font-semibold text-accent">
                          {letter.days_until_unlock}
                        </p>
                        <p className="text-[11px] uppercase tracking-wider text-muted">
                          day(s) until {letter.unlock_date}
                        </p>
                      </div>
                      {letter.attachments_count > 0 && (
                        <p className="text-xs text-subtle">
                          {letter.attachments_count} sealed attachment(s)
                        </p>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </section>

          {/* Unlocked Letters */}
          <section className="space-y-3">
            <h3 className="font-display text-2xl font-semibold text-foreground flex items-center gap-2">
              <MailOpen className="h-5 w-5 text-success" />
              Unlocked Letters ({unlocked.length})
            </h3>
            {unlocked.length === 0 ? (
              <p className="text-sm text-subtle">Unlocked letters will appear here automatically on their unlock date.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {unlocked.map((letter) => (
                  <Card key={letter.id} className="hover:border-accent/50 transition-colors">
                    <CardHeader>
                      <div className="flex items-center justify-between">
                        <Badge variant="success">
                          <MailOpen className="h-3 w-3" />
                          Ready to read
                        </Badge>
                        <div className="flex gap-1">
                          <button
                            onClick={async () => {
                              await apiRequest(`/letters/${letter.id}`, {
                                method: "PATCH",
                                body: JSON.stringify({ is_favorite: !letter.is_favorite }),
                              });
                              void loadLetters();
                            }}
                            className="p-1 text-muted hover:text-danger cursor-pointer"
                          >
                            <Heart className={cn("h-3.5 w-3.5", letter.is_favorite && "fill-danger text-danger")} />
                          </button>
                          <button
                            onClick={() => deleteLetter(letter.id)}
                            className="p-1 text-muted hover:text-danger cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <CardTitle className="mt-2">{letter.title}</CardTitle>
                      <CardDescription>
                        Written {letter.written_date} · Unlocked {letter.unlock_date}
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Button className="w-full" size="sm" onClick={() => void openLetter(letter)}>
                        <MailOpen className="h-4 w-4" />
                        Open letter
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Compose Dialog */}
      <Dialog open={composeOpen} onOpenChange={setComposeOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Write to your future self</DialogTitle>
            <DialogDescription>
              Once sealed, this letter’s contents remain hidden by the server until the unlock date arrives.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="let-title">Letter title</Label>
              <Input
                id="let-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Dear Future Me on my 30th"
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="let-date">Unlock date</Label>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={() => setUnlockDate(addYearsIso(1))} className="px-2.5 py-1 rounded-md text-xs border border-border bg-surface-muted hover:bg-accent-soft cursor-pointer">
                  In 1 year
                </button>
                {bdayPreset && (
                  <button type="button" onClick={() => setUnlockDate(bdayPreset)} className="px-2.5 py-1 rounded-md text-xs border border-border bg-surface-muted hover:bg-accent-soft cursor-pointer">
                    Next birthday
                  </button>
                )}
                <button type="button" onClick={() => setUnlockDate(addYearsIso(5))} className="px-2.5 py-1 rounded-md text-xs border border-border bg-surface-muted hover:bg-accent-soft cursor-pointer">
                  In 5 years
                </button>
              </div>
              <Input
                id="let-date"
                type="date"
                value={unlockDate}
                onChange={(e) => setUnlockDate(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="let-body">Your message</Label>
              <Textarea
                id="let-body"
                className="min-h-[180px]"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="What are you feeling right now? What do you hope for the person reading this?"
                required
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="outline" size="sm" onClick={openMediaPicker}>
                <ImagePlus className="h-3.5 w-3.5" />
                Attach photos ({attachedIds.size})
              </Button>
              <Input
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="Tags (optional)"
                className="w-48 h-9 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" onClick={() => setComposeOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving}>
                <Lock className="h-4 w-4" />
                {saving ? "Sealing…" : "Seal letter"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reading Modal */}
      <Dialog open={Boolean(readingLetter)} onOpenChange={(o) => !o && setReadingLetter(null)}>
        <DialogContent className="max-w-2xl paper-grain">
          <DialogHeader>
            <DialogTitle className="text-3xl">{readingLetter?.title}</DialogTitle>
            <DialogDescription className="flex items-center gap-2">
              <Calendar className="h-3.5 w-3.5" />
              Written {readingLetter?.written_date} · Opened on {readingLetter?.unlock_date}
            </DialogDescription>
          </DialogHeader>
          <div
            className="prose prose-sm max-w-none text-foreground leading-relaxed text-[15px] py-3 space-y-3"
            dangerouslySetInnerHTML={{ __html: readingLetter?.body_html || "" }}
          />
          {readingLetter && readingLetter.media.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-4 border-t border-border">
              {readingLetter.media.map((m) => (
                <div key={m.id} className="aspect-square rounded-lg overflow-hidden border border-border bg-surface-muted">
                  {m.thumbnail_url ? (
                    <img src={m.thumbnail_url} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center"><ImageIcon className="h-5 w-5 text-accent" /></div>
                  )}
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Photo Picker */}
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Attach photos to your letter</DialogTitle>
            <DialogDescription>These memories will unlock alongside your message.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-[50vh] overflow-y-auto">
            {mediaChoices.map((m) => {
              const picked = attachedIds.has(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() =>
                    setAttachedIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(m.id)) next.delete(m.id);
                      else next.add(m.id);
                      return next;
                    })
                  }
                  className={cn("aspect-square rounded-lg overflow-hidden border-2 cursor-pointer", picked ? "border-accent" : "border-border")}
                >
                  {m.thumbnail_url ? <img src={m.thumbnail_url} alt="" className="w-full h-full object-cover" /> : <div className="w-full h-full bg-surface-muted flex items-center justify-center"><ImageIcon className="h-5 w-5 text-accent" /></div>}
                </button>
              );
            })}
          </div>
          <div className="mt-4 flex justify-end">
            <Button onClick={() => setPickerOpen(false)}>Done ({attachedIds.size})</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

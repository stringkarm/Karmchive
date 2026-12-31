import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertTriangle, Archive, Camera, Download, LogOut, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { UserAvatar } from "@/components/ui/empty-and-avatar";
import { Input, Label, Textarea } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { apiRequest, ApiError } from "@/lib/api";
import type { AccentColor, LayoutDensity, ThemeMode, User } from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";
import { SecurityTab } from "@/pages/settings/SecurityTab";

const ACCENTS: { id: AccentColor; label: string; swatch: string }[] = [
  { id: "walnut", label: "Obsidian (B&W)", swatch: "#111111" },
  { id: "slate", label: "Graphite", swatch: "#3F3F46" },
  { id: "sage", label: "Pine", swatch: "#33443A" },
  { id: "terracotta", label: "Stone", swatch: "#52525B" },
];

const TIMEZONES = [
  "Asia/Manila",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Asia/Seoul",
  "UTC",
  "Europe/London",
  "Europe/Paris",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Australia/Sydney",
];

export function SettingsPage() {
  const { user, avatarBlobUrl, updateUserState, refreshAvatar, logout } = useAuth();
  const { applyPreferences } = useTheme();
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);

  // Profile form
  const [displayName, setDisplayName] = useState(user?.profile.display_name || "");
  const [bio, setBio] = useState(user?.profile.bio || "");
  const [birthday, setBirthday] = useState(user?.profile.birthday || "");
  const [locationLabel, setLocationLabel] = useState(user?.profile.location_label || "");
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  // Delete account modal
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);

  // Optional PWA install prompt
  const [installEvent, setInstallEvent] = useState<(Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }) | null>(null);
  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> });
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  if (!user) return null;

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const updated = await apiRequest<User>("/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          display_name: displayName.trim(),
          bio: bio.trim() || null,
          birthday: birthday || null,
          location_label: locationLabel.trim() || null,
        }),
      });
      updateUserState(updated);
      toast.success("Profile updated.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not update profile.");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAvatarChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const updated = await apiRequest<User>("/users/me/avatar", {
        method: "POST",
        body: formData,
      });
      updateUserState(updated);
      await refreshAvatar(true);
      toast.success("Profile picture updated.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not upload image.");
    } finally {
      setUploadingAvatar(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const handleRemoveAvatar = async () => {
    try {
      const updated = await apiRequest<User>("/users/me/avatar", { method: "DELETE" });
      updateUserState(updated);
      await refreshAvatar(false);
      toast.success("Profile picture removed.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not remove image.");
    }
  };

  const patchPreferences = async (patch: Record<string, unknown>) => {
    if (patch.theme || patch.accent_color || patch.layout_density) {
      applyPreferences({
        theme: patch.theme as ThemeMode | undefined,
        accent_color: patch.accent_color as AccentColor | undefined,
        layout_density: patch.layout_density as LayoutDensity | undefined,
      });
    }
    try {
      const updated = await apiRequest<User>("/users/me/preferences", {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      updateUserState(updated);
      toast.success("Preferences saved.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save preferences.");
    }
  };

  const handleDeleteAccount = async (e: FormEvent) => {
    e.preventDefault();
    if (deleteConfirm !== "DELETE") {
      toast.error("Please type DELETE to confirm.");
      return;
    }
    setDeleting(true);
    try {
      await apiRequest("/users/me", {
        method: "DELETE",
        body: JSON.stringify({ password: deletePassword, confirmation: "DELETE" }),
      });
      toast.success("Your account has been permanently deleted.");
      await logout();
      navigate("/");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete account.");
    } finally {
      setDeleting(false);
    }
  };

  const notifLabels: { key: string; label: string; desc: string }[] = [
    { key: "birthdays", label: "Upcoming birthdays", desc: "Gentle reminders for saved people." },
    { key: "anniversaries", label: "Anniversaries", desc: "Special dates and milestones." },
    { key: "reminders", label: "Personal reminders", desc: "Calendar events and deadlines." },
    { key: "letter_unlocks", label: "Letter unlocks", desc: "When a Letter to Future Me opens." },
    { key: "backups", label: "Backup status", desc: "Export completion alerts." },
    { key: "storage_warnings", label: "Storage warnings", desc: "Alerts when nearing your quota." },
    { key: "shared_invites", label: "Shared album invitations", desc: "Invites from trusted people." },
  ];

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h2 className="font-display text-3xl font-semibold text-foreground">Settings & Personalization</h2>
        <p className="text-sm text-muted mt-1">
          Manage your profile, appearance, timezone, privacy, security, and active devices.
        </p>
      </div>

      <Tabs defaultValue="profile">
        <TabsList>
          <TabsTrigger value="profile">Profile</TabsTrigger>
          <TabsTrigger value="appearance">Appearance</TabsTrigger>
          <TabsTrigger value="preferences">Preferences</TabsTrigger>
          <TabsTrigger value="privacy">Privacy</TabsTrigger>
          <TabsTrigger value="security">Security</TabsTrigger>
          <TabsTrigger value="account">Account</TabsTrigger>
        </TabsList>

        {/* Profile */}
        <TabsContent value="profile">
          <Card>
            <CardHeader>
              <CardTitle>Profile Information</CardTitle>
              <CardDescription>How your personal archive greets and identifies you.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-5 border-b border-border">
                <UserAvatar src={avatarBlobUrl} name={user.profile.display_name} size="lg" />
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleAvatarChange}
                      className="hidden"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => fileRef.current?.click()}
                      disabled={uploadingAvatar}
                    >
                      {uploadingAvatar ? <Upload className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
                      {uploadingAvatar ? "Uploading…" : "Change photo"}
                    </Button>
                    {user.profile.has_avatar && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-danger hover:bg-danger-soft"
                        onClick={handleRemoveAvatar}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-subtle">JPG, PNG, or WEBP up to 5 MB. EXIF metadata is stripped automatically.</p>
                </div>
              </div>

              <form onSubmit={saveProfile} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="prof-name">Display name</Label>
                    <Input
                      id="prof-name"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="prof-email">Email address</Label>
                    <div className="flex items-center gap-2">
                      <Input id="prof-email" value={user.email} disabled />
                      <Badge variant={user.email_verified ? "success" : "warning"} className="shrink-0">
                        {user.email_verified ? "Verified" : "Unverified"}
                      </Badge>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="prof-bday">Birthday</Label>
                    <Input
                      id="prof-bday"
                      type="date"
                      value={birthday}
                      onChange={(e) => setBirthday(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="prof-loc">Location</Label>
                    <Input
                      id="prof-loc"
                      placeholder="City, Country"
                      value={locationLabel}
                      onChange={(e) => setLocationLabel(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="prof-bio">Bio</Label>
                  <Textarea
                    id="prof-bio"
                    placeholder="A short note about your life archive…"
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                  />
                </div>
                <Button type="submit" disabled={savingProfile}>
                  {savingProfile ? "Saving…" : "Save profile"}
                </Button>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Appearance */}
        <TabsContent value="appearance">
          <Card>
            <CardHeader>
              <CardTitle>Appearance</CardTitle>
              <CardDescription>Tune KARMCHIVE to feel like your calmest digital space.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2.5">
                <Label>Theme mode</Label>
                <div className="grid grid-cols-3 gap-3 max-w-md">
                  {(["light", "dark", "system"] as ThemeMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => patchPreferences({ theme: mode })}
                      className={cn(
                        "rounded-lg border px-4 py-2.5 text-sm font-medium capitalize transition-all cursor-pointer",
                        user.preferences.theme === mode
                          ? "border-accent bg-accent-soft text-accent"
                          : "border-border bg-surface hover:bg-surface-muted text-foreground"
                      )}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5">
                <Label>Accent palette</Label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {ACCENTS.map((accent) => (
                    <button
                      key={accent.id}
                      type="button"
                      onClick={() => patchPreferences({ accent_color: accent.id })}
                      className={cn(
                        "flex items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm font-medium transition-all cursor-pointer",
                        user.preferences.accent_color === accent.id
                          ? "border-accent bg-accent-soft text-foreground"
                          : "border-border bg-surface hover:bg-surface-muted text-muted"
                      )}
                    >
                      <span
                        className="h-4.5 w-4.5 rounded-full shrink-0 border border-black/10"
                        style={{ backgroundColor: accent.swatch }}
                      />
                      {accent.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5">
                <Label>Layout density</Label>
                <div className="grid grid-cols-2 gap-3 max-w-xs">
                  {(["comfortable", "compact"] as LayoutDensity[]).map((density) => (
                    <button
                      key={density}
                      type="button"
                      onClick={() => patchPreferences({ layout_density: density })}
                      className={cn(
                        "rounded-lg border px-4 py-2.5 text-sm font-medium capitalize transition-all cursor-pointer",
                        user.preferences.layout_density === density
                          ? "border-accent bg-accent-soft text-accent"
                          : "border-border bg-surface hover:bg-surface-muted text-foreground"
                      )}
                    >
                      {density}
                    </button>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Preferences */}
        <TabsContent value="preferences">
          <Card>
            <CardHeader>
              <CardTitle>Regional & Display Preferences</CardTitle>
              <CardDescription>Default timezone is Asia/Manila; customize as you travel.</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div className="space-y-2">
                <Label htmlFor="pref-tz">Timezone</Label>
                <select
                  id="pref-tz"
                  value={user.preferences.timezone}
                  onChange={(e) => patchPreferences({ timezone: e.target.value })}
                  className="flex h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                >
                  {TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="pref-time">Time format</Label>
                <select
                  id="pref-time"
                  value={user.preferences.time_format}
                  onChange={(e) => patchPreferences({ time_format: e.target.value })}
                  className="flex h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                >
                  <option value="12h">12-hour (e.g., 2:30 PM)</option>
                  <option value="24h">24-hour (e.g., 14:30)</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="pref-date">Date format</Label>
                <select
                  id="pref-date"
                  value={user.preferences.date_format}
                  onChange={(e) => patchPreferences({ date_format: e.target.value })}
                  className="flex h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                >
                  <option value="MMMM d, yyyy">December 30, 2026</option>
                  <option value="yyyy-MM-dd">2026-12-30</option>
                  <option value="dd/MM/yyyy">30/12/2026</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="pref-lang">Language</Label>
                <select
                  id="pref-lang"
                  value={user.preferences.language}
                  onChange={(e) => patchPreferences({ language: e.target.value })}
                  className="flex h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                >
                  <option value="en">English</option>
                </select>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Privacy */}
        <TabsContent value="privacy" className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>Archive Privacy</CardTitle>
              <CardDescription>Everything in KARMCHIVE is private by default.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium">Keep new memories private by default</p>
                  <p className="text-xs text-muted">Nothing is shared unless you explicitly invite someone.</p>
                </div>
                <Switch
                  checked={user.preferences.archive_default_private}
                  onCheckedChange={(v) => patchPreferences({ archive_default_private: v })}
                />
              </div>
              <div className="flex items-center justify-between gap-4 pt-3 border-t border-border/70">
                <div>
                  <p className="text-sm font-medium">Allow optional location tagging</p>
                  <p className="text-xs text-muted">KARMCHIVE never tracks your location in the background.</p>
                </div>
                <Switch
                  checked={user.preferences.location_tracking_enabled}
                  onCheckedChange={(v) => patchPreferences({ location_tracking_enabled: v })}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Notification Preferences</CardTitle>
              <CardDescription>Control which gentle reminders KARMCHIVE may send you.</CardDescription>
            </CardHeader>
            <CardContent className="divide-y divide-border/70">
              {notifLabels.map((item) => (
                <div key={item.key} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium">{item.label}</p>
                    <p className="text-xs text-muted">{item.desc}</p>
                  </div>
                  <Switch
                    checked={Boolean(user.preferences.notification_preferences[item.key])}
                    onCheckedChange={(checked) =>
                      patchPreferences({
                        notification_preferences: {
                          ...user.preferences.notification_preferences,
                          [item.key]: checked,
                        },
                      })
                    }
                  />
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Security */}
        <TabsContent value="security">
          <SecurityTab />
        </TabsContent>

        {/* Account */}
        <TabsContent value="account" className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>Storage Summary</CardTitle>
              <CardDescription>
                {formatBytes(user.storage.used_bytes)} of {formatBytes(user.storage.quota_bytes)} used (
                {user.storage.used_percentage.toFixed(1)}%).
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Link to="/backup">
                <Button variant="outline">
                  <Archive className="h-4 w-4" />
                  Open Backup &amp; Export Center
                </Button>
              </Link>
              {installEvent && (
                <Button
                  variant="outline"
                  onClick={async () => {
                    await installEvent.prompt();
                    await installEvent.userChoice;
                    setInstallEvent(null);
                  }}
                >
                  <Download className="h-4 w-4" />
                  Install KARMCHIVE App
                </Button>
              )}
              <Button variant="outline" onClick={async () => { await logout(); navigate("/login"); }}>
                <LogOut className="h-4 w-4" />
                Sign out of this device
              </Button>
            </CardContent>
          </Card>

          <Card className="border-danger/35">
            <CardHeader>
              <CardTitle className="text-danger flex items-center gap-2">
                <AlertTriangle className="h-5 w-5" />
                Delete Account
              </CardTitle>
              <CardDescription>
                Permanently deletes your KARMCHIVE account, sessions, preferences, profile photo, and
                associated data. This action cannot be undone.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="danger-outline" onClick={() => setDeleteOpen(true)}>
                <Trash2 className="h-4 w-4" />
                Delete my account
              </Button>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-danger">Confirm permanent deletion</DialogTitle>
            <DialogDescription>
              Enter your current password and type <strong>DELETE</strong> to permanently erase your
              KARMCHIVE account.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleDeleteAccount} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="del-pw">Password</Label>
              <Input
                id="del-pw"
                type="password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="del-confirm">Type DELETE to confirm</Label>
              <Input
                id="del-confirm"
                placeholder="DELETE"
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDeleteOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" disabled={deleting || deleteConfirm !== "DELETE"}>
                {deleting ? "Deleting…" : "Permanently delete"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

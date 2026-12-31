import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import {
  Archive,
  BookOpen,
  CalendarHeart,
  Image,
  Lock,
  MailOpen,
  MapPin,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
} from "lucide-react";
import { KarmchiveLogo } from "@/components/brand/KarmchiveLogo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { usePwaInstall } from "@/contexts/PwaInstallContext";

const PILLARS = [
  { icon: Image, title: "Photos & Videos", text: "Original-quality media preserved alongside fast thumbnails." },
  { icon: BookOpen, title: "Personal Journal", text: "Quiet, distraction-free writing with prompts and mood tags." },
  { icon: CalendarHeart, title: "Memory Calendar", text: "Revisit birthdays, milestones, and On This Day moments." },
  { icon: Lock, title: "Private Vault", text: "A protected space for credentials and confidential notes." },
  { icon: MapPin, title: "Places & People", text: "Keep every meaningful destination and relationship close." },
  { icon: MailOpen, title: "Letters to Future Me", text: "Seal thoughts today and unlock them years from now." },
  { icon: Sparkles, title: "KARMCHIVE Recap", text: "Honest monthly and yearly reflections from real memories." },
  { icon: Archive, title: "Backup & Export", text: "Never lose your life stories if a phone is lost or broken." },
];

export function LandingPage() {
  const { isStandalone, triggerInstall } = usePwaInstall();

  return (
    <div className="min-h-screen bg-background paper-grain text-foreground flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-6 pt-[env(safe-area-inset-top)] min-h-20 flex items-center justify-between">
        <KarmchiveLogo size="md" />
        <div className="flex items-center gap-3">
          <Button variant="ghost" asChild>
            <Link to="/login">Sign in</Link>
          </Button>
          <Button asChild>
            <Link to="/register">Create archive</Link>
          </Button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 pt-12 pb-20">
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: "easeOut" }}
          className="max-w-3xl mx-auto text-center"
        >
          <Badge className="mb-6">Personal Digital Memory Archive</Badge>
          <h1 className="font-display text-5xl sm:text-6xl lg:text-[68px] font-semibold leading-[1.06] tracking-tight text-foreground">
            Your life, your stories, your memories —{" "}
            <span className="italic text-accent">kept forever.</span>
          </h1>
          <p className="mt-6 text-base sm:text-lg text-muted leading-relaxed max-w-2xl mx-auto">
            Phones break, get lost, or fade out of reach. KARMCHIVE is a calm, private digital home
            where your photos, videos, journal entries, important dates, documents, and stories
            stay organized and accessible from any device.
          </p>
          <div className="mt-9 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Button size="lg" asChild className="w-full sm:w-auto px-8">
              <Link to="/register">Start your private archive</Link>
            </Button>
            <Button size="lg" variant="outline" asChild className="w-full sm:w-auto px-8">
              <Link to="/login">Sign in to KARMCHIVE</Link>
            </Button>
          </div>
          {!isStandalone && (
            <div className="mt-4">
              <button
                type="button"
                onClick={() => void triggerInstall()}
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-4 py-1.5 text-xs font-medium text-foreground hover:bg-surface-muted transition-colors cursor-pointer"
              >
                <Smartphone className="h-3.5 w-3.5 text-accent" />
                Install on Android &amp; iOS (Free Web App)
              </button>
            </div>
          )}
          <div className="mt-7 flex flex-wrap items-center justify-center gap-5 text-xs text-subtle">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-accent" />
              Private by default
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Users className="h-4 w-4 text-accent" />
              Isolated user accounts
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Archive className="h-4 w-4 text-accent" />
              Built for lifelong portability
            </span>
          </div>
        </motion.section>

        <motion.section
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.15, ease: "easeOut" }}
          className="mt-20 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          {PILLARS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-xl card-surface p-5 flex flex-col gap-2.5"
              >
                <div className="h-9 w-9 rounded-lg bg-accent-soft text-accent flex items-center justify-center">
                  <Icon className="h-4.5 w-4.5" />
                </div>
                <h2 className="font-display text-xl font-semibold text-foreground">{item.title}</h2>
                <p className="text-sm text-muted leading-relaxed">{item.text}</p>
              </div>
            );
          })}
        </motion.section>
      </main>

      <footer className="border-t border-border py-8 px-6 text-center text-xs text-subtle">
        <p>© {new Date().getFullYear()} KARMCHIVE — Your life, your stories, your memories — kept forever.</p>
      </footer>
    </div>
  );
}

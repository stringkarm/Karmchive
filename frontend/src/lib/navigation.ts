import {
  Archive,
  Bell,
  BookOpen,
  CalendarDays,
  Clock,
  FileText,
  FolderHeart,
  History,
  Home,
  Image,
  Lock,
  MailOpen,
  MapPin,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  phase?: string;
  description?: string;
  adminOnly?: boolean;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
  adminOnly?: boolean;
}

export const NAV_GROUPS: NavGroup[] = [
  {
    title: "Home",
    items: [
      { path: "/dashboard", label: "Dashboard", icon: Home },
      { path: "/on-this-day", label: "On This Day", icon: History },
      { path: "/timeline", label: "Life Timeline", icon: Clock },
    ],
  },
  {
    title: "Archive",
    items: [
      { path: "/media", label: "Photos & Videos", icon: Image },
      { path: "/albums", label: "Albums", icon: FolderHeart },
      { path: "/calendar", label: "Calendar", icon: CalendarDays },
      { path: "/journal", label: "Journal", icon: BookOpen },
      { path: "/places", label: "Places", icon: MapPin },
      { path: "/people", label: "People", icon: Users },
      { path: "/documents", label: "Documents", icon: FileText },
    ],
  },
  {
    title: "Special",
    items: [
      { path: "/letters", label: "Letters to Future Me", icon: MailOpen },
      { path: "/recap", label: "KARMCHIVE Recap", icon: Sparkles },
      { path: "/vault", label: "Private Notes", icon: Lock },
    ],
  },
  {
    title: "System",
    items: [
      { path: "/backup", label: "Backup & Export", icon: Archive },
      { path: "/notifications", label: "Notifications", icon: Bell },
      { path: "/trash", label: "Trash", icon: Trash2 },
      { path: "/settings", label: "Settings", icon: Settings },
    ],
  },
  {
    title: "Administration",
    adminOnly: true,
    items: [{ path: "/admin", label: "Admin Console", icon: ShieldCheck, adminOnly: true }],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

import { cn } from "@/lib/utils";

interface KarmchiveLogoProps {
  className?: string;
  showWordmark?: boolean;
  size?: "sm" | "md" | "lg";
}

export function KarmchiveLogo({ className, showWordmark = true, size = "md" }: KarmchiveLogoProps) {
  const iconDims = size === "sm" ? "h-8 w-8" : size === "lg" ? "h-12 w-12" : "h-9 w-9";
  const textSize = size === "sm" ? "text-base" : size === "lg" ? "text-2xl" : "text-lg";

  return (
    <div className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <svg
        viewBox="0 0 64 64"
        fill="none"
        className={cn(iconDims, "shrink-0")}
        aria-hidden="true"
      >
        <rect width="64" height="64" rx="16" className="fill-foreground" />
        <rect
          x="14"
          y="13"
          width="36"
          height="38"
          rx="6"
          className="stroke-surface/85 fill-surface/10"
          strokeWidth="2.2"
        />
        <path
          d="M24 21v22M24 32l14-11M24 32l14 11"
          className="stroke-surface"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="42" cy="19" r="3.2" className="fill-accent" />
      </svg>
      {showWordmark && (
        <span className={cn("font-display font-semibold tracking-[0.14em] text-foreground", textSize)}>
          KARMCHIVE
        </span>
      )}
    </div>
  );
}

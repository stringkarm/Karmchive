import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { KarmchiveLogo } from "@/components/brand/KarmchiveLogo";

export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background paper-grain flex flex-col justify-center items-center px-4 py-10">
      <Link to="/" className="mb-7">
        <KarmchiveLogo size="md" />
      </Link>
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: "easeOut" }}
        className="w-full max-w-md rounded-2xl card-surface p-7 sm:p-8"
      >
        <div className="mb-6">
          <h1 className="font-display text-3xl font-semibold text-foreground leading-tight">{title}</h1>
          <p className="mt-1.5 text-sm text-muted leading-relaxed">{subtitle}</p>
        </div>
        {children}
      </motion.div>
      {footer && <div className="mt-5 text-sm text-muted text-center">{footer}</div>}
      <p className="mt-8 text-xs text-subtle text-center">
        Your life, your stories, your memories — kept forever.
      </p>
    </div>
  );
}

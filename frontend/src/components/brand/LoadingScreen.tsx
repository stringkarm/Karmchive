import { motion } from "framer-motion";
import { KarmchiveLogo } from "@/components/brand/KarmchiveLogo";

export function LoadingScreen({ message = "Opening your archive…" }: { message?: string }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background paper-grain px-6">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.45, ease: "easeOut" }}
        className="flex flex-col items-center gap-5 text-center"
      >
        <KarmchiveLogo size="lg" />
        <div className="w-40 h-0.5 rounded-full bg-surface-muted overflow-hidden">
          <motion.div
            className="h-full w-1/2 rounded-full bg-accent"
            initial={{ x: "-100%" }}
            animate={{ x: "200%" }}
            transition={{ repeat: Infinity, duration: 1.4, ease: "easeInOut" }}
          />
        </div>
        <p className="text-sm text-muted tracking-wide">{message}</p>
      </motion.div>
    </div>
  );
}

import { Link } from "react-router-dom";
import { ArrowLeft, Layers } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { NavItem } from "@/lib/navigation";

export function ModuleRoadmapPage({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <div className="max-w-2xl mx-auto py-8">
      <Card className="p-2">
        <CardContent className="flex flex-col items-center text-center py-10 px-6 gap-4">
          <div className="h-14 w-14 rounded-2xl bg-accent-soft text-accent flex items-center justify-center">
            <Icon className="h-7 w-7" />
          </div>
          <Badge>{item.phase || "Upcoming Phase"}</Badge>
          <h2 className="font-display text-3xl font-semibold text-foreground">{item.label}</h2>
          <p className="text-sm text-muted max-w-md leading-relaxed">
            {item.description ||
              "This module is part of the KARMCHIVE roadmap and will connect directly to your private database and object storage."}
          </p>
          <div className="mt-2 rounded-lg bg-surface-muted border border-border px-4 py-3 text-xs text-muted flex items-center gap-2">
            <Layers className="h-4 w-4 text-accent shrink-0" />
            <span>
              Phase A (Foundation) is active. This module is scheduled for {item.phase || "a future phase"} with full backend persistence.
            </span>
          </div>
          <div className="flex flex-wrap gap-3 mt-3 justify-center">
            <Button asChild>
              <Link to="/dashboard">
                <ArrowLeft className="h-4 w-4" />
                Back to Dashboard
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to="/settings">Manage Account Settings</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { apiRequest, ApiError } from "@/lib/api";
import { AuthLayout } from "@/pages/auth/AuthLayout";

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const { isAuthenticated, refreshUser } = useAuth();
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Verifying your email address…");

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setMessage("Verification token is missing from this link.");
      return;
    }
    let active = true;
    const verify = async () => {
      try {
        const resp = await apiRequest<{ message: string }>("/auth/verify-email", {
          method: "POST",
          auth: false,
          body: JSON.stringify({ token }),
        });
        if (!active) return;
        setStatus("success");
        setMessage(resp.message);
        if (isAuthenticated) {
          await refreshUser().catch(() => {});
        }
      } catch (err) {
        if (!active) return;
        setStatus("error");
        setMessage(err instanceof ApiError ? err.message : "Verification link is invalid or expired.");
      }
    };
    void verify();
    return () => {
      active = false;
    };
  }, [token, isAuthenticated, refreshUser]);

  return (
    <AuthLayout
      title="Email verification"
      subtitle="Confirming your email helps keep your archive recoverable across devices."
    >
      <div className="flex flex-col items-center text-center gap-4 py-3">
        {status === "loading" && (
          <Loader2 className="h-9 w-9 text-accent animate-spin" />
        )}
        {status === "success" && (
          <div className="h-12 w-12 rounded-full bg-success-soft text-success flex items-center justify-center">
            <CheckCircle2 className="h-6 w-6" />
          </div>
        )}
        {status === "error" && (
          <div className="h-12 w-12 rounded-full bg-danger-soft text-danger flex items-center justify-center">
            <AlertCircle className="h-6 w-6" />
          </div>
        )}
        <p className="text-sm text-foreground leading-relaxed">{message}</p>
        <Button asChild className="w-full mt-2">
          <Link to={isAuthenticated ? "/dashboard" : "/login"}>
            {isAuthenticated ? "Open Dashboard" : "Continue to sign in"}
          </Link>
        </Button>
      </div>
    </AuthLayout>
  );
}

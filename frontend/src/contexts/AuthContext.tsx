import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { apiRequest, fetchAuthenticatedBlobUrl, setUnauthorizedHandler, tokenStorage } from "@/lib/api";
import type { AuthTokenResponse, User } from "@/lib/types";
import { useTheme } from "@/contexts/ThemeContext";

interface AuthContextValue {
  user: User | null;
  avatarBlobUrl: string | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  refreshUser: () => Promise<void>;
  updateUserState: (user: User) => void;
  login: (email: string, password: string) => Promise<AuthTokenResponse>;
  complete2FALogin: (challengeToken: string, code: string) => Promise<User>;
  register: (displayName: string, email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  refreshAvatar: (hasAvatar?: boolean) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [avatarBlobUrl, setAvatarBlobUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const { applyPreferences } = useTheme();

  const clearSessionState = useCallback(() => {
    tokenStorage.clear();
    setUser(null);
    setAvatarBlobUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, []);

  const refreshAvatar = useCallback(async (hasAvatar = true) => {
    if (!hasAvatar) {
      setAvatarBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }
    const url = await fetchAuthenticatedBlobUrl(`/users/me/avatar?variant=thumb&t=${Date.now()}`);
    setAvatarBlobUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return url;
    });
  }, []);

  const updateUserState = useCallback(
    (nextUser: User) => {
      setUser(nextUser);
      applyPreferences({
        theme: nextUser.preferences.theme,
        accent_color: nextUser.preferences.accent_color,
        layout_density: nextUser.preferences.layout_density,
      });
    },
    [applyPreferences]
  );

  const refreshUser = useCallback(async () => {
    const me = await apiRequest<User>("/users/me");
    updateUserState(me);
    await refreshAvatar(me.profile.has_avatar);
  }, [refreshAvatar, updateUserState]);

  useEffect(() => {
    setUnauthorizedHandler(clearSessionState);
    return () => setUnauthorizedHandler(null);
  }, [clearSessionState]);

  useEffect(() => {
    const boot = async () => {
      if (!tokenStorage.getAccess() && !tokenStorage.getRefresh()) {
        setIsLoading(false);
        return;
      }
      try {
        await refreshUser();
      } catch {
        clearSessionState();
      } finally {
        setIsLoading(false);
      }
    };
    void boot();
  }, [clearSessionState, refreshUser]);

  const login = async (email: string, password: string): Promise<AuthTokenResponse> => {
    const resp = await apiRequest<AuthTokenResponse>("/auth/login", {
      method: "POST",
      auth: false,
      body: JSON.stringify({ email, password }),
    });
    if (!resp.requires_2fa && resp.access_token && resp.refresh_token && resp.user) {
      tokenStorage.setTokens(resp.access_token, resp.refresh_token);
      updateUserState(resp.user);
      await refreshAvatar(resp.user.profile.has_avatar);
    }
    return resp;
  };

  const complete2FALogin = async (challengeToken: string, code: string): Promise<User> => {
    const resp = await apiRequest<AuthTokenResponse>("/auth/login/2fa", {
      method: "POST",
      auth: false,
      body: JSON.stringify({ challenge_token: challengeToken, code }),
    });
    if (!resp.access_token || !resp.refresh_token || !resp.user) {
      throw new Error("Unexpected authentication response.");
    }
    tokenStorage.setTokens(resp.access_token, resp.refresh_token);
    updateUserState(resp.user);
    await refreshAvatar(resp.user.profile.has_avatar);
    return resp.user;
  };

  const register = async (displayName: string, email: string, password: string): Promise<User> => {
    const resp = await apiRequest<AuthTokenResponse>("/auth/register", {
      method: "POST",
      auth: false,
      body: JSON.stringify({
        display_name: displayName,
        email,
        password,
        timezone: "Asia/Manila",
      }),
    });
    if (!resp.access_token || !resp.refresh_token || !resp.user) {
      throw new Error("Unexpected registration response.");
    }
    tokenStorage.setTokens(resp.access_token, resp.refresh_token);
    updateUserState(resp.user);
    return resp.user;
  };

  const logout = async () => {
    try {
      await apiRequest("/auth/logout", { method: "POST" });
    } catch {
      // always clear local session even if token expired
    } finally {
      clearSessionState();
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        avatarBlobUrl,
        isLoading,
        isAuthenticated: Boolean(user),
        refreshUser,
        updateUserState,
        login,
        complete2FALogin,
        register,
        logout,
        refreshAvatar,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

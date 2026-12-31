import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { DuplicateResolveModal } from "@/components/archive/DuplicateResolveModal";
import { LoadingScreen } from "@/components/brand/LoadingScreen";
import { AppShell } from "@/components/layout/AppShell";
import { InstallAppModal } from "@/components/pwa/InstallAppModal";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { PwaInstallProvider } from "@/contexts/PwaInstallContext";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { UploadQueueProvider } from "@/contexts/UploadQueueContext";
import { ALL_NAV_ITEMS } from "@/lib/navigation";
import { AlbumDetailPage } from "@/pages/AlbumDetailPage";
import { AlbumsPage } from "@/pages/AlbumsPage";
import { AdminPage } from "@/pages/AdminPage";
import { MediaUploadReviewPage } from "@/pages/MediaUploadReviewPage";
import { BackupPage } from "@/pages/BackupPage";
import { CalendarPage } from "@/pages/CalendarPage";
import { DashboardPage } from "@/pages/DashboardPage";
import { DocumentsPage } from "@/pages/DocumentsPage";
import { JournalPage } from "@/pages/JournalPage";
import { LandingPage } from "@/pages/LandingPage";
import { LettersPage } from "@/pages/LettersPage";
import { MediaArchivePage } from "@/pages/MediaArchivePage";
import { ModuleRoadmapPage } from "@/pages/ModuleRoadmapPage";
import { NotificationsPage } from "@/pages/NotificationsPage";
import { OnThisDayPage } from "@/pages/OnThisDayPage";
import { PeoplePage } from "@/pages/PeoplePage";
import { PlacesPage } from "@/pages/PlacesPage";
import { PublicSharedAlbumPage } from "@/pages/PublicSharedAlbumPage";
import { RecapPage } from "@/pages/RecapPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { SharedAlbumDetailPage } from "@/pages/SharedAlbumDetailPage";
import { SharedRecapPage } from "@/pages/SharedRecapPage";
import { TimelinePage } from "@/pages/TimelinePage";
import { TrashPage } from "@/pages/TrashPage";
import { VaultPage } from "@/pages/VaultPage";
import { ForgotPasswordPage } from "@/pages/auth/ForgotPasswordPage";
import { LoginPage } from "@/pages/auth/LoginPage";
import { RegisterPage } from "@/pages/auth/RegisterPage";
import { ResetPasswordPage } from "@/pages/auth/ResetPasswordPage";
import { VerifyEmailPage } from "@/pages/auth/VerifyEmailPage";

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  if (isLoading) return <LoadingScreen />;
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return <AppShell>{children}</AppShell>;
}

function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  if (isLoading) return <LoadingScreen />;
  if (isAuthenticated) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

function AppRoutes() {
  const livePaths = new Set([
    "/dashboard",
    "/settings",
    "/media",
    "/albums",
    "/trash",
    "/journal",
    "/calendar",
    "/on-this-day",
    "/timeline",
    "/people",
    "/places",
    "/letters",
    "/documents",
    "/recap",
    "/backup",
    "/notifications",
    "/vault",
    "/admin",
  ]);
  const roadmapItems = ALL_NAV_ITEMS.filter((item) => !livePaths.has(item.path));

  return (
    <Routes>
      <Route
        path="/"
        element={
          <PublicOnlyRoute>
            <LandingPage />
          </PublicOnlyRoute>
        }
      />
      <Route
        path="/login"
        element={
          <PublicOnlyRoute>
            <LoginPage />
          </PublicOnlyRoute>
        }
      />
      <Route
        path="/register"
        element={
          <PublicOnlyRoute>
            <RegisterPage />
          </PublicOnlyRoute>
        }
      />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/recap/shared/:token" element={<SharedRecapPage />} />
      <Route path="/shared/album/:token" element={<PublicSharedAlbumPage />} />

      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            <DashboardPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/media"
        element={
          <ProtectedRoute>
            <MediaArchivePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/media/upload"
        element={
          <ProtectedRoute>
            <MediaUploadReviewPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin"
        element={
          <ProtectedRoute>
            <AdminPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/albums"
        element={
          <ProtectedRoute>
            <AlbumsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/albums/shared/:albumId"
        element={
          <ProtectedRoute>
            <SharedAlbumDetailPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/albums/:albumId"
        element={
          <ProtectedRoute>
            <AlbumDetailPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/trash"
        element={
          <ProtectedRoute>
            <TrashPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/journal"
        element={
          <ProtectedRoute>
            <JournalPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/calendar"
        element={
          <ProtectedRoute>
            <CalendarPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/on-this-day"
        element={
          <ProtectedRoute>
            <OnThisDayPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/timeline"
        element={
          <ProtectedRoute>
            <TimelinePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/people"
        element={
          <ProtectedRoute>
            <PeoplePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/places"
        element={
          <ProtectedRoute>
            <PlacesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/letters"
        element={
          <ProtectedRoute>
            <LettersPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/documents"
        element={
          <ProtectedRoute>
            <DocumentsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/recap"
        element={
          <ProtectedRoute>
            <RecapPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/backup"
        element={
          <ProtectedRoute>
            <BackupPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/notifications"
        element={
          <ProtectedRoute>
            <NotificationsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/vault"
        element={
          <ProtectedRoute>
            <VaultPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings"
        element={
          <ProtectedRoute>
            <SettingsPage />
          </ProtectedRoute>
        }
      />
      {roadmapItems.map((item) => (
        <Route
          key={item.path}
          path={item.path}
          element={
            <ProtectedRoute>
              <ModuleRoadmapPage item={item} />
            </ProtectedRoute>
          }
        />
      ))}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <UploadQueueProvider>
          <PwaInstallProvider>
            <BrowserRouter>
              <AppRoutes />
              <DuplicateResolveModal />
              <InstallAppModal />
              <Toaster
                richColors
                position="bottom-right"
                toastOptions={{ className: "mb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:mb-0" }}
              />
            </BrowserRouter>
          </PwaInstallProvider>
        </UploadQueueProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

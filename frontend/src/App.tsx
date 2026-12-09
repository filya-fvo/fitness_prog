import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { Shell } from "@/components/layout/Shell";
import { PageSkeleton } from "@/components/ui/PageSkeleton";

const GuideReaderPage = lazy(() => import("@/features/help/GuideReaderPage").then(module => ({ default: module.GuideReaderPage })));
const DownloadPage = lazy(() => import("@/features/help/DownloadPage").then(module => ({ default: module.DownloadPage })));

const DailyLog = lazy(() =>
  import("@/features/nutrition/pages/DailyLog").then((module) => ({ default: module.DailyLog })),
);
const DailyActivityPage = lazy(() =>
  import("@/features/home/pages/DailyActivityPage").then((module) => ({ default: module.DailyActivityPage })),
);
const MeasurementsPage = lazy(() =>
  import("@/features/measurements/pages/MeasurementsPage").then((module) => ({
    default: module.MeasurementsPage,
  })),
);
const OnboardingPage = lazy(() =>
  import("@/features/onboarding/pages/OnboardingPage").then((module) => ({
    default: module.OnboardingPage,
  })),
);
const ProgressPage = lazy(() =>
  import("@/features/progress/pages/ProgressPage").then((module) => ({
    default: module.ProgressPage,
  })),
);
const ExerciseExplorerPage = lazy(() =>
  import("@/features/progress/pages/ExerciseExplorerPage").then((module) => ({
    default: module.ExerciseExplorerPage,
  })),
);
const ActiveWorkout = lazy(() =>
  import("@/features/workout/pages/ActiveWorkout").then((module) => ({
    default: module.ActiveWorkout,
  })),
);
const ProgramsPage = lazy(() =>
  import("@/features/workout/pages/ProgramsPage").then((module) => ({
    default: module.ProgramsPage,
  })),
);
const PersonalProgramBuilderPage = lazy(() =>
  import("@/features/workout/pages/PersonalProgramBuilderPage").then((module) => ({
    default: module.PersonalProgramBuilderPage,
  })),
);
const SharedProgramPage = lazy(() =>
  import("@/features/workout/pages/SharedProgramPage").then(({ SharedProgramPage }) => ({ default: SharedProgramPage })),
);
const WorkoutCatalogPage = lazy(() =>
  import("@/features/workout/pages/WorkoutCatalogPage").then((module) => ({
    default: module.WorkoutCatalogPage,
  })),
);
const ProfilePage = lazy(() =>
  import("@/features/profile/pages/ProfilePage").then((module) => ({
    default: module.ProfilePage,
  })),
);
const ProfileHubPage = lazy(() =>
  import("@/features/profile/pages/ProfileHubPage").then((module) => ({
    default: module.ProfileHubPage,
  })),
);
const HelpHubPage = lazy(() =>
  import("@/features/help/pages/HelpHubPage").then((module) => ({
    default: module.HelpHubPage,
  })),
);
const NutritionGuidePage = lazy(() =>
  import("@/features/nutrition/guide/NutritionGuidePage").then(({ NutritionGuidePage }) => ({ default: NutritionGuidePage })),
);
const NotificationSettingsPage = lazy(() =>
  import("@/features/notifications/pages/NotificationSettingsPage").then((module) => ({
    default: module.NotificationSettingsPage,
  })),
);
const AdminPage = lazy(() =>
  import("@/pages/AdminPage").then((module) => ({ default: module.AdminPage })),
);
const AdminSystemPage = lazy(() =>
  import("@/features/admin-system/pages/AdminSystemPage").then((module) => ({
    default: module.AdminSystemPage,
  })),
);
const AdminAuditPage = lazy(() =>
  import("@/features/admin-audit/pages/AdminAuditPage").then((module) => ({
    default: module.AdminAuditPage,
  })),
);
const AdminUserPage = lazy(() =>
  import("@/features/admin-user/pages/AdminUserPage").then((module) => ({
    default: module.AdminUserPage,
  })),
);
const AdminBroadcastsPage = lazy(() =>
  import("@/features/admin-broadcasts/pages/AdminBroadcastsPage").then((module) => ({
    default: module.AdminBroadcastsPage,
  })),
);
const AdminExercisesPage = lazy(() =>
  import("@/features/admin-exercises/pages/AdminExercisesPage").then((module) => ({
    default: module.AdminExercisesPage,
  })),
);
const AdminProgramsPage = lazy(() =>
  import("@/features/admin-programs/pages/AdminProgramsPage").then((module) => ({
    default: module.AdminProgramsPage,
  })),
);
const AdminSupportPage = lazy(() =>
  import("@/features/admin-support/pages/AdminSupportPage").then((module) => ({
    default: module.AdminSupportPage,
  })),
);
const AdminNutritionPage = lazy(() =>
  import("@/features/admin-nutrition/pages/AdminNutritionPage").then((module) => ({
    default: module.AdminNutritionPage,
  })),
);
const SupportPage = lazy(() =>
  import("@/features/support/pages/SupportPage").then((module) => ({ default: module.SupportPage })),
);
const SupportTicketPage = lazy(() =>
  import("@/features/support/pages/SupportTicketPage").then((module) => ({
    default: module.SupportTicketPage,
  })),
);
const InvitePage = lazy(() =>
  import("@/features/invites/pages/InvitePage").then((module) => ({
    default: module.InvitePage,
  })),
);
const SocialPage = lazy(() =>
  import("@/features/social/pages/SocialPage").then((module) => ({
    default: module.SocialPage,
  })),
);
const HomePage = lazy(() =>
  import("@/pages/HomePage").then((module) => ({ default: module.HomePage })),
);
const HelpPage = lazy(() =>
  import("@/pages/HelpPage").then((module) => ({ default: module.HelpPage })),
);
const KnowledgeBasePage = lazy(() =>
  import("@/pages/KnowledgeBasePage").then((module) => ({ default: module.KnowledgeBasePage })),
);
const TrainHubPage = lazy(() =>
  import("@/pages/TrainHubPage").then((module) => ({ default: module.TrainHubPage })),
);

const LegalDocumentPage = lazy(() => import("@/features/legal/pages/LegalDocumentPage").then((module) => ({ default: module.LegalDocumentPage })));

export function App() {
  return (
    <BrowserRouter>
      <Suspense
        fallback={
          <div className="mx-auto max-w-5xl p-4">
            <PageSkeleton />
          </div>
        }
      >
        <Routes>
          <Route path="download" element={<DownloadPage />} />
          <Route path="ai" element={<Navigate to="/help-center" replace />} />
          <Route path="legal/:documentId" element={<LegalDocumentPage />} />
          <Route path="help/instructions/:kind" element={<GuideReaderPage />} />
          <Route
            path="help"
            element={(
              <div className="app-shell min-h-screen bg-transparent px-4 pb-8 pt-[calc(1rem+env(safe-area-inset-top))] text-tg-text">
                <HelpPage />
              </div>
            )}
          />
          <Route
            path="faq"
            element={(
              <div className="app-shell min-h-screen bg-transparent px-4 pb-8 pt-[calc(1rem+env(safe-area-inset-top))] text-tg-text">
                <HelpPage />
              </div>
            )}
          />
          <Route
            path="knowledge"
            element={(
              <div className="app-shell min-h-screen bg-transparent px-4 pb-8 pt-[calc(1rem+env(safe-area-inset-top))] text-tg-text">
                <KnowledgeBasePage />
              </div>
            )}
          />
          <Route element={<Shell />}>
            <Route path="help/instructions/admin" element={<GuideReaderPage guideKind="admin" />} />
            <Route index element={<HomePage />} />
            <Route path="onboarding" element={<OnboardingPage />} />
            <Route path="train" element={<TrainHubPage />} />
            <Route path="workouts" element={<WorkoutCatalogPage />} />
            <Route path="programs" element={<ProgramsPage />} />
            <Route path="programs/new" element={<PersonalProgramBuilderPage />} />
            <Route path="programs/shared/:token" element={<SharedProgramPage />} />
            <Route path="workouts/active/:workoutId" element={<ActiveWorkout />} />
            <Route path="nutrition" element={<DailyLog />} />
            <Route path="activity" element={<DailyActivityPage />} />
            <Route path="measurements" element={<MeasurementsPage />} />
            <Route path="profile" element={<ProfileHubPage />} />
            <Route path="profile/settings" element={<ProfilePage />} />
            <Route path="notifications" element={<NotificationSettingsPage />} />
            <Route path="progress" element={<ProgressPage />} />
            <Route path="progress/exercises" element={<ExerciseExplorerPage />} />
            <Route path="help-center" element={<HelpHubPage />} />
            <Route path="help-center/nutrition" element={<NutritionGuidePage />} />
            <Route path="more" element={<Navigate to="/profile" replace />} />
            <Route path="support" element={<SupportPage />} />
            <Route path="support/:ticketId" element={<SupportTicketPage />} />
            <Route path="invite" element={<InvitePage />} />
            <Route path="social" element={<SocialPage />} />
            <Route path="admin" element={<AdminPage />} />
            <Route path="admin/system" element={<AdminSystemPage />} />
            <Route path="admin/audit" element={<AdminAuditPage />} />
            <Route path="admin/users/:userId" element={<AdminUserPage />} />
            <Route path="admin/broadcasts" element={<AdminBroadcastsPage />} />
            <Route path="admin/exercises" element={<AdminExercisesPage />} />
            <Route path="admin/programs" element={<AdminProgramsPage />} />
            <Route path="admin/support" element={<AdminSupportPage />} />
            <Route path="admin/nutrition" element={<AdminNutritionPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

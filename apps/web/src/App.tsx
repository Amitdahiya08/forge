import { useEffect } from "react";
import { createBrowserRouter, Link, NavLink, Outlet, useRouteError } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api, type Settings } from "./api.ts";
import { applyTheme } from "./theme.ts";
import { Home } from "./pages/Home.tsx";
import { CourseMap } from "./pages/CourseMap.tsx";
import { LessonPage } from "./pages/Lesson.tsx";
import { StagePage } from "./pages/Stage.tsx";
import { SettingsPage } from "./pages/Settings.tsx";
import { ProjectPage } from "./pages/Project.tsx";
import { GauntletPage } from "./pages/Gauntlet.tsx";
import { ErrorState } from "./components/ui.tsx";
import { Welcome } from "./components/Welcome.tsx";
import { AskAI } from "./components/AskAI.tsx";
import { RecallPage } from "./pages/Recall.tsx";
import { StartPage } from "./pages/Start.tsx";

function Layout() {
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("/settings") });
  useEffect(() => {
    if (settings.data) applyTheme(settings.data.theme);
  }, [settings.data]);
  const nav = ({ isActive }: { isActive: boolean }) =>
    `rounded px-2 py-1 ${isActive ? "bg-stone-200 dark:bg-stone-800" : "hover:bg-stone-200/60 dark:hover:bg-stone-800/60"}`;
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-stone-200 bg-stone-50/90 backdrop-blur dark:border-stone-800 dark:bg-stone-950/90">
        <div className="mx-auto flex max-w-5xl items-center gap-4 px-4 py-2 text-sm">
          <Link to="/" className="font-semibold tracking-tight">
            Forge
          </Link>
          <nav className="flex gap-1">
            <NavLink to="/" end className={nav}>
              Home
            </NavLink>
            {settings.data && (
              <NavLink to={`/courses/${settings.data.current_course}`} end className={nav}>
                Course
              </NavLink>
            )}
            {settings.data && (
              <NavLink to={`/courses/${settings.data.current_course}/recall`} className={nav}>
                Recall
              </NavLink>
            )}
            <NavLink to="/settings" className={nav}>
              Settings
            </NavLink>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <Outlet />
      </main>
      <AskAI />
      {settings.data && !settings.data.onboarded && <Welcome settings={settings.data} />}
    </div>
  );
}

function RouteError() {
  const error = useRouteError();
  return (
    <div className="mx-auto max-w-3xl p-6">
      <ErrorState error={error} />
      <Link to="/" className="text-sm underline">
        Back to home
      </Link>
    </div>
  );
}

function NotFound() {
  return (
    <div className="py-10">
      <h1 className="text-xl font-semibold">Not found</h1>
      <p className="mt-2 text-sm text-stone-500">
        There is no page here. <Link to="/" className="underline">Go home</Link>.
      </p>
    </div>
  );
}

export const router = createBrowserRouter([
  {
    element: <Layout />,
    errorElement: <RouteError />,
    children: [
      { path: "/", element: <Home /> },
      { path: "/projects/:slug", element: <ProjectPage /> },
      { path: "/courses/:course", element: <CourseMap /> },
      { path: "/courses/:course/lessons/:lesson", element: <LessonPage /> },
      { path: "/courses/:course/recall", element: <RecallPage /> },
      { path: "/courses/:course/start", element: <StartPage /> },
      { path: "/courses/:course/stages/:stage", element: <StagePage /> },
      { path: "/courses/:course/gauntlet/:scenario", element: <GauntletPage /> },
      { path: "/settings", element: <SettingsPage /> },
      { path: "*", element: <NotFound /> },
    ],
  },
]);

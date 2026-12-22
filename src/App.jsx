import { lazy, Suspense, useEffect, useState } from "react";
import { useGoalsStore } from "./store/useGoalsStore";
import { BrandMark } from "./components/Brand";
import useViewportHeight from "./lib/useViewportHeight";
import { resultDoneValue, resultNotDoneValue } from "./lib/score";
import Nav from "./components/Nav";
import StatsBar from "./components/StatsBar";
import ProgressBar from "./components/ProgressBar";
import ProgressChart from "./components/ProgressChart";
import CategoryCard from "./components/CategoryCard";
import Footer from "./components/Footer";
import AddCategoryButton from "./components/AddCategoryButton";
import ChallengeSpotlight from "./components/ChallengeSpotlight";
import { DialogHost } from "./components/GoalDialogs";
import { Toaster } from "./components/ui";

// Secondary screens and modals are split out of the initial bundle so the
// dashboard paints sooner; each chunk is fetched the first time it is shown.
const AuthScreen = lazy(() => import("./components/AuthScreen"));
const CheckIn = lazy(() => import("./components/CheckIn"));
const Notes = lazy(() => import("./components/Notes"));
const Pomodoro = lazy(() => import("./components/Pomodoro"));
const MonthEndAnalysis = lazy(() => import("./components/MonthEndAnalysis"));
const PrintReport = lazy(() => import("./components/PrintReport"));
const Leaderboard = lazy(() => import("./components/Leaderboard"));
const Challenge = lazy(() => import("./components/Challenge"));
const PlanPage = lazy(() => import("./components/PlanPage"));
const Landing = lazy(() => import("./pages/Landing"));
const Legal = lazy(() => import("./pages/Legal"));
const ResetPassword = lazy(() => import("./components/ResetPassword"));
const Onboarding = lazy(() => import("./components/Onboarding"));
const HowToTour = lazy(() => import("./components/HowToTour"));
const SettingsPanel = lazy(() => import("./components/SettingsPanel"));

const go = (path) => {
  if (window.location.hash !== `#${path}`) window.location.hash = path;
};

/* ── Hash routing ──────────────────────────────────────────────
   No router dependency: the app is served from a Pages subpath, and a hash
   route works there without any server rewrite rules.
   #/            landing (public)
   #/login       log in
   #/signup      create account
   #/forgot      request a reset link
   #/reset       set a new password (?token=…)
   #/legal/:id   privacy / terms / refunds / cookies
   #/app         the tracker
   ────────────────────────────────────────────────────────────── */
function useHashRoute() {
  const [hash, setHash] = useState(() => window.location.hash || "#/");
  useEffect(() => {
    const onHash = () => setHash(window.location.hash || "#/");
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const raw = hash.replace(/^#/, "") || "/";
  const [pathname, query] = raw.split("?");
  return { pathname: pathname || "/", params: new URLSearchParams(query || "") };
}

function useDashboard() {
  const categories = useGoalsStore((s) => s.categories);
  const dashboard = useGoalsStore((s) => s.dashboard);
  const progressLogs = useGoalsStore((s) => s.progressLogs);
  return { categories, dashboard, progressLogs };
}

function Loading() {
  return (
    <div className="min-h-screen bg-navy-900 flex flex-col items-center justify-center gap-5">
      <BrandMark size={58} />
      <div className="text-center">
        <p className="font-display text-lg font-bold text-heading">Paceline</p>
        <p className="text-xs text-text-tertiary mt-1">Getting your month ready…</p>
      </div>
      <div
        className="h-1 w-32 rounded-full overflow-hidden"
        style={{ background: "var(--color-sunken)" }}
        role="status"
        aria-label="Loading"
      >
        <div className="boot-bar h-full w-1/2 rounded-full" style={{ background: "var(--color-accent)" }} />
      </div>
    </div>
  );
}

export default function App() {
  const bootstrapped = useGoalsStore((s) => s.bootstrapped);
  const isGuest = useGoalsStore((s) => s.isGuest);
  const userEmail = useGoalsStore((s) => s.user?.email);
  const sessionStarted = useGoalsStore((s) => s.sessionStarted);
  const isServerBacked = useGoalsStore((s) => s.isServerBacked === true);
  const restoreSession = useGoalsStore((s) => s.restoreSession);
  const onboarding = useGoalsStore((s) => s.onboarding);
  const { pathname, params } = useHashRoute();
  useViewportHeight();

  const signedIn = !!userEmail && !isGuest;

  // The saved payload hydrates synchronously, but one bad row used to be able
  // to throw inside bootstrap() and leave the shell on "Loading…" forever.
  // Retry once, from a clean baseline if need be.
  useEffect(() => {
    if (bootstrapped) return undefined;
    const id = setTimeout(() => {
      const s = useGoalsStore.getState();
      if (!s.bootstrapped) s.boot();
    }, 1500);
    return () => clearTimeout(id);
  }, [bootstrapped]);

  // A reload rehydrates "logged in" from localStorage, but the access token is
  // gone. Re-establish it on mount, otherwise every edit this session would
  // fail to save.
  useEffect(() => {
    if (!isGuest && userEmail) restoreSession();
  }, [isGuest, userEmail, restoreSession]);

  // Signed in but the server dropped us (tunnel rotation, API restart). Bring
  // the session back the moment the network returns, without a login flash.
  useEffect(() => {
    if (isGuest || !userEmail || isServerBacked) return undefined;
    const attempt = () => restoreSession();
    const onOnline = () => attempt();
    window.addEventListener("online", onOnline);
    const id = setInterval(attempt, 15000);
    return () => {
      window.removeEventListener("online", onOnline);
      clearInterval(id);
    };
  }, [isGuest, userEmail, isServerBacked, restoreSession]);

  // A signed-in member who lands on the marketing page keeps it, unless they
  // asked to open the tracker.
  useEffect(() => {
    if (pathname === "/app" && !sessionStarted) go(signedIn ? "/app" : "/");
  }, [pathname, sessionStarted, signedIn]);

  if (!bootstrapped) return <Loading />;

  /* ── Public pages ── */
  if (pathname === "/" || pathname === "") {
    return (
      <Suspense fallback={<Loading />}>
        <Landing />
      </Suspense>
    );
  }

  if (pathname.startsWith("/legal/")) {
    return (
      <Suspense fallback={<Loading />}>
        <Legal id={pathname.split("/")[2]} />
      </Suspense>
    );
  }

  if (pathname === "/login" || pathname === "/signup") {
    if (signedIn && sessionStarted) {
      return <Dashboard />;
    }
    return (
      <Suspense fallback={<Loading />}>
        <AuthScreen
          mode={pathname === "/signup" ? "register" : "login"}
          onModeChange={(next) => go(next === "register" ? "/signup" : "/login")}
          onForgot={() => go("/forgot")}
        />
      </Suspense>
    );
  }

  if (pathname === "/forgot") {
    return (
      <Suspense fallback={<Loading />}>
        <ResetPassword mode="forgot" onBack={() => go("/login")} />
      </Suspense>
    );
  }

  if (pathname === "/reset") {
    return (
      <Suspense fallback={<Loading />}>
        <ResetPassword
          mode="reset"
          token={params.get("token") || ""}
          onBack={() => go("/login")}
          onDone={() => go("/login")}
        />
      </Suspense>
    );
  }

  /* ── The tracker ── */
  if (!sessionStarted) {
    return (
      <Suspense fallback={<Loading />}>
        <Landing />
      </Suspense>
    );
  }

  if (onboarding.started && !onboarding.done) {
    return (
      <Suspense fallback={<Loading />}>
        <Onboarding onFinish={() => go("/app")} />
      </Suspense>
    );
  }

  return <Dashboard />;
}

function Dashboard() {
  const { categories, dashboard, progressLogs } = useDashboard();
  const user = useGoalsStore((s) => s.user);
  const isGuest = useGoalsStore((s) => s.isGuest);
  const selectedMonth = useGoalsStore((s) => s.selectedMonth);
  const tourSeen = useGoalsStore((s) => s.tourSeen);
  const setTourSeen = useGoalsStore((s) => s.setTourSeen);
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [showPrint, setShowPrint] = useState(false);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [showChallenge, setShowChallenge] = useState(false);
  const [challengeVersion, setChallengeVersion] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  const [showTour, setShowTour] = useState(false);
  const [settingsOpened, setSettingsOpened] = useState(false);
  const [tourOpened, setTourOpened] = useState(false);
  const [view, setView] = useState("dashboard");

  // Keep the settings panel and tour mounted after their first open so the
  // close animation still plays; their chunks load on first open only.
  useEffect(() => {
    if (showSettings) setSettingsOpened(true);
  }, [showSettings]);
  useEffect(() => {
    if (showTour) setTourOpened(true);
  }, [showTour]);

  // Warm the challenge modal chunk once the dashboard is idle so the first
  // open never waits on a chunk download.
  useEffect(() => {
    const warm = () => {
      import("./components/Challenge").catch(() => {});
    };
    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warm, { timeout: 3000 });
      return () => window.cancelIdleCallback?.(id);
    }
    const timer = setTimeout(warm, 1500);
    return () => clearTimeout(timer);
  }, []);

  const undo = useGoalsStore((s) => s.undo);
  const undoStack = useGoalsStore((s) => s.undoStack);
  const toggleExpanded = useGoalsStore((s) => s.toggleExpanded);
  const updateAction = useGoalsStore((s) => s.updateAction);
  const incrementAction = useGoalsStore((s) => s.incrementAction);
  const updateResult = useGoalsStore((s) => s.updateResult);
  const incrementResult = useGoalsStore((s) => s.incrementResult);
  const addAction = useGoalsStore((s) => s.addAction);
  const deleteAction = useGoalsStore((s) => s.deleteAction);
  const addResult = useGoalsStore((s) => s.addResult);
  const deleteResult = useGoalsStore((s) => s.deleteResult);
  const addCategory = useGoalsStore((s) => s.addCategory);
  const updateCategory = useGoalsStore((s) => s.updateCategory);
  const deleteCategory = useGoalsStore((s) => s.deleteCategory);
  const claimReward = useGoalsStore((s) => s.claimReward);
  const unclaimReward = useGoalsStore((s) => s.unclaimReward);
  const addReward = useGoalsStore((s) => s.addReward);
  const updateReward = useGoalsStore((s) => s.updateReward);
  const deleteReward = useGoalsStore((s) => s.deleteReward);
  const moveCategory = useGoalsStore((s) => s.moveCategory);
  const moveAction = useGoalsStore((s) => s.moveAction);
  const moveResult = useGoalsStore((s) => s.moveResult);
  const resetAll = useGoalsStore((s) => s.resetAll);
  const copyLastMonth = useGoalsStore((s) => s.copyLastMonth);
  const emptyMonth = useGoalsStore((s) => s.emptyMonth);
  const checkDailyResets = useGoalsStore((s) => s.checkDailyResets);

  useEffect(() => {
    checkDailyResets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The tour runs once, right after onboarding.
  useEffect(() => {
    if (!tourSeen) setShowTour(true);
  }, [tourSeen]);

  return (
    <main className="min-h-screen text-muted relative isolate">
      <div aria-hidden className="bg-anim">
        <div className="bg-orb orb-mint" />
        <div className="bg-orb orb-periwinkle" />
        <div className="bg-orb orb-coral" />
        <div className="bg-orb orb-teal" />
        <div className="bg-sheen" />
      </div>
      <Nav
        view={view}
        onSetView={setView}
        onOpenLeaderboard={() => setShowLeaderboard(true)}
        onOpenChallenge={() => setShowChallenge(true)}
        onOpenSettings={() => setShowSettings(true)}
      />
      {showLeaderboard && (
        <Suspense fallback={null}>
          <Leaderboard onClose={() => setShowLeaderboard(false)} />
        </Suspense>
      )}
      {showChallenge && (
        <Suspense fallback={null}>
          <Challenge
            onChanged={() => setChallengeVersion((v) => v + 1)}
            onClose={() => {
              setShowChallenge(false);
              setChallengeVersion((v) => v + 1);
            }}
          />
        </Suspense>
      )}
      {settingsOpened && (
        <Suspense fallback={null}>
          <SettingsPanel
            open={showSettings}
            onClose={() => setShowSettings(false)}
            onOpenTour={() => setShowTour(true)}
            onOpenAnalysis={() => setShowAnalysis(true)}
            onPrint={() => setShowPrint(true)}
          />
        </Suspense>
      )}
      {tourOpened && (
        <Suspense fallback={null}>
          <HowToTour
            open={showTour}
            onClose={() => {
              setShowTour(false);
              setTourSeen(true);
            }}
            onDone={() => setTourSeen(true)}
          />
        </Suspense>
      )}
      <DialogHost />
      <Toaster />
      {showPrint && (
        <Suspense fallback={null}>
          <PrintReport
            cats={categories}
            dashboard={dashboard}
            logs={progressLogs}
            selectedMonth={selectedMonth}
            user={user}
            isGuest={isGuest}
            onClose={() => setShowPrint(false)}
          />
        </Suspense>
      )}
      {view === "plan" ? (
        <Suspense fallback={<Loading />}>
          <PlanPage categories={categories} onBack={() => setView("dashboard")} />
        </Suspense>
      ) : (
      <>
      <div className="page-container flex flex-col gap-4">
        <StatsBar cats={categories} />

        <ProgressBar cats={categories} />
        <ChallengeSpotlight
          refreshKey={challengeVersion}
          paused={showChallenge}
          onOpen={() => setShowChallenge(true)}
        />
        <ProgressChart logs={progressLogs} dashboard={dashboard} />

        {showAnalysis && (
          <Suspense fallback={null}>
            <MonthEndAnalysis cats={categories || []} onClose={() => setShowAnalysis(false)} />
          </Suspense>
        )}

        <section aria-label="Your categories" className="cats-grid grid grid-cols-1 gap-4 lg:grid-cols-2">
          {categories.map((cat, i) => (
            <div key={cat.id} className={"min-w-0" + (cat.fullWidth ? " lg:col-span-2" : "")}>
              <CategoryCard
                category={cat}
                index={i}
                onMove={moveCategory}
                onMoveAction={moveAction}
                onMoveResult={moveResult}
                onActionUpdate={updateAction}
                onActionIncrement={incrementAction}
                onResultUpdate={updateResult}
                onResultIncrement={incrementResult}
                onToggle={toggleExpanded}
                onAddAction={addAction}
                onDeleteAction={deleteAction}
                onAddResult={addResult}
                onDeleteResult={deleteResult}
                onUpdateCategory={updateCategory}
                onDeleteCategory={deleteCategory}
                onClaimReward={claimReward}
                onUnclaimReward={unclaimReward}
                onAddReward={addReward}
                onUpdateReward={updateReward}
                onDeleteReward={deleteReward}
              />
            </div>
          ))}
        </section>

        <div className="flex flex-col items-center gap-3 md:items-center w-full">
          <div className="w-full max-w-lg mx-auto">
            <AddCategoryButton onAdd={addCategory} />
          </div>

          {undoStack.length > 0 ? (
            <button
              onClick={undo}
              className="text-xs text-text-tertiary hover:text-muted underline-offset-4 hover:underline transition-colors"
            >
              Undo last change
            </button>
          ) : null}
        </div>

        <Footer onReset={resetAll} onCopyLastMonth={copyLastMonth} onEmptyMonth={emptyMonth} />
      </div>
      <Suspense fallback={null}>
        <CheckIn
          categories={categories}
          onIncrement={incrementAction}
          onDecrement={(catId, idx) => incrementAction(catId, idx, -1)}
          onResultToggle={(catId, idx, checked) => {
            const result = categories.find((c) => c.id === catId)?.results?.[idx];
            if (!result) return;
            updateResult(catId, idx, "current", checked ? resultDoneValue(result) : resultNotDoneValue(result));
          }}
        />
        <Notes />
        <Pomodoro />
      </Suspense>
      </>
      )}
    </main>
  );
}

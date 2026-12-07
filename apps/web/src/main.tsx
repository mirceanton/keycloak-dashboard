import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  CircleAlert,
  Grid2X2,
  Columns3,
  Newspaper,
  Rows3,
  FolderOpen,
  LogOut,
  Moon,
  RefreshCw,
  Search,
  Sun,
  X,
} from "lucide-react";
import type { AppsResponse, DashboardApp, SessionResponse } from "@keycloak-dashboard/shared";
import { partitionColumns } from "./layout";
import "@fontsource-variable/noto-sans";
import "./style.css";
async function api<T>(url: string, method = "GET"): Promise<T> {
  const response = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: { accept: "application/json" },
  });
  if (response.status === 401) throw new Error("SESSION_ENDED");
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || "Couldn't load your apps. Please try again.");
  }
  return (await response.json()) as T;
}
type Branding = Pick<SessionResponse, "title" | "subtitle" | "icon">;
const defaultBranding: Branding = {
  title: "Your apps",
  subtitle: "Everything you need, together in one place.",
  icon: "/favicon.svg",
};
function BrandIcon({ icon }: { icon: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [icon]);
  return failed ? (
    <Grid2X2 size={21} strokeWidth={2.2} />
  ) : (
    <img src={icon} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
  );
}
function Brand({ branding }: { branding: Branding }) {
  return (
    <a className="brand" href="/" aria-label={`${branding.title} home`}>
      <span className="brand-mark">
        <BrandIcon icon={branding.icon} />
      </span>
      <span className="brand-text">
        <span className="brand-title">{branding.title}</span>
        {branding.subtitle && <span className="brand-light">{branding.subtitle}</span>}
      </span>
    </a>
  );
}
function AppIcon({ app }: { app: DashboardApp }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [app.icon]);
  return (
    <span className="app-icon" data-color={app.id.charCodeAt(0) % 5}>
      {app.icon && !failed ? (
        <img
          src={app.icon}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        app.name.slice(0, 2).toLocaleUpperCase()
      )}
    </span>
  );
}
function AppCard({ app }: { app: DashboardApp }) {
  return (
    <a className="app-card" href={app.url} target="_blank" rel="noopener noreferrer">
      <AppIcon app={app} />
      <span className="app-copy">
        <h3>{app.name}</h3>
        <span className="app-description">{app.description || new URL(app.url).hostname}</span>
      </span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
function Collection({
  category,
  items,
  maxCardsPerColumn,
}: {
  category: string;
  items: DashboardApp[];
  maxCardsPerColumn: number;
}) {
  return (
    <section
      className="collection"
      aria-label={category}
      style={
        {
          "--desired-columns": Math.ceil(items.length / maxCardsPerColumn),
          "--item-count": items.length,
        } as React.CSSProperties
      }
    >
      <div className="section-heading">
        <FolderOpen size={21} aria-hidden="true" />
        <h2>{category}</h2>
        <small>{items.length}</small>
      </div>
      <div className="collection-items">
        {items.map((app) => (
          <AppCard key={app.id} app={app} />
        ))}
      </div>
    </section>
  );
}
type Layout = "columns" | "rows" | "vertical";
/* Mirrors the .collections breakpoints in style.css. */
function layoutColumnCount() {
  if (matchMedia("(max-width: 480px)").matches) return 1;
  if (matchMedia("(max-width: 730px)").matches) return 2;
  if (matchMedia("(max-width: 1000px)").matches) return 3;
  if (matchMedia("(max-width: 1250px)").matches) return 4;
  return 5;
}
function useLayoutColumns() {
  const [columns, setColumns] = useState(layoutColumnCount);
  useEffect(() => {
    const queries = [480, 730, 1000, 1250].map((width) => matchMedia(`(max-width: ${width}px)`));
    const update = () => setColumns(layoutColumnCount());
    for (const query of queries) query.addEventListener("change", update);
    return () => {
      for (const query of queries) query.removeEventListener("change", update);
    };
  }, []);
  return columns;
}
function Dashboard() {
  const [session, setSession] = useState<SessionResponse | null>(null);
  const branding = session ?? defaultBranding;
  const [data, setData] = useState<AppsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      const stored = localStorage.getItem("layout");
      return stored === "rows" || stored === "vertical" ? stored : "columns";
    } catch {
      return "columns";
    }
  });
  const layoutColumns = useLayoutColumns();
  useEffect(() => {
    try {
      localStorage.setItem("layout", layout);
    } catch {
      /* Optional preference storage. */
    }
  }, [layout]);
  const [theme, setTheme] = useState(() => {
    try {
      return (
        localStorage.getItem("theme") ??
        (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
      );
    } catch {
      return "light";
    }
  });
  const search = useRef<HTMLInputElement>(null);
  const loadingRef = useRef(false);
  const loginStarted = useRef(false);
  useEffect(() => {
    if (session && !session.user && !loginStarted.current) {
      loginStarted.current = true;
      window.location.replace("/auth/login");
    }
  }, [session]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("theme", theme);
    } catch {
      /* Optional preference storage. */
    }
  }, [theme]);
  const loadApps = useCallback(async (force = false) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setBusy(true);
    setError(null);
    try {
      setData(await api<AppsResponse>(force ? "/api/apps/refresh" : "/api/apps", force ? "POST" : "GET"));
    } catch (e) {
      const message = e instanceof Error ? e.message : "Couldn't load your apps.";
      if (message === "SESSION_ENDED") {
        setSession((s) => (s ? { ...s, user: null } : s));
        setData(null);
      } else setError(message);
    } finally {
      loadingRef.current = false;
      setBusy(false);
    }
  }, []);
  const loadSession = useCallback(async () => {
    setError(null);
    try {
      const s = await api<SessionResponse>("/api/session");
      setSession(s);
      document.title = s.title;
      const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (favicon) {
        favicon.href = s.icon;
        favicon.removeAttribute("type");
      }
      document
        .querySelector<HTMLMetaElement>('meta[name="description"]')
        ?.setAttribute("content", s.subtitle);
      if (s.user) await loadApps();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't connect. Please try again.");
    }
  }, [loadApps]);
  useEffect(() => {
    void loadSession();
  }, [loadSession]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key === "/" && !["INPUT", "TEXTAREA"].includes(target.tagName) && !target.isContentEditable) {
        event.preventDefault();
        search.current?.focus();
      }
      if (event.key === "Escape") {
        setQuery("");
        search.current?.blur();
      }
    };
    document.addEventListener("keydown", keydown);
    return () => document.removeEventListener("keydown", keydown);
  }, []);
  useEffect(() => {
    if (!session?.user) return;
    const interval = setInterval(() => {
      if (!document.hidden) void loadApps();
    }, 300_000);
    const focus = () => {
      void loadApps();
    };
    window.addEventListener("focus", focus);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", focus);
    };
  }, [session?.user, loadApps]);
  const logout = async () => {
    setBusy(true);
    try {
      const result = await api<{ redirectUrl: string }>("/auth/logout", "POST");
      location.assign(result.redirectUrl);
    } catch {
      setError("Couldn't sign out. Please try again.");
      setBusy(false);
    }
  };
  const toggle = (
    <button
      className="icon-button"
      onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
      aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
    >
      {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
  if (!session?.user)
    return (
      <div className="signed-out">
        <header>
          <Brand branding={branding} />
          {toggle}
        </header>
        <main className="welcome">
          <span className="welcome-mark">
            <BrandIcon icon={branding.icon} />
          </span>
          <h1>{branding.title}</h1>
          {branding.subtitle && <p>{branding.subtitle}</p>}
          {error && (
            <div className="notice" role="alert">
              <CircleAlert size={18} />
              {error}
            </div>
          )}
          {error ? (
            <button className="primary-button" onClick={() => void loadSession()}>
              Try again
            </button>
          ) : (
            <p role="status">{session ? "Redirecting to Keycloak…" : "Connecting…"}</p>
          )}
        </main>
        <footer>{branding.title}</footer>
      </div>
    );
  const apps = data?.apps ?? [];
  const normalized = query.toLocaleLowerCase().trim();
  const filtered = apps.filter((app) =>
    [app.name, app.description, app.url, ...app.categories]
      .join(" ")
      .toLocaleLowerCase()
      .includes(normalized),
  );
  const categories = [...new Set(filtered.flatMap((app) => app.categories))].sort();
  const collections = categories.map((category) => ({
    category,
    items: filtered.filter((app) => app.categories.includes(category)),
  }));
  const maxCardsPerColumn = session.maxCardsPerColumn ?? 4;
  /* Estimated section height (heading + gaps ≈ 70px, card + gap ≈ 98px);
     only used to choose balanced cut points, never for rendering. */
  const verticalRuns =
    layout === "vertical"
      ? partitionColumns(collections, layoutColumns, ({ items }) => 70 + items.length * 98)
      : [];
  return (
    <div className="shell">
      <header className="topbar">
        <div className="toolbar">
          <Brand branding={branding} />
          <div className="toolbar-actions">
            <label className="search">
              <Search size={16} aria-hidden="true" />
              <span className="sr-only">Search apps</span>
              <input
                ref={search}
                placeholder="Search apps…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query ? (
                <button className="icon-button" onClick={() => setQuery("")} aria-label="Clear search">
                  <X size={14} />
                </button>
              ) : (
                <kbd>/</kbd>
              )}
            </label>
            <button
              className="icon-button"
              disabled={busy}
              onClick={() => void loadApps(true)}
              aria-label="Refresh apps"
              title="Refresh apps"
            >
              <RefreshCw size={18} className={busy ? "spinning" : ""} />
            </button>
            {toggle}
            <details className="account">
              <summary aria-label="Account menu" title={session.user.name}>
                <span className="avatar">{session.user.name.slice(0, 1).toLocaleUpperCase()}</span>
              </summary>
              <div className="account-menu">
                <strong>{session.user.name}</strong>
                {session.user.email && <span>{session.user.email}</span>}
                <button disabled={busy} onClick={() => void logout()}>
                  <LogOut size={16} /> Sign out
                </button>
              </div>
            </details>
          </div>
        </div>
      </header>
      <main className="content">
        <h1 className="sr-only">{branding.title}</h1>
        <div className="workspace-line">
          <span aria-live="polite">
            {busy
              ? "Loading apps…"
              : `${filtered.length} ${filtered.length === 1 ? "application" : "applications"}`}
          </span>
          <div className="layout-controls" role="group" aria-label="App layout">
            <button
              onClick={() => setLayout("columns")}
              aria-pressed={layout === "columns"}
              aria-label="Column layout"
              title="Column layout"
            >
              <Columns3 size={15} />
            </button>
            <button
              onClick={() => setLayout("vertical")}
              aria-pressed={layout === "vertical"}
              aria-label="Vertical column layout"
              title="Vertical columns"
            >
              <Newspaper size={15} />
            </button>
            <button
              onClick={() => setLayout("rows")}
              aria-pressed={layout === "rows"}
              aria-label="Row layout"
              title="Row layout"
            >
              <Rows3 size={15} />
            </button>
          </div>
        </div>
        {error && (
          <div className="notice" role="alert">
            <CircleAlert size={18} />
            <span>{error}</span>
            <button onClick={() => void loadApps()}>Try again</button>
          </div>
        )}
        {!data && busy ? (
          <div className="collections" aria-label="Loading apps">
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} className="skeleton" />
            ))}
          </div>
        ) : filtered.length ? (
          layout === "vertical" ? (
            <div className="collections vertical">
              {verticalRuns.map((run, index) => (
                <div className="stack" key={index}>
                  {run.map(({ category, items }) => (
                    <Collection
                      key={category}
                      category={category}
                      items={items}
                      maxCardsPerColumn={maxCardsPerColumn}
                    />
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <div className={`collections ${layout}`}>
              {collections.map(({ category, items }) => (
                <Collection
                  key={category}
                  category={category}
                  items={items}
                  maxCardsPerColumn={maxCardsPerColumn}
                />
              ))}
            </div>
          )
        ) : (
          !error && (
            <div className="empty">
              <Search size={30} />
              <h2>{query ? "No apps found" : "Nothing here yet"}</h2>
              <p>
                {query
                  ? "Try a different search."
                  : "Apps will appear here when access is assigned to your account."}
              </p>
              {query && (
                <button className="secondary-button" onClick={() => setQuery("")}>
                  Clear search
                </button>
              )}
            </div>
          )
        )}
        <footer>{branding.title}</footer>
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Dashboard />
  </React.StrictMode>,
);

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowDownAZ,
  ArrowUpRight,
  CircleAlert,
  Grid2X2,
  LayoutGrid,
  LogOut,
  Moon,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
  X,
} from "lucide-react";
import type { AppsResponse, DashboardApp, SessionResponse } from "@keycloak-dashboard/shared";
import "@fontsource-variable/geist";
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
      <div className="card-top">
        <AppIcon app={app} />
        <ArrowUpRight className="card-arrow" size={19} aria-hidden="true" />
      </div>
      <h3>{app.name}</h3>
      <p className="app-description">{app.description || new URL(app.url).hostname}</p>
      <span className="card-domain">{new URL(app.url).hostname}</span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
function Dashboard() {
  const [session, setSession] = useState<SessionResponse | null>(null);
  const branding = session ?? defaultBranding;
  const [data, setData] = useState<AppsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All apps");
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
          <span className="eyebrow">A PLACE FOR EVERYTHING</span>
          <h1>{branding.title}</h1>
          {branding.subtitle && <p>{branding.subtitle}</p>}
          {error && (
            <div className="notice" role="alert">
              <CircleAlert size={18} />
              {error}
            </div>
          )}
          {session ? (
            <a className="primary-button" href="/auth/login">
              Sign in with Keycloak <ArrowUpRight size={17} />
            </a>
          ) : error ? (
            <button className="primary-button" onClick={() => void loadSession()}>
              Try again
            </button>
          ) : (
            <p role="status">Connecting…</p>
          )}
          <span className="login-note">
            <ShieldCheck size={14} /> Your own space. Your own apps.
          </span>
        </main>
        <footer>{branding.title}</footer>
      </div>
    );
  const apps = data?.apps ?? [];
  const categories = [...new Set(apps.flatMap((app) => app.categories))].sort();
  const activeCategory = category === "All apps" || categories.includes(category) ? category : "All apps";
  const normalized = query.toLocaleLowerCase().trim();
  const filtered = apps.filter(
    (app) =>
      (activeCategory === "All apps" || app.categories.includes(activeCategory)) &&
      [app.name, app.description, app.url, ...app.categories]
        .join(" ")
        .toLocaleLowerCase()
        .includes(normalized),
  );
  const sections = activeCategory === "All apps" ? categories : [activeCategory];
  const name = session.user.name.split(" ")[0];
  return (
    <div className="shell">
      <aside className="sidebar">
        <Brand branding={branding} />
        <div className="workspace-label">WORKSPACE</div>
        <nav aria-label="App categories">
          <button
            className={`nav-item ${activeCategory === "All apps" ? "active" : ""}`}
            onClick={() => setCategory("All apps")}
          >
            <LayoutGrid size={18} />
            <span>All apps</span>
            <span className="count">{apps.length}</span>
          </button>
          <div className="nav-caption">COLLECTIONS</div>
          {categories.map((c) => (
            <button
              key={c}
              className={`nav-item ${activeCategory === c ? "active" : ""}`}
              onClick={() => setCategory(c)}
            >
              <span className="category-dot" />
              <span>{c}</span>
              <span className="count">{apps.filter((a) => a.categories.includes(c)).length}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <span className="avatar">{session.user.name.slice(0, 1).toLocaleUpperCase()}</span>
          <div className="user">
            <strong>{session.user.name}</strong>
            <span>{session.user.email || "Personal workspace"}</span>
          </div>
          <button className="icon-button" disabled={busy} onClick={() => void logout()} aria-label="Sign out">
            <LogOut size={17} />
          </button>
        </div>
      </aside>
      <div className="main-column">
        <header className="topbar">
          <span className="breadcrumb">
            Workspace <span>/</span> <strong>{activeCategory}</strong>
          </span>
          <div className="topbar-actions">
            <span className="private-badge">
              <ShieldCheck size={13} /> Personal workspace
            </span>
            {toggle}
            <button
              className="icon-button mobile-logout"
              disabled={busy}
              onClick={() => void logout()}
              aria-label="Sign out"
            >
              <LogOut size={17} />
            </button>
          </div>
        </header>
        <main className="content">
          <div className="heading">
            <div>
              <span className="eyebrow">MAKE YOURSELF AT HOME</span>
              <h1>{activeCategory === "All apps" ? `Hello, ${name}.` : activeCategory}</h1>
              <p>
                {activeCategory === "All apps"
                  ? branding.subtitle
                  : "Your tools for " + activeCategory.toLocaleLowerCase() + "."}
              </p>
            </div>
            <button className="secondary-button" disabled={busy} onClick={() => void loadApps(true)}>
              <RefreshCw size={15} className={busy ? "spinning" : ""} />
              {busy ? "Refreshing…" : "Refresh apps"}
            </button>
          </div>
          <div className="toolbar">
            <label className="search">
              <Search size={18} />
              <span className="sr-only">Search apps</span>
              <input
                ref={search}
                placeholder="Find an app…"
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
            <span className="sort-label">
              <ArrowDownAZ size={16} /> Alphabetical
            </span>
          </div>
          {error && (
            <div className="notice" role="alert">
              <CircleAlert size={18} />
              <span>{error}</span>
              <button onClick={() => void loadApps()}>Try again</button>
            </div>
          )}
          <div aria-live="polite" className="sr-only">
            {busy ? "Loading apps" : `${filtered.length} apps found`}
          </div>
          {!data && busy ? (
            <div className="card-grid" aria-label="Loading apps">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div key={n} className="skeleton" />
              ))}
            </div>
          ) : filtered.length ? (
            sections.map((c) => {
              const items = filtered.filter((a) => a.categories.includes(c));
              return items.length ? (
                <section className="collection" key={c} aria-label={c}>
                  <div className="section-heading">
                    <h2>{c}</h2>
                    <span>{items.length}</span>
                    <div />
                  </div>
                  <div className="card-grid">
                    {items.map((app) => (
                      <AppCard key={app.id} app={app} />
                    ))}
                  </div>
                </section>
              ) : null;
            })
          ) : (
            !error && (
              <div className="empty">
                <Search size={30} />
                <h2>{query ? "No apps found" : "Nothing here yet"}</h2>
                <p>
                  {query
                    ? "Try a different search or collection."
                    : "Apps will appear here when access is assigned to your account."}
                </p>
                {query && (
                  <button
                    className="secondary-button"
                    onClick={() => {
                      setQuery("");
                      setCategory("All apps");
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </div>
            )
          )}
        </main>
        <footer>
          <span>
            {filtered.length} {filtered.length === 1 ? "app" : "apps"} in your workspace
          </span>
          <span>{branding.title}</span>
        </footer>
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Dashboard />
  </React.StrictMode>,
);

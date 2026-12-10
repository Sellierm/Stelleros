import { useState, useEffect } from "react";
import { NavLink, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { cn } from "./ui/cn";

export default function Nav() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // Theme state
  const [isDark, setIsDark] = useState(false);

  // Mobile menu state, closed on every route change
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  useEffect(() => {
    // Check initial preference from localStorage or system
    const savedTheme = localStorage.getItem("theme");
    const systemPrefersDark = window.matchMedia(
      "(prefers-color-scheme: dark)",
    ).matches;

    if (savedTheme === "dark" || (!savedTheme && systemPrefersDark)) {
      setIsDark(true);
      document.documentElement.classList.add("dark-theme");
    } else {
      setIsDark(false);
      document.documentElement.classList.remove("dark-theme");
    }
  }, []);

  const toggleTheme = () => {
    setIsDark((prev) => {
      const newDark = !prev;
      if (newDark) {
        document.documentElement.classList.add("dark-theme");
        localStorage.setItem("theme", "dark");
      } else {
        document.documentElement.classList.remove("dark-theme");
        localStorage.setItem("theme", "light");
      }
      return newDark;
    });
  };

  // Get current page name for the logo (matches original navname)
  const pageNames: Record<string, string> = {
    "/meteo": "Météo",
    "/sencrop": "Sencrop",
    "/champs": "Champs",
    "/gps": "Gps",
    "/phyto": "Phyto",
    "/pointage": "Pointage",
  };
  const currentName = pageNames[location.pathname] || "Farm";

  const handleLogout = async () => {
    await logout();
    navigate("/");
  };

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    cn(
      "block rounded-full px-3.5 py-2 text-[13px] font-bold whitespace-nowrap no-underline transition-[color,background-color] duration-160",
      "le-700:rounded-[10px] le-700:py-2.5 le-700:text-sm",
      isActive
        ? "bg-nav-active text-nav"
        : "text-nav-ink/72 hover:bg-nav-ink/8 hover:text-nav-ink",
    );

  // Barres du bouton menu (mobile), qui forment une croix quand il est ouvert.
  const bar = "block h-0.5 rounded-[2px] bg-nav-ink transition-[translate,rotate,opacity] duration-200";

  return (
    <header className="relative z-10 m-0 box-border flex min-h-14 items-center justify-between gap-4 bg-nav px-[clamp(14px,2vw,28px)] py-2 shadow-[0_8px_24px_rgba(13,34,28,0.18)] le-700:gap-2">
      <h1 className="m-0 flex min-w-[120px] flex-[0_0_auto] cursor-default items-center gap-2.5 text-base font-bold tracking-[-0.01em] text-nav-ink before:size-2 before:rounded-full before:bg-nav-active before:shadow-[0_0_0_4px_color-mix(in_srgb,var(--color-nav-active)_16%,transparent)] le-700:min-w-0 le-700:text-sm">
        {currentName}
      </h1>
      <nav
        id="main-nav"
        className={cn(
          "min-w-0 flex-auto",
          // Mobile : menu déroulant par-dessus la page, l'en-tête garde ses 56 px.
          "le-700:absolute le-700:inset-x-0 le-700:top-full le-700:bg-nav le-700:px-[clamp(14px,2vw,28px)] le-700:pt-2 le-700:pb-3.5 le-700:shadow-[0_12px_24px_rgba(13,34,28,0.25)]",
          menuOpen ? "le-700:block" : "le-700:hidden",
        )}
      >
        <ul className="m-0 flex justify-center-safe gap-1 overflow-x-auto p-0 [scrollbar-width:none] le-700:flex-col le-700:overflow-visible [&::-webkit-scrollbar]:hidden">
          <li className="list-none">
            <NavLink className={linkClass} to="/meteo">
              Météo
            </NavLink>
          </li>
          <li className="list-none">
            <NavLink className={linkClass} to="/sencrop">
              Sencrop
            </NavLink>
          </li>
          <li className="list-none">
            <NavLink className={linkClass} to="/champs">
              Champs
            </NavLink>
          </li>
          <li className="list-none">
            <NavLink className={linkClass} to="/gps">
              Gps
            </NavLink>
          </li>
          <li className="list-none">
            <NavLink className={linkClass} to="/phyto">
              Phyto
            </NavLink>
          </li>
          <li className="list-none">
            <NavLink className={linkClass} to="/pointage">
              Pointage
            </NavLink>
          </li>
        </ul>
      </nav>
      <div className="flex flex-[0_0_auto] items-center gap-2.5">
        <label className="relative inline-block h-7 w-14 flex-[0_0_auto] le-360:w-12" title="Basculer le thème">
          <input
            type="checkbox"
            checked={isDark}
            onChange={toggleTheme}
            className="peer h-0 w-0 opacity-0"
          />
          <span
            className={cn(
              "absolute inset-0 box-border flex cursor-pointer items-center justify-between rounded-full border border-solid border-nav-ink/20 bg-nav-ink/10 px-1.5 transition-[background-color] duration-300",
              "peer-checked:bg-nav-active/20 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-nav-active",
              // Pastille qui glisse
              "before:absolute before:top-[3px] before:left-[3px] before:z-2 before:size-5 before:rounded-full before:bg-nav-ink before:transition-[translate] before:duration-300",
              "peer-checked:before:translate-x-7 le-360:peer-checked:before:translate-x-5",
            )}
          >
            <svg
              className="z-1 size-3.5 fill-[#f3b13c]"
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
            >
              <path d="M12 2.25a.75.75 0 0 1 .75.75v2.25a.75.75 0 0 1-1.5 0V3a.75.75 0 0 1 .75-.75zM7.5 12a4.5 4.5 0 1 1 9 0 4.5 4.5 0 0 1-9 0zM18.825 5.175a.75.75 0 0 1 1.06 1.06l-1.59 1.59a.75.75 0 1 1-1.06-1.06l1.59-1.59zM21.75 12a.75.75 0 0 1-.75.75h-2.25a.75.75 0 0 1 0-1.5h2.25a.75.75 0 0 1 .75.75zM17.765 17.765a.75.75 0 0 1 0 1.06l-1.59 1.59a.75.75 0 0 1-1.06-1.06l1.59-1.59a.75.75 0 0 1 1.06 0zM12 18.75a.75.75 0 0 1 .75.75v2.25a.75.75 0 0 1-1.5 0v-2.25a.75.75 0 0 1 .75-.75zM5.175 18.825a.75.75 0 0 1-1.06-1.06l1.59-1.59a.75.75 0 1 1 1.06 1.06l-1.59 1.59zM2.25 12a.75.75 0 0 1 .75-.75h2.25a.75.75 0 0 1 0 1.5H3a.75.75 0 0 1-.75-.75zM6.235 6.235a.75.75 0 0 1 0-1.06l1.59-1.59a.75.75 0 1 1 1.06 1.06L7.295 6.235a.75.75 0 0 1-1.06 0z" />
            </svg>
            <svg
              className="z-1 size-3.5 fill-[#f1d36b]"
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
            >
              <path d="M21.64 13a1 1 0 0 0-1.05-.14 8.05 8.05 0 0 1-3.37.73A8.15 8.15 0 0 1 9.08 5.49a8.59 8.59 0 0 1 .25-2A1 1 0 0 0 8 2.36 10.14 10.14 0 1 0 22 14.05a1 1 0 0 0-.36-1.05zm-9.5 6.64a8.14 8.14 0 0 1-2.45-15.82A10.15 10.15 0 0 0 19.38 15a8.16 8.16 0 0 1-7.24 4.64z" />
            </svg>
          </span>
        </label>
        <a
          className="cursor-pointer rounded-full border border-solid border-nav-ink/20 px-3.5 py-2 text-xs font-bold whitespace-nowrap text-nav-ink no-underline transition-[background-color,border-color] duration-160 hover:border-transparent hover:bg-nav-ink/12 le-360:px-2.5 le-360:py-[7px]"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            handleLogout();
          }}
        >
          Log out
        </a>
        <button
          type="button"
          className="hidden le-700:box-border le-700:flex le-700:size-9 le-700:cursor-pointer le-700:flex-col le-700:justify-center le-700:gap-1 le-700:rounded-[10px] le-700:border le-700:border-solid le-700:border-nav-ink/20 le-700:bg-transparent le-700:px-[9px] le-700:py-0 le-700:focus-visible:outline-2 le-700:focus-visible:outline-offset-2 le-700:focus-visible:outline-nav-active"
          aria-label={menuOpen ? "Fermer le menu" : "Ouvrir le menu"}
          aria-expanded={menuOpen}
          aria-controls="main-nav"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span className={cn(bar, menuOpen && "translate-y-1.5 rotate-45")} />
          <span className={cn(bar, menuOpen && "opacity-0")} />
          <span className={cn(bar, menuOpen && "-translate-y-1.5 -rotate-45")} />
        </button>
      </div>
    </header>
  );
}

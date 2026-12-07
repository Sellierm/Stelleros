import { useState, useEffect, type FormEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import usePageMeta from "../hooks/usePageMeta";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Kicker } from "../components/ui/Kicker";
import { Page } from "../components/ui/Page";

export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const { login, authenticated } = useAuth();
  const navigate = useNavigate();

  usePageMeta("Connexion", "/assets/icons8-connexion-32.png");

  // Load Font Awesome (matches original <head> link)
  useEffect(() => {
    if (!document.querySelector('link[href*="fontawesome"]')) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "https://use.fontawesome.com/releases/v5.7.1/css/all.css";
      document.head.appendChild(link);
    }
  }, []);

  // Already logged in → go to forecast
  if (authenticated) {
    navigate("/meteo");
    return null;
  }

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    const result = await login(username, password);
    if (result.success) {
      navigate("/meteo");
    } else {
      setError(result.message || "Wrong username/password combination");
      setUsername("");
      setPassword("");
    }
  };

  return (
    <Page className="flex items-start justify-center px-4 pt-[clamp(48px,16vh,140px)] pb-8">
      <Card className="flex w-full max-w-[380px] flex-col px-6 pt-[26px] pb-6">
        <Kicker>Farm</Kicker>
        <h1 className="mt-1.5 mb-5 text-2xl leading-[normal] font-bold tracking-[-0.03em] text-ink">Connexion</h1>
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <LoginField id="username" label="Nom d'utilisateur" icon="fa-user">
            <input
              type="text"
              id="username"
              name="username"
              placeholder="Username"
              autoComplete="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className={inputClass}
            />
          </LoginField>
          <LoginField id="password" label="Mot de passe" icon="fa-lock">
            <input
              type="password"
              id="password"
              name="password"
              placeholder="Password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
            />
          </LoginField>
          <p role="alert" className="m-0 min-h-4 text-xs font-semibold text-danger">
            {error}
          </p>
          <Button type="submit" size="lg" className="w-full">
            Login
          </Button>
        </form>
      </Card>
    </Page>
  );
}

const inputClass =
  "box-border h-[46px] w-full min-w-0 border-0 bg-transparent px-3.5 font-[inherit] text-sm font-semibold text-ink outline-none placeholder:font-medium placeholder:text-muted";

/** Champ de saisie précédé d'une icône Font Awesome. */
function LoginField({
  id,
  label,
  icon,
  children,
}: {
  id: string;
  label: string;
  icon: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-stretch overflow-hidden rounded-xl border border-solid border-input-border bg-input transition-[border-color,box-shadow] duration-160 focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/16">
      <label
        htmlFor={id}
        aria-label={label}
        className="flex flex-[0_0_46px] items-center justify-center bg-accent-soft text-sm text-accent"
      >
        <i className={`fas ${icon}`} />
      </label>
      {children}
    </div>
  );
}

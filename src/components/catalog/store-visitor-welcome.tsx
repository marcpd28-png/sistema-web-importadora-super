"use client";

import { type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import {
  STORE_VISITOR_PROFILE_EVENT,
  STORE_VISITOR_PROFILE_KEY,
  readStoreVisitorProfile,
  saveStoreVisitorProfile,
  type StoreVisitorProfile,
} from "@/lib/store-visitor-profile";
import styles from "./store-visitor-welcome.module.css";

const PROFILED_STORE_PATHS = ["/", "/categoria/", "/producto/", "/p/", "/qr"];
const SERVER_PROFILE_SNAPSHOT = "__server__";

function subscribeToProfile(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(STORE_VISITOR_PROFILE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(STORE_VISITOR_PROFILE_EVENT, callback);
  };
}

function getProfileSnapshot() {
  try {
    return window.localStorage.getItem(STORE_VISITOR_PROFILE_KEY) ?? "";
  } catch {
    return "";
  }
}

function shouldShowOnPath(pathname: string | null) {
  if (!pathname || pathname.startsWith("/admin") || pathname.startsWith("/login") || pathname.startsWith("/acceso") || pathname.startsWith("/cuenta") || pathname.startsWith("/libro-reclamaciones") || pathname.startsWith("/califica-atencion") || pathname.startsWith("/vista-local")) {
    return false;
  }

  return PROFILED_STORE_PATHS.some((path) => path === "/" ? pathname === path : pathname.startsWith(path));
}

export function StoreVisitorWelcome() {
  const pathname = usePathname();
  const firstInputRef = useRef<HTMLInputElement>(null);
  const profileSnapshot = useSyncExternalStore(subscribeToProfile, getProfileSnapshot, () => SERVER_PROFILE_SNAPSHOT);
  const storedProfile = profileSnapshot === SERVER_PROFILE_SNAPSHOT ? null : readStoreVisitorProfile();
  const [temporaryProfile, setTemporaryProfile] = useState<StoreVisitorProfile | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [location, setLocation] = useState("");
  const [error, setError] = useState("");
  const profile = temporaryProfile ?? storedProfile;
  const open = profileSnapshot !== SERVER_PROFILE_SNAPSHOT && shouldShowOnPath(pathname) && !profile;

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => firstInputRef.current?.focus(), 80);

    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  if (!open) return null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedName = name.trim();
    if (normalizedName.length < 2) {
      setError("Escribe tu nombre o un apodo para continuar.");
      firstInputRef.current?.focus();
      return;
    }

    const profile: StoreVisitorProfile = {
      name: normalizedName,
      phone: phone.trim(),
      location: location.trim(),
    };
    setTemporaryProfile(profile);
    saveStoreVisitorProfile(profile);
    setError("");
  }

  return (
    <div className={styles.backdrop} role="presentation">
      <section aria-describedby="store-visitor-copy" aria-labelledby="store-visitor-title" aria-modal="true" className={styles.dialog} role="dialog">
        <header className={styles.header}>
          <p className={styles.eyebrow}>Bienvenido al catálogo</p>
          <h2 className={styles.title} id="store-visitor-title">¿Cómo te llamamos?</h2>
          <p className={styles.copy} id="store-visitor-copy">Déjanos estos datos para agilizar tu consulta y tu pedido.</p>
        </header>
        <form className={styles.form} onSubmit={submit}>
          <label className={styles.field}>
            Nombre o apodo <span aria-hidden="true">*</span>
            <input ref={firstInputRef} autoComplete="name" className={styles.input} maxLength={100} onChange={(event) => { setName(event.target.value); setError(""); }} placeholder="Ej. Juan o Juancito" required value={name} />
          </label>
          <label className={styles.field}>
            Número de contacto <span className={styles.hint}>Opcional</span>
            <input autoComplete="tel" className={styles.input} inputMode="tel" maxLength={30} onChange={(event) => setPhone(event.target.value)} placeholder="Ej. 987 654 321" type="tel" value={phone} />
          </label>
          <label className={styles.field}>
            Distrito o provincia <span className={styles.hint}>Opcional</span>
            <input autoComplete="address-level2" className={styles.input} maxLength={100} onChange={(event) => setLocation(event.target.value)} placeholder="Ej. Los Olivos o Arequipa" value={location} />
          </label>
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          <button className={styles.submit} type="submit">Continuar al catálogo</button>
          <p className={styles.privacy}>Guardaremos estos datos en este navegador para facilitar tu próxima visita.</p>
        </form>
      </section>
    </div>
  );
}

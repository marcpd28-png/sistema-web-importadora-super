import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { FacebookCommentsInbox } from "@/components/admin/messages/FacebookCommentsInbox";
import { MessagesSidebar } from "@/components/admin/messages/layout/MessagesSidebar";
import "@/app/admin/mensajes/messages.css";
import "@/app/admin/mensajes/messages-compact.css";
import styles from "@/components/admin/messages/FacebookCommentsInbox.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Vista local · Comentarios de Facebook", robots: { index: false, follow: false } };

export default async function LocalCommentsPreview() {
  // Standalone design review: no admin-auth bypass, no customer data, no provider calls.
  const host = (await headers()).get("host") ?? "";
  if (process.env.NODE_ENV !== "development" || !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) notFound();
  return <main className={styles.preview}>
    <div className={styles.previewBrand}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo-azul.png" alt="Importaciones Super" />
      <span>Tu equipo, más cerca de tus clientes.</span>
      <span className={styles.previewLabel}>VISTA LOCAL</span>
    </div>
    <div className="messages-app-shell">
      <MessagesSidebar />
      <div className="messages-app-content"><FacebookCommentsInbox /></div>
    </div>
  </main>;
}

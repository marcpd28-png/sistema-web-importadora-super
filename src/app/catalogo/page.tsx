import type { Metadata } from "next";
import { AssistantStorefront, assistantViewport } from "@/components/catalog/assistant-storefront";

export const dynamic = "force-dynamic";
export const viewport = assistantViewport;

const title = "Catálogo por categorías";
const description = "Explora productos, consulta precios por unidad y al por mayor y arma tu pedido con Importaciones Super.";
export const metadata: Metadata = {
  manifest: "/asistente.webmanifest",
  appleWebApp: { capable: true, title: "Chat Super" },
  icons: { apple: "/icon.png" },
  title,
  description,
  alternates: { canonical: "/catalogo" },
  openGraph: {
    title: title + " | Importaciones Super",
    description,
    url: "/catalogo",
    siteName: "Importaciones Super",
    locale: "es_PE",
    type: "website",
    images: [{ url: "/icon.png", alt: "Importaciones Super" }],
  },
  twitter: { card: "summary", title, description, images: ["/icon.png"] },
};

export default function CatalogPage() {
  return <AssistantStorefront initialCatalog />;
}

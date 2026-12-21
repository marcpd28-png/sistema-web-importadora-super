"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { ErpEditorialStatus } from "./erp-editorial-status";
import type { EditorialWriteSummary } from "@/lib/facturador/editorial-write";
import {
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  Plus,
  Trash2,
  Save,
  QrCode,
  Play,
  FileText,
  Upload,
  CheckCircle,
  ExternalLink,
  Info,
  Bot,
  Globe2,
  ShieldCheck,
  AlertTriangle,
  Sparkles,
  LoaderCircle
} from "lucide-react";
import { parseYouTubeUrl } from "@/lib/youtube";

type ProductWithFichaDetails = {
  id: string;
  name: string;
  code: string;
  externalId?: string | null;
  erpEditorialWrites?: EditorialWriteSummary[];
  unitPrice: number | string | { toString(): string };
  wholesalePrice: number | string | { toString(): string } | null;
  wholesaleMinQty: number;
  imageUrl: string | null;
  slug: string;
  digitalProfile: {
    status: string;
    descriptionShort: string | null;
    descriptionFull: string | null;
  } | null;
  specifications: { id: string; name: string; value: string; sortOrder: number }[];
  variants: ProductVariantItem[];
  videos: { id: string; title: string; url: string; provider: string; videoId: string; thumbnailUrl: string | null; sortOrder: number }[];
  documents: { id: string; title: string; url: string; type: string; sortOrder: number }[];
  qr: { destUrl: string; imageUrl: string | null } | null;
  researchRuns: {
    id: string;
    requestId: string;
    status: string;
    confidence: number | null;
    identifiedBrand: string | null;
    identifiedModel: string | null;
    result: unknown;
    errorCode: string | null;
    errorMessage: string | null;
    createdAt: Date | string;
    sources: ResearchSource[];
  }[];
};

type ProductVariantItem = {
  id: string;
  name: string;
  hexColor: string | null;
  imageUrl: string | null;
  sku: string | null;
  isAvailable: boolean;
  sortOrder: number;
};

type ResearchSource = {
  url: string;
  title: string | null;
  domain: string | null;
  sourceType: string;
  isOfficial: boolean;
};

type ResearchProposal = {
  identified: boolean;
  brand: string | null;
  model: string | null;
  confidence: number;
  descriptionShort: string;
  descriptionFull: string;
  specifications: { name: string; value: string }[];
  variants: { name: string; hexColor: string | null; sku: string | null }[];
  videos: { title: string; url: string }[];
  documents: { title: string; url: string; type: string }[];
  warnings: string[];
  officialSourceUrls: string[];
};

function parseResearchProposal(value: unknown): ResearchProposal | null {
  if (!value || typeof value !== "object") return null;
  const proposal = value as Partial<ResearchProposal>;
  if (
    typeof proposal.identified !== "boolean" ||
    typeof proposal.descriptionShort !== "string" ||
    typeof proposal.descriptionFull !== "string" ||
    typeof proposal.confidence !== "number" ||
    !Array.isArray(proposal.specifications) ||
    !Array.isArray(proposal.variants) ||
    !Array.isArray(proposal.videos) ||
    !Array.isArray(proposal.documents) ||
    !Array.isArray(proposal.warnings) ||
    !Array.isArray(proposal.officialSourceUrls)
  ) {
    return null;
  }
  return proposal as ResearchProposal;
}

type FichaEditorWorkspaceProps = {
  photoTranscripts?: import("@/lib/catalog-photo-text").PhotoTranscript[];
  product: ProductWithFichaDetails;
  status?: string;
};

export function FichaEditorWorkspace({ product, status, photoTranscripts = [] }: FichaEditorWorkspaceProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [erpWrites, setErpWrites] = useState(product.erpEditorialWrites ?? []);
  const [saveMessage, setSaveMessage] = useState("");
  const uncertainRequestId = useRef<string | null>(null);
  const erpBlocked = erpWrites.some((write) => ["PREPARING", "SENDING", "UNCERTAIN"].includes(write.status));
  function updateErpWrites(writes: EditorialWriteSummary[]) {
    if (writes.some((write) => write.id === uncertainRequestId.current && !["PREPARING", "SENDING", "UNCERTAIN"].includes(write.status))) {
      uncertainRequestId.current = null;
    }
    setErpWrites(writes);
  }

  // Accordion active sections
  const [activeTab, setActiveTab] = useState<"general" | "specs" | "variants" | "videos" | "docs" | null>("general");

  // Real-time states
  const [descriptionShort, setDescriptionShort] = useState(product.digitalProfile?.descriptionShort || "");
  const [descriptionFull, setDescriptionFull] = useState(product.digitalProfile?.descriptionFull || "");
  const [profileStatus, setProfileStatus] = useState(product.digitalProfile?.status || "BORRADOR");

  const [specifications, setSpecifications] = useState(product.specifications);
  const [variants, setVariants] = useState(product.variants);
  const [videos, setVideos] = useState(product.videos);
  const [documents, setDocuments] = useState(product.documents);
  const latestResearch = product.researchRuns[0] ?? null;
  const [researchProposal, setResearchProposal] = useState<ResearchProposal | null>(() =>
    parseResearchProposal(latestResearch?.result),
  );
  const [researchSources, setResearchSources] = useState<ResearchSource[]>(latestResearch?.sources ?? []);
  const [researchRequestId, setResearchRequestId] = useState(latestResearch?.requestId ?? "");
  const [researchError, setResearchError] = useState(latestResearch?.errorMessage ?? "");
  const [isResearching, setIsResearching] = useState(false);
  const [proposalApplied, setProposalApplied] = useState(false);

  // File uploading flags
  const [uploadingVariantId, setUploadingVariantId] = useState<string | null>(null);
  const [uploadingDocId, setUploadingDocId] = useState<string | null>(null);

  // Preview interactive state
  const [selectedPreviewColorIndex, setSelectedPreviewColorIndex] = useState(0);
  const [previewVideoPlaying, setPreviewVideoPlaying] = useState<string | null>(null);

  // Helpers for Lists
  function addSpecification() {
    setSpecifications((prev) => [
      ...prev,
      {
        id: `new-${Date.now()}`,
        name: "",
        value: "",
        sortOrder: prev.length,
      },
    ]);
  }

  function updateSpecification(index: number, key: "name" | "value", val: string) {
    setSpecifications((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [key]: val } : item))
    );
  }

  function moveSpecification(index: number, direction: "up" | "down") {
    if (direction === "up" && index === 0) return;
    if (direction === "down" && index === specifications.length - 1) return;

    const nextIdx = direction === "up" ? index - 1 : index + 1;
    const nextList = [...specifications];
    const temp = nextList[index];
    nextList[index] = nextList[nextIdx];
    nextList[nextIdx] = temp;

    // re-sortOrder
    setSpecifications(nextList.map((item, idx) => ({ ...item, sortOrder: idx })));
  }

  function removeSpecification(index: number) {
    setSpecifications((prev) => prev.filter((_, idx) => idx !== index));
  }

  // Variants helpers
  function addVariant() {
    setVariants((prev) => [
      ...prev,
      {
        id: `new-${Date.now()}`,
        name: "",
        hexColor: "#2320DA",
        imageUrl: "",
        sku: `${product.code}-${prev.length + 1}`,
        isAvailable: true,
        sortOrder: prev.length,
      },
    ]);
  }

  function updateVariant<Key extends keyof ProductVariantItem>(
    index: number,
    key: Key,
    val: ProductVariantItem[Key],
  ) {
    setVariants((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [key]: val } : item))
    );
  }

  async function handleVariantImageUpload(index: number, file: File) {
    const id = variants[index].id;
    setUploadingVariantId(id);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/admin/uploads", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) throw new Error("Upload failed");
      const data = await res.json();
      updateVariant(index, "imageUrl", data.url);
    } catch (error) {
      console.error(error);
      alert("Error al cargar la imagen de la variante.");
    } finally {
      setUploadingVariantId(null);
    }
  }

  function moveVariant(index: number, direction: "up" | "down") {
    if (direction === "up" && index === 0) return;
    if (direction === "down" && index === variants.length - 1) return;

    const nextIdx = direction === "up" ? index - 1 : index + 1;
    const nextList = [...variants];
    const temp = nextList[index];
    nextList[index] = nextList[nextIdx];
    nextList[nextIdx] = temp;

    setVariants(nextList.map((item, idx) => ({ ...item, sortOrder: idx })));
  }

  function removeVariant(index: number) {
    setVariants((prev) => prev.filter((_, idx) => idx !== index));
  }

  // Videos helpers
  function addVideo() {
    setVideos((prev) => [
      ...prev,
      {
        id: `new-${Date.now()}`,
        title: "",
        url: "",
        provider: "YOUTUBE",
        videoId: "",
        thumbnailUrl: null,
        sortOrder: prev.length,
      },
    ]);
  }

  function updateVideo(index: number, url: string) {
    const parsed = parseYouTubeUrl(url);
    if (parsed) {
      setVideos((prev) =>
        prev.map((item, idx) =>
          idx === index
            ? {
                ...item,
                url,
                provider: parsed.provider,
                videoId: parsed.videoId,
                thumbnailUrl: parsed.thumbnailUrl,
              }
            : item
        )
      );
    } else {
      setVideos((prev) =>
        prev.map((item, idx) =>
          idx === index
            ? {
                ...item,
                url,
                videoId: "",
                thumbnailUrl: null,
              }
            : item
        )
      );
    }
  }

  function updateVideoTitle(index: number, title: string) {
    setVideos((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, title } : item))
    );
  }

  function moveVideo(index: number, direction: "up" | "down") {
    if (direction === "up" && index === 0) return;
    if (direction === "down" && index === videos.length - 1) return;

    const nextIdx = direction === "up" ? index - 1 : index + 1;
    const nextList = [...videos];
    const temp = nextList[index];
    nextList[index] = nextList[nextIdx];
    nextList[nextIdx] = temp;

    setVideos(nextList.map((item, idx) => ({ ...item, sortOrder: idx })));
  }

  function removeVideo(index: number) {
    setVideos((prev) => prev.filter((_, idx) => idx !== index));
  }

  // Documents helpers
  function addDocument() {
    setDocuments((prev) => [
      ...prev,
      {
        id: `new-${Date.now()}`,
        title: "",
        url: "",
        type: "PDF",
        sortOrder: prev.length,
      },
    ]);
  }

  function updateDocument(index: number, key: string, val: string) {
    setDocuments((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [key]: val } : item))
    );
  }

  async function handleDocUpload(index: number, file: File) {
    const id = documents[index].id;
    setUploadingDocId(id);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("folder", "documents");
      const res = await fetch("/api/admin/uploads", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) throw new Error("Upload failed");
      const data = await res.json();
      updateDocument(index, "url", data.url);
      if (!documents[index].title) {
        updateDocument(index, "title", file.name.replace(/\.[^/.]+$/, ""));
      }
    } catch (error) {
      console.error(error);
      alert("Error al cargar el archivo de documento.");
    } finally {
      setUploadingDocId(null);
    }
  }

  function moveDocument(index: number, direction: "up" | "down") {
    if (direction === "up" && index === 0) return;
    if (direction === "down" && index === documents.length - 1) return;

    const nextIdx = direction === "up" ? index - 1 : index + 1;
    const nextList = [...documents];
    const temp = nextList[index];
    nextList[index] = nextList[nextIdx];
    nextList[nextIdx] = temp;

    setDocuments(nextList.map((item, idx) => ({ ...item, sortOrder: idx })));
  }

  function removeDocument(index: number) {
    setDocuments((prev) => prev.filter((_, idx) => idx !== index));
  }

  async function handleResearch() {
    setIsResearching(true);
    setResearchError("");
    setProposalApplied(false);
    try {
      const response = await fetch(`/api/admin/fichas/${product.id}/research`, { method: "POST" });
      const payload = (await response.json()) as {
        ok?: boolean;
        message?: string;
        requestId?: string;
        run?: { requestId: string; result: unknown; sources: ResearchSource[] };
      };

      if (!response.ok || !payload.run) {
        setResearchRequestId(payload.requestId ?? "");
        throw new Error(payload.message || "No se pudo investigar este producto.");
      }

      const proposal = parseResearchProposal(payload.run.result);
      if (!proposal) throw new Error("La propuesta recibida no tiene un formato válido.");

      setResearchProposal(proposal);
      setResearchSources(payload.run.sources ?? []);
      setResearchRequestId(payload.run.requestId);
    } catch (error) {
      setResearchError(error instanceof Error ? error.message : "No se pudo investigar este producto.");
    } finally {
      setIsResearching(false);
    }
  }

  function applyResearchProposal() {
    if (!researchProposal) return;

    setDescriptionShort(researchProposal.descriptionShort);
    setDescriptionFull(researchProposal.descriptionFull);
    setSpecifications(
      researchProposal.specifications.map((specification, index) => ({
        id: `research-spec-${Date.now()}-${index}`,
        ...specification,
        sortOrder: index,
      })),
    );
    setVariants(
      researchProposal.variants.map((variant, index) => ({
        id: `research-variant-${Date.now()}-${index}`,
        ...variant,
        imageUrl: null,
        isAvailable: true,
        sortOrder: index,
      })),
    );
    setVideos(
      researchProposal.videos.flatMap((video, index) => {
        const parsed = parseYouTubeUrl(video.url);
        return parsed
          ? [{ id: `research-video-${Date.now()}-${index}`, title: video.title, url: video.url, ...parsed, sortOrder: index }]
          : [];
      }),
    );
    setDocuments(
      researchProposal.documents.map((document, index) => ({
        id: `research-document-${Date.now()}-${index}`,
        ...document,
        sortOrder: index,
      })),
    );
    setProfileStatus("BORRADOR");
    setActiveTab("general");
    setProposalApplied(true);
  }

  // Save changes action handler
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const sendToErp = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "erp";
    startTransition(async () => {
      let savedLocally = false;
      setSaveMessage("");
      try {
        const formData = new FormData();
        formData.append("productId", product.id);
        formData.append("descriptionShort", descriptionShort);
        formData.append("descriptionFull", descriptionFull);
        formData.append("status", profileStatus);
        formData.append("specifications", JSON.stringify(specifications));
        formData.append("variants", JSON.stringify(variants));
        formData.append("videos", JSON.stringify(videos));
        formData.append("documents", JSON.stringify(documents));

        const res = await fetch("/api/admin/fichas/save", {
          method: "POST",
          body: formData,
        });

        if (!res.ok) {
          throw new Error("Save failed");
        }
        savedLocally = true;
        const saved = await res.json();
        if (sendToErp) {
          // Keep this id after a lost browser response, so a subsequent click
          // cannot unknowingly repeat the same external write.
          const requestId = uncertainRequestId.current ?? crypto.randomUUID();
          uncertainRequestId.current = requestId;
          const response = await fetch(`/api/admin/fichas/${product.id}/erp`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "send", requestId, expectedProfileUpdatedAt: saved.profile.updatedAt }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.message || "No se pudo enviar la ficha al ERP.");
          uncertainRequestId.current = null;
          setErpWrites((previous) => [result.write, ...previous.filter((write) => write.id !== result.write.id)].slice(0, 5));
          setSaveMessage(`Ficha guardada en la web. ${result.write.message}`);
        } else {
          setSaveMessage("Ficha guardada en la web.");
        }
        router.refresh();
      } catch (error) {
        setSaveMessage(savedLocally
          ? `La ficha quedó guardada en la web. ${error instanceof Error ? error.message : "No se pudo confirmar el envío al ERP."} Consulta el estado antes de volver a enviar.`
          : "No se pudo guardar la ficha. No se enviaron cambios al ERP.");
      }
    });
  }

  // QR trigger
  async function handleGenerateQr() {
    startTransition(async () => {
      try {
        const formData = new FormData();
        formData.append("productId", product.id);
        const res = await fetch("/api/admin/fichas/generate-qr", {
          method: "POST",
          body: formData,
        });
        if (!res.ok) throw new Error("QR Generation failed");
        router.push(`/admin/fichas/${product.id}?status=qr_generated`);
        router.refresh();
      } catch (error) {
        console.error(error);
        alert("Error al generar el QR.");
      }
    });
  }

  // Preview properties
  const activePreviewVariant = variants[selectedPreviewColorIndex] || null;
  const previewImage = activePreviewVariant?.imageUrl || product.imageUrl;

  return (
    <div className="admin-workspace stack-md" style={{ padding: "10px 0" }}>
      {/* Breadcrumb */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
        <Link
          href="/admin/fichas"
          className="button button-neutral"
          style={{ display: "flex", alignItems: "center", gap: "6px", textDecoration: "none" }}
        >
          <ChevronLeft size={16} />
          Volver a la lista
        </Link>

        <div style={{ display: "flex", gap: "10px" }}>
          {product.qr ? (
            <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "13px", color: "#475569" }}>
              <span className="badge badge-success" style={{ background: "#dcfce7", color: "#15803d", padding: "4px 8px", borderRadius: "9999px" }}>QR Generado</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleGenerateQr}
              disabled={isPending}
              className="button button-neutral"
              style={{ display: "flex", alignItems: "center", gap: "6px" }}
            >
              <QrCode size={16} />
              Generar QR
            </button>
          )}
          {profileStatus === "PUBLICADA" && (
            <a
              href={`/p/${product.slug}`}
              target="_blank"
              rel="noopener noreferrer"
              className="button button-neutral"
              style={{ display: "flex", alignItems: "center", gap: "6px", textDecoration: "none" }}
            >
              Ver Ficha Pública
              <ExternalLink size={16} />
            </a>
          )}
        </div>
      </div>

      {status === "updated" && (
        <div style={{ display: "flex", alignItems: "center", gap: "8px", background: "#dcfce7", color: "#15803d", padding: "12px 16px", borderRadius: "8px", fontSize: "14px", fontWeight: "600" }}>
          <CheckCircle size={18} />
          Los cambios en la ficha digital han sido guardados correctamente.
        </div>
      )}

      {status === "qr_generated" && (
        <div style={{ display: "flex", alignItems: "center", gap: "8px", background: "#dcfce7", color: "#15803d", padding: "12px 16px", borderRadius: "8px", fontSize: "14px", fontWeight: "600" }}>
          <CheckCircle size={18} />
          Código QR único generado exitosamente.
        </div>
      )}

      {/* Title & SKU */}
      <header className="stack-xxs">
        <h1 style={{ margin: 0, fontSize: "24px" }}>Editar Ficha Digital: {product.name}</h1>
        <p className="muted" style={{ margin: 0 }}>SKU Base: {product.code}</p>
      </header>

      {/* Main Split-Screen Container */}
      <div className="admin-ficha-editor-grid">
        
        {/* Left Form Panel */}
        <form onSubmit={handleSubmit} className="stack-md">
          <section className="panel stack-sm" style={{ border: "1px solid #c7d2fe", background: "linear-gradient(135deg, #eef2ff 0%, #ffffff 72%)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: "16px", alignItems: "flex-start", flexWrap: "wrap" }}>
              <div style={{ display: "flex", gap: "10px", alignItems: "flex-start", flex: "1 1 340px" }}>
                <span style={{ width: "36px", height: "36px", borderRadius: "10px", display: "grid", placeItems: "center", background: "#2320DA", color: "white" }}>
                  <Bot size={20} />
                </span>
                <div>
                  <h2 style={{ fontSize: "16px", margin: 0 }}>Agente de investigación de producto</h2>
                  <p style={{ color: "#475569", fontSize: "13px", margin: "4px 0 0", lineHeight: 1.5 }}>
                    Busca el modelo exacto, contrasta fuentes y prepara una propuesta. Nada se publica ni se guarda hasta que la revises.
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="button button-primary"
                disabled={isResearching || isPending}
                onClick={handleResearch}
                style={{ display: "flex", alignItems: "center", gap: "7px", background: "#2320DA", color: "white" }}
              >
                {isResearching ? <LoaderCircle size={17} className="spin" /> : <Sparkles size={17} />}
                {isResearching ? "Investigando..." : "Investigar producto"}
              </button>
            </div>

            {researchError ? (
              <div style={{ display: "flex", gap: "8px", padding: "10px 12px", borderRadius: "8px", background: "#fff7ed", color: "#9a3412", fontSize: "13px" }}>
                <AlertTriangle size={17} style={{ flexShrink: 0 }} />
                <span>{researchError}{researchRequestId ? ` Referencia: ${researchRequestId}` : ""}</span>
              </div>
            ) : null}

            {researchProposal ? (
              <div className="stack-sm" style={{ paddingTop: "4px" }}>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                  <span className="badge badge-success" style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                    <ShieldCheck size={14} /> Confianza {Math.round(researchProposal.confidence * 100)}%
                  </span>
                  <strong style={{ fontSize: "14px" }}>
                    {[researchProposal.brand, researchProposal.model].filter(Boolean).join(" ") || "Modelo no identificado"}
                  </strong>
                </div>

                {researchProposal.warnings.length ? (
                  <ul style={{ margin: 0, paddingLeft: "20px", color: "#9a3412", fontSize: "12px" }}>
                    {researchProposal.warnings.map((warning, index) => <li key={`${warning}-${index}`}>{warning}</li>)}
                  </ul>
                ) : null}

                <div>
                  <p style={{ margin: "0 0 6px", fontSize: "12px", fontWeight: 700, color: "#475569" }}>
                    Fuentes verificadas ({researchSources.length})
                  </p>
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    {researchSources.slice(0, 8).map((source, index) => (
                      <a
                        key={`${source.url}-${index}`}
                        href={source.url}
                        target="_blank"
                        rel="noreferrer"
                        style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "11px", color: "#3730a3", textDecoration: "none", border: "1px solid #c7d2fe", borderRadius: "999px", padding: "4px 8px", background: "white" }}
                      >
                        <Globe2 size={12} /> {source.domain || "Fuente"}{source.isOfficial ? " · oficial" : ""}
                      </a>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={applyResearchProposal}
                  className="button button-neutral"
                  disabled={!researchProposal.identified}
                  style={{ alignSelf: "flex-start" }}
                >
                  Aplicar propuesta al formulario
                </button>
                {proposalApplied ? (
                  <p style={{ margin: 0, color: "#15803d", fontSize: "12px", fontWeight: 600 }}>
                    Propuesta aplicada como borrador. Revisa los campos y pulsa “Guardar Cambios de Ficha”.
                  </p>
                ) : null}
              </div>
            ) : null}
          </section>
          
          {/* Section Accordions */}
          <div className="stack-sm">
            
            {/* Accordion 1: General Info */}
            <div className="panel" style={{ padding: 0, overflow: "hidden", borderRadius: "10px" }}>
              <button
                type="button"
                onClick={() => setActiveTab(activeTab === "general" ? null : "general")}
                style={{ width: "100%", padding: "16px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", background: "#f8fafc", border: "none", borderBottom: "1px solid #e2e8f0", cursor: "pointer", fontWeight: "bold", fontSize: "15px", color: "#0f172a" }}
              >
                <span>1. Información General y Estado</span>
                <ChevronDown size={18} style={{ transform: activeTab === "general" ? "rotate(180deg)" : "none", transition: "transform 0.2s" }} />
              </button>
              {activeTab === "general" && (
                <div style={{ padding: "20px" }} className="stack-md">
                  <div className="stack-xs">
                    <label style={{ fontSize: "13px", fontWeight: "600" }}>Descripción Comercial Corta</label>
                    <textarea
                      value={descriptionShort}
                      onChange={(e) => setDescriptionShort(e.target.value)}
                      placeholder="Breve frase llamativa o gancho comercial..."
                      rows={2}
                      maxLength={180}
                      style={{ padding: "10px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                    />
                    <p style={{ fontSize: "11px", color: "#64748b" }}>Máximo 180 caracteres. Aparece debajo del título principal.</p>
                  </div>

                  <div className="stack-xs">
                    <label style={{ fontSize: "13px", fontWeight: "600" }}>Descripción Comercial Completa (HTML o texto enriquecido)</label>
                    <textarea
                      value={descriptionFull}
                      onChange={(e) => setDescriptionFull(e.target.value)}
                      placeholder="Escribe detalles adicionales del producto, características especiales, etc..."
                      rows={6}
                      style={{ padding: "10px", borderRadius: "6px", border: "1px solid #cbd5e1", fontFamily: "monospace", fontSize: "13px" }}
                    />
                  </div>

                  <div className="stack-xs">
                    <label style={{ fontSize: "13px", fontWeight: "600" }}>Estado de publicación de la ficha</label>
                    <div style={{ display: "flex", gap: "16px", marginTop: "4px" }}>
                      <label style={{ display: "flex", alignItems: "center", gap: "6px", cursor: "pointer", fontSize: "14px" }}>
                        <input
                          type="radio"
                          name="profileStatus"
                          value="BORRADOR"
                          checked={profileStatus === "BORRADOR"}
                          onChange={() => setProfileStatus("BORRADOR")}
                        />
                        Borrador (Solo visible para administradores)
                      </label>
                      <label style={{ display: "flex", alignItems: "center", gap: "6px", cursor: "pointer", fontSize: "14px" }}>
                        <input
                          type="radio"
                          name="profileStatus"
                          value="PUBLICADA"
                          checked={profileStatus === "PUBLICADA"}
                          onChange={() => setProfileStatus("PUBLICADA")}
                        />
                        Publicada (Visible públicamente vía escaneo QR)
                      </label>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Accordion 2: Specifications */}
            <div className="panel" style={{ padding: 0, overflow: "hidden", borderRadius: "10px" }}>
              <button
                type="button"
                onClick={() => setActiveTab(activeTab === "specs" ? null : "specs")}
                style={{ width: "100%", padding: "16px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", background: "#f8fafc", border: "none", borderBottom: "1px solid #e2e8f0", cursor: "pointer", fontWeight: "bold", fontSize: "15px", color: "#0f172a" }}
              >
                <span>2. Especificaciones Técnicas ({specifications.length})</span>
                <ChevronDown size={18} style={{ transform: activeTab === "specs" ? "rotate(180deg)" : "none", transition: "transform 0.2s" }} />
              </button>
              {activeTab === "specs" && (
                <div style={{ padding: "20px" }} className="stack-md">
                  <p style={{ fontSize: "13px", color: "#64748b" }}>Agrega especificaciones del producto. El orden establecido aquí será el mismo que verá el cliente.</p>

                  {photoTranscripts.map((photo, i) => (
                    <details key={photo.url ?? photo.hash} style={{ background: "#f1f6fc", borderRadius: 10, padding: "12px 16px", color: "#1e3a5f" }}>
                      <summary style={{ cursor: "pointer", fontWeight: 650 }}>Foto {i + 1} · {photo.heading ? "Texto de Características" : "Texto detectado sin encabezado"}{!photo.current && " · Foto anterior"}</summary>
                      <p>Lectura automática para cotejar con la imagen. Puede contener errores. Superbot usa los campos publicados de la ficha.</p>
                      {photo.current && photo.url && <a href={photo.url} target="_blank" rel="noopener noreferrer">Abrir imagen original</a>}
                      {photo.note && <p style={{color: "#854d0e"}}>{photo.note}</p>}
                      <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{photo.text || "Sin texto legible en esta imagen."}</p>
                      {photo.alternatives.length > 0 && <details>
                        <summary style={{cursor:"pointer"}}>Comparar otras lecturas de la foto</summary>
                        {photo.alternatives.map((v, n) => <p key={n} style={{ whiteSpace: "pre-wrap", overflowWrap:"anywhere", borderTop:"1px solid #cbd5e1", paddingTop:8 }}>{v}</p>)}
                      </details>}
                    </details>
                  ))}
                  <div className="stack-sm">
                    {specifications.map((spec, index) => (
                      <div key={spec.id} style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                        <input
                          type="text"
                          value={spec.name}
                          placeholder="Característica (ej: Potencia)"
                          onChange={(e) => updateSpecification(index, "name", e.target.value)}
                          style={{ flex: 1, padding: "8px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                        />
                        <input
                          type="text"
                          value={spec.value}
                          placeholder="Valor (ej: 30W RMS)"
                          onChange={(e) => updateSpecification(index, "value", e.target.value)}
                          style={{ flex: 1, padding: "8px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                        />
                        <div style={{ display: "flex", gap: "2px" }}>
                          <button
                            type="button"
                            onClick={() => moveSpecification(index, "up")}
                            disabled={index === 0}
                            style={{ padding: "6px", background: "none", border: "none", cursor: "pointer" }}
                          >
                            <ChevronUp size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveSpecification(index, "down")}
                            disabled={index === specifications.length - 1}
                            style={{ padding: "6px", background: "none", border: "none", cursor: "pointer" }}
                          >
                            <ChevronDown size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeSpecification(index)}
                            style={{ padding: "6px", color: "#ef4444", background: "none", border: "none", cursor: "pointer" }}
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={addSpecification}
                    className="button button-sm button-neutral"
                    style={{ alignSelf: "flex-start", display: "flex", alignItems: "center", gap: "6px" }}
                  >
                    <Plus size={16} />
                    Agregar Característica
                  </button>
                </div>
              )}
            </div>

            {/* Accordion 3: Variants / Colors */}
            <div className="panel" style={{ padding: 0, overflow: "hidden", borderRadius: "10px" }}>
              <button
                type="button"
                onClick={() => setActiveTab(activeTab === "variants" ? null : "variants")}
                style={{ width: "100%", padding: "16px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", background: "#f8fafc", border: "none", borderBottom: "1px solid #e2e8f0", cursor: "pointer", fontWeight: "bold", fontSize: "15px", color: "#0f172a" }}
              >
                <span>3. Variantes y Colores ({variants.length})</span>
                <ChevronDown size={18} style={{ transform: activeTab === "variants" ? "rotate(180deg)" : "none", transition: "transform 0.2s" }} />
              </button>
              {activeTab === "variants" && (
                <div style={{ padding: "20px" }} className="stack-md">
                  <p style={{ fontSize: "13px", color: "#64748b" }}>Configura colores o versiones del producto. Sube imágenes específicas por variante.</p>

                  <div className="stack-md">
                    {variants.map((v, index) => (
                      <div key={v.id} className="panel" style={{ border: "1px solid #e2e8f0", padding: "14px", borderRadius: "8px" }}>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: "10px", alignItems: "center", marginBottom: "10px" }}>
                          <input
                            type="text"
                            value={v.name}
                            placeholder="Nombre (ej: Azul Zafiro)"
                            onChange={(e) => updateVariant(index, "name", e.target.value)}
                            style={{ padding: "8px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                          />
                          <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                            <input
                              type="color"
                              value={v.hexColor || "#2320DA"}
                              onChange={(e) => updateVariant(index, "hexColor", e.target.value)}
                              style={{ width: "40px", height: "36px", padding: "2px", border: "1px solid #cbd5e1", borderRadius: "6px", cursor: "pointer" }}
                            />
                            <input
                              type="text"
                              value={v.hexColor || ""}
                              placeholder="#HEX"
                              onChange={(e) => updateVariant(index, "hexColor", e.target.value)}
                              style={{ flex: 1, padding: "8px", borderRadius: "6px", border: "1px solid #cbd5e1", fontSize: "13px" }}
                            />
                          </div>
                          <div style={{ display: "flex", gap: "2px" }}>
                            <button
                              type="button"
                              onClick={() => moveVariant(index, "up")}
                              disabled={index === 0}
                              style={{ padding: "6px", background: "none", border: "none" }}
                            >
                              <ChevronUp size={16} />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveVariant(index, "down")}
                              disabled={index === variants.length - 1}
                              style={{ padding: "6px", background: "none", border: "none" }}
                            >
                              <ChevronDown size={16} />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeVariant(index)}
                              style={{ padding: "6px", color: "#ef4444", background: "none", border: "none" }}
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
                        </div>

                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", alignItems: "center" }}>
                          <input
                            type="text"
                            value={v.sku || ""}
                            placeholder="SKU variante (opcional)"
                            onChange={(e) => updateVariant(index, "sku", e.target.value)}
                            style={{ padding: "8px", borderRadius: "6px", border: "1px solid #cbd5e1", fontSize: "13px" }}
                          />
                          <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                            <input
                              type="text"
                              value={v.imageUrl || ""}
                              placeholder="URL Imagen"
                              onChange={(e) => updateVariant(index, "imageUrl", e.target.value)}
                              style={{ flex: 1, padding: "8px", borderRadius: "6px", border: "1px solid #cbd5e1", fontSize: "13px" }}
                            />
                            <label style={{ cursor: "pointer", padding: "8px", background: "#f1f5f9", borderRadius: "6px", border: "1px solid #cbd5e1" }}>
                              <Upload size={14} />
                              <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => e.target.files?.[0] && handleVariantImageUpload(index, e.target.files[0])}
                                style={{ display: "none" }}
                              />
                            </label>
                          </div>
                        </div>
                        {uploadingVariantId === v.id && (
                          <p style={{ fontSize: "11px", color: "#2320DA", margin: "6px 0 0" }}>Cargando imagen al servidor...</p>
                        )}
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={addVariant}
                    className="button button-sm button-neutral"
                    style={{ alignSelf: "flex-start", display: "flex", alignItems: "center", gap: "6px" }}
                  >
                    <Plus size={16} />
                    Agregar Variante / Color
                  </button>
                </div>
              )}
            </div>

            {/* Accordion 4: Videos */}
            <div className="panel" style={{ padding: 0, overflow: "hidden", borderRadius: "10px" }}>
              <button
                type="button"
                onClick={() => setActiveTab(activeTab === "videos" ? null : "videos")}
                style={{ width: "100%", padding: "16px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", background: "#f8fafc", border: "none", borderBottom: "1px solid #e2e8f0", cursor: "pointer", fontWeight: "bold", fontSize: "15px", color: "#0f172a" }}
              >
                <span>4. Videos e Instructivos ({videos.length})</span>
                <ChevronDown size={18} style={{ transform: activeTab === "videos" ? "rotate(180deg)" : "none", transition: "transform 0.2s" }} />
              </button>
              {activeTab === "videos" && (
                <div style={{ padding: "20px" }} className="stack-md">
                  <p style={{ fontSize: "13px", color: "#64748b" }}>Ingresa enlaces de YouTube o YouTube Shorts. Se detectarán automáticamente los IDs de video para miniaturas.</p>

                  <div className="stack-sm">
                    {videos.map((vid, index) => (
                      <div key={vid.id} style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                        <div style={{ flex: 1, display: "grid", gridTemplateColumns: "1fr 1.5fr", gap: "8px" }}>
                          <input
                            type="text"
                            value={vid.title}
                            placeholder="Título del video (ej: Unboxing)"
                            onChange={(e) => updateVideoTitle(index, e.target.value)}
                            style={{ padding: "8px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                          />
                          <input
                            type="text"
                            value={vid.url}
                            placeholder="Enlace de YouTube..."
                            onChange={(e) => updateVideo(index, e.target.value)}
                            style={{ padding: "8px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                          />
                        </div>
                        <div style={{ display: "flex", gap: "2px" }}>
                          <button
                            type="button"
                            onClick={() => moveVideo(index, "up")}
                            disabled={index === 0}
                            style={{ padding: "6px", background: "none", border: "none" }}
                          >
                            <ChevronUp size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveVideo(index, "down")}
                            disabled={index === videos.length - 1}
                            style={{ padding: "6px", background: "none", border: "none" }}
                          >
                            <ChevronDown size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeVideo(index)}
                            style={{ padding: "6px", color: "#ef4444", background: "none", border: "none" }}
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={addVideo}
                    className="button button-sm button-neutral"
                    style={{ alignSelf: "flex-start", display: "flex", alignItems: "center", gap: "6px" }}
                  >
                    <Plus size={16} />
                    Agregar Video
                  </button>
                </div>
              )}
            </div>

            {/* Accordion 5: Documents */}
            <div className="panel" style={{ padding: 0, overflow: "hidden", borderRadius: "10px" }}>
              <button
                type="button"
                onClick={() => setActiveTab(activeTab === "docs" ? null : "docs")}
                style={{ width: "100%", padding: "16px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", background: "#f8fafc", border: "none", borderBottom: "1px solid #e2e8f0", cursor: "pointer", fontWeight: "bold", fontSize: "15px", color: "#0f172a" }}
              >
                <span>5. Manuales y Documentos ({documents.length})</span>
                <ChevronDown size={18} style={{ transform: activeTab === "docs" ? "rotate(180deg)" : "none", transition: "transform 0.2s" }} />
              </button>
              {activeTab === "docs" && (
                <div style={{ padding: "20px" }} className="stack-md">
                  <p style={{ fontSize: "13px", color: "#64748b" }}>Carga manuales PDF, garantías o guías de instalación rápida.</p>

                  <div className="stack-sm">
                    {documents.map((doc, index) => (
                      <div key={doc.id} className="panel" style={{ border: "1px solid #e2e8f0", padding: "12px", borderRadius: "8px" }}>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: "8px", alignItems: "center", marginBottom: "8px" }}>
                          <input
                            type="text"
                            value={doc.title}
                            placeholder="Nombre del documento..."
                            onChange={(e) => updateDocument(index, "title", e.target.value)}
                            style={{ padding: "8px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                          />
                          <select
                            value={doc.type}
                            onChange={(e) => updateDocument(index, "type", e.target.value)}
                            style={{ padding: "8px", borderRadius: "6px", border: "1px solid #cbd5e1", background: "white" }}
                          >
                            <option value="PDF">Manual PDF</option>
                            <option value="WARRANTY">Garantía Oficial</option>
                            <option value="GUIDE">Guía de Instalación</option>
                          </select>
                          <div style={{ display: "flex", gap: "2px" }}>
                            <button
                              type="button"
                              onClick={() => moveDocument(index, "up")}
                              disabled={index === 0}
                              style={{ padding: "4px", background: "none", border: "none" }}
                            >
                              <ChevronUp size={16} />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveDocument(index, "down")}
                              disabled={index === documents.length - 1}
                              style={{ padding: "4px", background: "none", border: "none" }}
                            >
                              <ChevronDown size={16} />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeDocument(index)}
                              style={{ padding: "4px", color: "#ef4444", background: "none", border: "none" }}
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
                        </div>

                        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                          <input
                            type="text"
                            value={doc.url}
                            placeholder="Enlace o ruta del archivo..."
                            onChange={(e) => updateDocument(index, "url", e.target.value)}
                            style={{ flex: 1, padding: "8px", borderRadius: "6px", border: "1px solid #cbd5e1", fontSize: "13px" }}
                          />
                          <label style={{ cursor: "pointer", padding: "8px", background: "#f1f5f9", borderRadius: "6px", border: "1px solid #cbd5e1", fontSize: "13px" }}>
                            <Upload size={14} style={{ display: "inline", marginRight: "4px" }} />
                            Subir PDF
                            <input
                              type="file"
                              accept="application/pdf"
                              onChange={(e) => e.target.files?.[0] && handleDocUpload(index, e.target.files[0])}
                              style={{ display: "none" }}
                            />
                          </label>
                        </div>
                        {uploadingDocId === doc.id && (
                          <p style={{ fontSize: "11px", color: "#2320DA", margin: "6px 0 0" }}>Cargando PDF al servidor...</p>
                        )}
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={addDocument}
                    className="button button-sm button-neutral"
                    style={{ alignSelf: "flex-start", display: "flex", alignItems: "center", gap: "6px" }}
                  >
                    <Plus size={16} />
                    Agregar Documento PDF
                  </button>
                </div>
              )}
            </div>

          </div>

          {/* Action Bar */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", marginTop: "8px" }}>
            <button
              type="submit"
              disabled={isPending}
              className="button button-primary"
              style={{ flex: 1, background: "#2320DA", color: "white", display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", padding: "12px", borderRadius: "8px", fontWeight: "bold" }}
            >
              <Save size={18} />
              {isPending ? "Guardando..." : "Guardar Cambios de Ficha"}
            </button>
            <button type="submit" name="destination" value="erp" className="button button-neutral"
              disabled={isPending || erpBlocked || !product.externalId}>
              {isPending ? "Procesando..." : "Guardar y enviar al ERP"}
            </button>
          </div>
          {saveMessage && <p role="status" style={{ fontSize: 14 }}>{saveMessage}</p>}
          {!product.externalId && <p style={{ fontSize: 13 }}>Vincula este producto con el ERP para poder enviar su ficha.</p>}
          <ErpEditorialStatus productId={product.id} writes={erpWrites} setWrites={updateErpWrites} />

        </form>

        {/* Right iPhone Interactive Mockup */}
        <div style={{ position: "sticky", top: "20px" }} className="stack-xs">
          <p style={{ fontSize: "12px", fontWeight: "700", color: "#64748b", textTransform: "uppercase", textAlign: "center", display: "flex", alignItems: "center", justifyContent: "center", gap: "4px" }}>
            <Info size={14} />
            Vista Previa Móvil (Real-Time)
          </p>

          <div
            className="phone-frame"
            style={{ width: "320px", height: "640px", border: "10px solid #0f172a", borderRadius: "40px", background: "#f8fafc", boxShadow: "0 25px 50px -12px rgb(0 0 0 / 0.25)", overflow: "hidden", display: "flex", flexDirection: "column", position: "relative", margin: "0 auto" }}
          >
            {/* Notch */}
            <div style={{ width: "120px", height: "18px", background: "#0f172a", borderRadius: "0 0 12px 12px", position: "absolute", left: "50%", transform: "translateX(-50%)", zIndex: 20 }}></div>

            {/* Mobile Content (Scrollable) */}
            <div style={{ flex: 1, overflowY: "auto", padding: "28px 14px 70px", display: "flex", flexDirection: "column", gap: "14px" }}>
              
              {/* Header */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #e2e8f0", paddingBottom: "8px" }}>
                <span style={{ fontWeight: "800", fontSize: "11px", color: "#2320DA" }}>IMPORTADORA SUPER</span>
                <span style={{ fontSize: "14px" }}>🛒</span>
              </div>

              {/* Product Hero Image */}
              <div style={{ background: "white", padding: "10px", borderRadius: "10px", display: "flex", justifyContent: "center", alignItems: "center", height: "180px", border: "1px solid #f1f5f9", position: "relative" }}>
                {previewImage ? (
                  <img src={previewImage} alt="Preview" style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
                ) : (
                  <div style={{ fontSize: "12px", color: "#94a3b8" }}>Sin imagen disponible</div>
                )}
              </div>

              {/* Title & Info */}
              <div className="stack-xxs">
                <h3 style={{ fontSize: "15px", fontWeight: "800", color: "#0f172a", margin: 0 }}>
                  {product.name}
                  {activePreviewVariant ? ` - ${activePreviewVariant.name}` : ""}
                </h3>
                {descriptionShort && (
                  <p style={{ fontSize: "12px", color: "#475569", margin: "4px 0 0", fontStyle: "italic" }}>
                    &ldquo;{descriptionShort}&rdquo;
                  </p>
                )}
                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "8px" }}>
                  <span style={{ background: "#f1f5f9", fontSize: "11px", padding: "2px 6px", borderRadius: "4px", color: "#64748b" }}>SKU: {activePreviewVariant?.sku || product.code}</span>
                  <span style={{ background: "#e0f2fe", fontSize: "11px", padding: "2px 6px", borderRadius: "4px", color: "#0369a1", fontWeight: "600" }}>★ 4.9 (42)</span>
                </div>
              </div>

              {/* Prices */}
              <div style={{ background: "white", padding: "10px", borderRadius: "10px", border: "1px solid #e2e8f0", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <p style={{ fontSize: "10px", color: "#64748b", margin: 0 }}>Precio unitario</p>
                  <p style={{ fontSize: "15px", fontWeight: "800", color: "#0f172a", margin: 0 }}>S/ {Number(product.unitPrice).toFixed(2)}</p>
                </div>
                {product.wholesalePrice && (
                  <div style={{ textAlign: "right" }}>
                    <p style={{ fontSize: "10px", color: "#16a34a", margin: 0, fontWeight: "600" }}>Mayorista (Min {product.wholesaleMinQty})</p>
                    <p style={{ fontSize: "15px", fontWeight: "800", color: "#16a34a", margin: 0 }}>S/ {Number(product.wholesalePrice).toFixed(2)}</p>
                  </div>
                )}
              </div>

              {/* Colors selector */}
              {variants.length > 0 && (
                <div className="stack-xxs">
                  <p style={{ fontSize: "11px", fontWeight: "700", color: "#64748b", textTransform: "uppercase", margin: 0 }}>Colores Disponibles</p>
                  <div style={{ display: "flex", gap: "8px", marginTop: "6px", overflowX: "auto", paddingBottom: "2px" }}>
                    {variants.map((v, idx) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setSelectedPreviewColorIndex(idx)}
                        style={{ width: "24px", height: "24px", borderRadius: "50%", background: v.hexColor || "#2320DA", border: selectedPreviewColorIndex === idx ? "2px solid #000" : "1px solid #cbd5e1", outline: selectedPreviewColorIndex === idx ? "2px solid #fff" : "none", cursor: "pointer", padding: 0 }}
                        title={v.name}
                      />
                    ))}
                  </div>
                  <p style={{ fontSize: "11px", color: "#475569", margin: "4px 0 0" }}>Seleccionado: <span style={{ fontWeight: "600" }}>{activePreviewVariant?.name || "Ninguno"}</span></p>
                </div>
              )}

              {/* Product Full Description */}
              {descriptionFull && (
                <div style={{ background: "white", padding: "10px", borderRadius: "10px", border: "1px solid #e2e8f0", display: "flex", flexDirection: "column", gap: "6px" }}>
                  <p style={{ fontSize: "11px", fontWeight: "700", color: "#64748b", textTransform: "uppercase", margin: 0 }}>Descripción del Producto</p>
                  <div
                    style={{ fontSize: "12px", color: "#334155", lineHeight: "1.5" }}
                    dangerouslySetInnerHTML={{ __html: descriptionFull.replace(/\n/g, "<br/>") }}
                  />
                </div>
              )}

              {/* Videos */}
              {videos.length > 0 && (
                <div className="stack-xxs">
                  <p style={{ fontSize: "11px", fontWeight: "700", color: "#64748b", textTransform: "uppercase", margin: 0 }}>Videos Demostrativos</p>
                  <div style={{ display: "flex", gap: "8px", overflowX: "auto", paddingBottom: "4px", marginTop: "6px" }}>
                    {videos.map((vid) => (
                      <div
                        key={vid.id}
                        onClick={() => vid.videoId && setPreviewVideoPlaying(vid.videoId)}
                        style={{ flexShrink: 0, width: "110px", cursor: "pointer" }}
                      >
                        <div style={{ width: "110px", height: "66px", background: "#cbd5e1", borderRadius: "6px", overflow: "hidden", position: "relative" }}>
                          {vid.thumbnailUrl ? (
                            <img src={vid.thumbnailUrl} alt={vid.title} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                          ) : (
                            <div style={{ width: "100%", height: "100%", background: "#475569" }} />
                          )}
                          <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.3)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                            <Play size={18} style={{ color: "white" }} />
                          </div>
                        </div>
                        <p style={{ fontSize: "9px", fontWeight: "600", color: "#475569", margin: "4px 0 0", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{vid.title || "Video demostrativo"}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Specifications Accordion */}
              {specifications.length > 0 && (
                <div className="stack-xxs" style={{ background: "white", padding: "10px", borderRadius: "10px", border: "1px solid #e2e8f0" }}>
                  <p style={{ fontSize: "11px", fontWeight: "700", color: "#64748b", textTransform: "uppercase", margin: "0 0 6px" }}>Especificaciones Técnicas</p>
                  <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                    {specifications.map((spec) => (
                      <div key={spec.id} style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid #f1f5f9", paddingBottom: "4px", fontSize: "11px" }}>
                        <span style={{ color: "#64748b" }}>{spec.name || "Característica"}</span>
                        <span style={{ fontWeight: "600", color: "#0f172a" }}>{spec.value || "Valor"}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Documents */}
              {documents.length > 0 && (
                <div className="stack-xxs">
                  <p style={{ fontSize: "11px", fontWeight: "700", color: "#64748b", textTransform: "uppercase", margin: "0 0 6px" }}>Manuales y Descargas</p>
                  <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                    {documents.map((doc) => (
                      <div
                        key={doc.id}
                        style={{ background: "white", padding: "8px", borderRadius: "8px", border: "1px solid #e2e8f0", display: "flex", alignItems: "center", gap: "8px", cursor: "pointer" }}
                      >
                        <FileText size={16} style={{ color: "#ef4444" }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <p style={{ fontSize: "11px", fontWeight: "600", color: "#0f172a", margin: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{doc.title || "Manual de usuario"}</p>
                          <p style={{ fontSize: "9px", color: "#64748b", margin: 0 }}>Descarga Directa PDF</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            </div>

            {/* Sticky Cart Button */}
            <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, background: "white", padding: "10px 14px", borderTop: "1px solid #e2e8f0", display: "flex", gap: "8px", zIndex: 10 }}>
              <button
                type="button"
                style={{ flex: 1, background: "#2320DA", color: "white", border: "none", padding: "10px", borderRadius: "8px", fontSize: "13px", fontWeight: "700", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: "6px" }}
              >
                Agregar al Carrito
              </button>
            </div>

            {/* Video Player Modal Sim */}
            {previewVideoPlaying && (
              <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.9)", display: "flex", flexDirection: "column", justifyContent: "center", zIndex: 50 }}>
                <button
                  type="button"
                  onClick={() => setPreviewVideoPlaying(null)}
                  style={{ position: "absolute", top: "24px", right: "12px", background: "none", border: "none", color: "white", fontSize: "18px", cursor: "pointer" }}
                >
                  &times; Cerrar
                </button>
                <div style={{ width: "100%", height: "180px", background: "#000", display: "flex", alignItems: "center", justifyContent: "center", color: "white", fontSize: "12px" }}>
                  🎬 Simulando reproductor de YouTube ID: {previewVideoPlaying}
                </div>
              </div>
            )}

          </div>
        </div>

      </div>

    </div>
  );
}

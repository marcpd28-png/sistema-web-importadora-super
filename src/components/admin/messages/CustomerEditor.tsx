"use client";

import { useState } from "react";

const PRESET_TAGS = ["Compró", "Solo interesado", "Compras por mayor", "Cliente", "Pago pendiente", "Seguimiento"];

type Props = {
  conversationId: string;
  name: string;
  tags: string[];
};

export function CustomerEditor({ conversationId, name, tags }: Props) {
  const [draftName, setDraftName] = useState(name);
  const [draftTags, setDraftTags] = useState(tags);
  const [newTag, setNewTag] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();

  const toggleTag = (tag: string) => {
    setSaved(false);
    setDraftTags(current => current.includes(tag) ? current.filter(item => item !== tag) : current.length < 20 ? [...current, tag] : current);
  };

  const addTag = () => {
    const tag = newTag.trim().slice(0, 40);
    if (!tag || draftTags.includes(tag) || draftTags.length >= 20) return;
    setDraftTags(current => [...current, tag]);
    setNewTag("");
    setSaved(false);
  };

  const save = async () => {
    const cleanName = draftName.trim();
    if (!cleanName) {
      setError("Escribe un nombre o apodo.");
      return;
    }
    setSaving(true);
    setSaved(false);
    setError(undefined);
    try {
      const response = await fetch(`/api/admin/conversations/${conversationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactName: cleanName, tags: draftTags }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "No se pudo guardar el cliente.");
      setSaved(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo guardar el cliente.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="customer-editor">
      <label>
        <span className="info-label">Nombre o apodo</span>
        <input value={draftName} maxLength={180} onChange={event => { setDraftName(event.target.value); setSaved(false); }} />
      </label>
      <div>
        <span className="info-label">Segmentos</span>
        <div className="customer-editor-tags">
          {PRESET_TAGS.map(tag => (
            <button key={tag} type="button" className={draftTags.includes(tag) ? "is-selected" : ""} onClick={() => toggleTag(tag)}>{tag}</button>
          ))}
          {draftTags.filter(tag => !PRESET_TAGS.includes(tag)).map(tag => (
            <button key={tag} type="button" className="is-selected" onClick={() => toggleTag(tag)}>{tag} ×</button>
          ))}
        </div>
        <div className="customer-editor-add-tag">
          <input value={newTag} maxLength={40} placeholder="Nuevo segmento" onChange={event => setNewTag(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addTag(); } }} />
          <button type="button" onClick={addTag} disabled={!newTag.trim()}>Añadir</button>
        </div>
      </div>
      <button type="button" className="customer-editor-save" onClick={save} disabled={saving}>{saving ? "Guardando…" : "Guardar cliente"}</button>
      {saved ? <span className="customer-editor-status is-ok" role="status">Guardado</span> : null}
      {error ? <span className="customer-editor-status is-error" role="alert">{error}</span> : null}
    </div>
  );
}

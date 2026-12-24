import { requireMessagingOwner } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { deleteTemplateAction, saveTemplateAction } from "./actions";

type Template = { id: string; name: string; category: string | null; content: string; isActive: boolean };

function TemplateFields({ template }: { template?: Template }) {
  const oldName = template?.name;
  return <>
    {template && <input type="hidden" name="id" value={template.id} />}
    <label>Atajo
      <input className="input" name="name" defaultValue={oldName?.replaceAll(/[^a-z0-9_-]+/gi, "-").toLowerCase()}
        placeholder="Ej. horario" pattern="/?[a-zA-Z0-9_\-]{1,40}" maxLength={41} required />
    </label>
    <label>Mensaje<textarea className="input" name="content" defaultValue={template?.content} rows={3} maxLength={1000} required /></label>
    <label>Categoría opcional<input className="input" name="category" defaultValue={template?.category ?? ""} maxLength={60} /></label>
    <label><input type="checkbox" name="active" defaultChecked={template?.isActive ?? true} /> Activa</label>
    <button type="submit" className="btn btn-primary">{template ? "Guardar cambios" : "Crear respuesta rápida"}</button>
  </>;
}

export default async function PlantillasPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  await requireMessagingOwner();
  const params = await searchParams;
  const templates = await prisma.messageTemplate.findMany({ orderBy: { name: "asc" } });
  const formStyle = { display: "grid", gap: 12, maxWidth: 580 };
  return <main className="panel-section">
    <h1>Respuestas rápidas</h1>
    <p>Crea atajos para insertar mensajes frecuentes mientras conversas con un cliente.</p>
    {params.saved && <p role="status">Respuesta rápida guardada.</p>}
    {params.error && <p role="alert">{params.error === "duplicate" ? "Ese atajo ya existe." : "Revisa el atajo y el contenido."}</p>}
    <form className="panel-section" action={saveTemplateAction} style={formStyle}><TemplateFields /></form>
    {templates.map(template => <details key={template.id} className="panel-section">
      <summary>/{template.name} · {template.isActive ? "Activa" : "Inactiva"}</summary>
      <form action={saveTemplateAction} style={formStyle}><TemplateFields template={template} /></form>
      <form action={deleteTemplateAction}>
        <input type="hidden" name="id" value={template.id} />
        <button type="submit" className="btn btn-outline">Eliminar /{template.name}</button>
      </form>
    </details>)}
  </main>;
}

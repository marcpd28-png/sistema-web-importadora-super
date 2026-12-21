"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { transferEditor } from "./actions";

const messages:Record<string,string>={
  SIN_DATOS:"Pega los datos del editor para comparar.",
  REVISAR_VINCULO:"Verifica el código interno. No se encontró un vínculo activo e inequívoco con el ERP.",
  OMITIDA:"Las ofertas se excluyen de la importación.",
  BORRADOR:"La ficha está en borrador. Revísala en Fichas Digitales.",
  REVISAR_CONTENIDO:"Hay datos incompatibles o un formato que requiere revisión. No se guardaron cambios.",
  CAMBIO:"Cambió la ficha. Vuelve a comparar antes de guardar.",
  ACCESO:"Necesitas una sesión de administrador activa.",
  FORMATO:"Usa texto plano y comprueba el código y las longitudes.",
  ERROR:"No se pudo confirmar el resultado. Vuelve a comparar.",
};
const blank={internal_id:"",name_long:"",factory_code:""};
type Result=Awaited<ReturnType<typeof transferEditor>>|"ERROR";

export default function ImportERP() {
  const [input,setInput]=useState(blank);
  const [result,setResult]=useState<Result|null>(null);
  const [busy,start]=useTransition();
  const update=(next:typeof blank)=>{setInput(next);setResult(null)};
  const run=(stamp="")=>start(async()=>{
    try {setResult(await transferEditor({...input,stamp}));}
    catch {setResult("ERROR");}
  });
  const field={display:"block",width:"100%",marginTop:5,border:"1px solid #94a3b8",borderRadius:8,padding:10,font:"inherit"};
  return <main style={{maxWidth:850,margin:"20px auto",padding:20,display:"grid",gap:18}}>
    <Link href="/admin/fichas">← Fichas digitales</Link>
    <h1>Importar especificaciones del ERP</h1>
    <p>Abre el <a href="https://original.negocioserp.com/items" target="_blank" rel="noreferrer">catálogo de productos</a> y vuelve a abrir la ficha guardada. Copia el código interno y los datos técnicos. También puedes pegar la ficha del lector en el campo de código.</p>
    <fieldset disabled={busy} style={{display:"grid",gap:14,border:0,padding:0,minWidth:0}}>
      <label>Código interno
        <input style={field} placeholder="N2564" value={input.internal_id}
          onChange={e=>update({...input,internal_id:e.target.value})}
          onPaste={e=>{
            const text=e.clipboardData.getData("text/plain");
            if(!text.startsWith("SUPER_ERP_V1:")) return;
            e.preventDefault();
            try {
              const {internal_id,name_long,factory_code}=JSON.parse(text.slice("SUPER_ERP_V1:".length));
              if (![internal_id,name_long,factory_code].every(v=>typeof v==="string")) throw Error();
              update({internal_id,name_long,factory_code});
            } catch {setInput(blank);setResult("FORMATO")}
          }}/>
      </label>
      <label>Descripción detallada · una característica por línea
        <textarea style={field} rows={8} value={input.name_long} placeholder="Batería: Recargable"
          onChange={e=>update({...input,name_long:e.target.value})}/>
      </label>
      <label>Especificaciones · solo datos con nombre y valor
        <textarea style={field} rows={3} value={input.factory_code} placeholder="Color: Blanco | Peso: 50 g"
          onChange={e=>update({...input,factory_code:e.target.value})}/>
      </label>
      <div style={{display:"flex",gap:10,flexWrap:"wrap"}}>
        <button className="button button-primary" onClick={()=>run()} disabled={!input.internal_id.trim()}>Comparar con la tienda</button>
        <button className="button button-neutral" onClick={()=>update(blank)}>Otra ficha</button>
      </div>
    </fieldset>
    <section aria-live="polite" className="stack-sm">
      {busy ? "Procesando…" : typeof result==="string" ? messages[result] : result && <>
        <strong>{input.internal_id} · {result.name}</strong>
        <p>Especificaciones previas {result.count} · {result.status==="IMPORTADA"?"Agregadas":"Por agregar"} {result.additions.length}</p>
        {result.additions.length===0 && <p>Sin datos técnicos nuevos compatibles. Los códigos de fábrica sin etiqueta se omiten.</p>}
        <ul>{result.additions.map(f=><li key={f.name}><b>{f.name}</b> — {f.value}</li>)}</ul>
        {result.status==="IMPORTADA" ? <a href={"/producto/"+result.slug}>Ver producto actualizado</a> :
          result.additions.length>0 && <button className="button button-primary" onClick={()=>run(result.stamp)}>Agregar a la tienda y Superbot</button>}
      </>}
    </section>
  </main>;
}

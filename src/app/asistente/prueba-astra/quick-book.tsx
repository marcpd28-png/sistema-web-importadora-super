"use client";
import {useEffect,useRef,useState} from "react";
import {Zap,Plus,X,Pencil,Paperclip,Trash2} from "lucide-react";
const api="/asistente/prueba-astra/recursos";
export const webAccept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm,audio/*,.pdf,.txt,.csv,.docx,.xlsx,.pptx";
type Entry={name:string;content:string;keywords:string;mode:"exact"|"words"|"similar";file:string;label:string};
const empty:Entry={name:"",content:"",keywords:"",mode:"words",file:"",label:""};
const initial:Entry[]=[
  {...empty,name:"catalogo",keywords:"catálogo,productos",content:"🛍️ Elige tus productos aquí https://tiendavirtualsuper.com/catalogo"},
  {...empty,name:"envio",keywords:"envío,envíos,delivery,flete,provincia",content:"🚚 Indica tu producto, cantidad y destino para cotizar el envío.\nhttps://tiendavirtualsuper.com/asistente#cotizar-envio"},
  {...empty,name:"cotizar",keywords:"cotizar,cotización,presupuesto",content:"😊 Puedes pedir tu cotización sin usar el carrito.\nhttps://tiendavirtualsuper.com/asistente#cotizar-producto"},
  {...empty,name:"direccion",content:"📍 Estamos en Av. Abancay 752, Cercado de Lima.",keywords:"dirección,dónde están,local"},
  {...empty,name:"ubimaps",content:"📍 Cómo llegar a Importaciones Super\nhttps://www.google.com/maps/search/?api=1&query=Avenida+Abancay+752%2C+Centro+de+Lima",keywords:"maps,ubicación,mapa"},
];
const clean=(s:string)=>s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g," ").trim();
function similar(a:string,b:string){
  if(a===b)return true;
  if(Math.min(a.length,b.length)<4||Math.abs(a.length-b.length)>1)return false;
  let i=0;while(a[i]===b[i])i++;
  return a.slice(i+1)===b.slice(i+1)||a.slice(i)===b.slice(i+1)||a.slice(i+1)===b.slice(i)||
    (a[i]===b[i+1]&&b[i]===a[i+1]&&a.slice(i+2)===b.slice(i+2));
}
function hit(item:Entry,text:string){
  const q=clean(text.slice(0,800)),tokens=q.split(" ");
  return !!q&&item.keywords.split(/[,;\n]/).map(clean).some(k=>{
    if(!k)return false;
    if(item.mode==="exact")return k===q;
    if((" "+q+" ").includes(" "+k+" "))return true;
    const parts=k.split(" ");
    return item.mode==="similar"&&tokens.some((_,i)=>parts.every((part,j)=>similar(part,tokens[i+j]||"")));
  });
}
const control={padding:"9px 12px",border:"1px solid #cbded8",background:"white",color:"#153933",borderRadius:10,minHeight:40,fontSize:14} as const;
const action={...control,display:"inline-flex",alignItems:"center",justifyContent:"center",gap:6,fontWeight:600,cursor:"pointer"} as const;
const primary={...action,color:"white",background:"#007660",borderColor:"#007660"};
type Props={incoming?:string;query?:string;disabled?:boolean;useEntry?:(text:string,file?:File)=>void;legacy?:{name:string;content:string}[];open?:boolean;close?:()=>void};
export function QuickBook({incoming="",query,disabled,useEntry,legacy=[],open,close}:Props){
  const [local,setLocal]=useState(false),visible=open??local;
  const [book,setBook]=useState<{version:string;items:Entry[]}>();
  const [draft,setDraft]=useState<Entry>(),[original,setOriginal]=useState(""),[filter,setFilter]=useState("");
  const [test,setTest]=useState(""),[error,setError]=useState(""),[pending,setPending]=useState(false),[upload,setUpload]=useState<File>();
  const modal=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    let current=true;
    function refresh(){fetch(api,{cache:"no-store"}).then(async res=>{if(!res.ok)throw Error();const value=await res.json();if(current){setError("");setBook(value.version?value:{version:"",items:initial});}}).catch(()=>{if(current)setError("No pude abrir tus respuestas.");});}
    if(visible||useEntry)refresh();
    window.addEventListener("astra-quick-change",refresh);
    return ()=>{current=false;window.removeEventListener("astra-quick-change",refresh);};
  },[visible,!!useEntry]);
  useEffect(()=>{if(visible){setFilter(query||"");modal.current?.showModal();}else modal.current?.close();},[visible,query]);
  function reset(){setDraft(undefined);setUpload(undefined);setOriginal("");setTest("");setError("");}
  function exit(){reset();setLocal(false);close?.();}
  function edit(item:Entry){reset();setDraft(item);setOriginal(item.name);}
  async function save(remove=false){
    if(!book||!draft||pending)return;
    const item={...draft,name:draft.name.trim().toLowerCase().replace(/^\//,""),content:draft.content.trim()};
    if(!remove&&(!/^[a-z0-9_-]{1,32}$/.test(item.name)||book.items.some(v=>v.name===item.name&&v.name!==original)))return setError("Elige un atajo único de hasta 32 letras sin tildes, números, guion o guion bajo.");
    if(!remove&&!item.content&&!upload&&!item.file)return setError("Escribe un mensaje o adjunta un archivo.");
    if(remove&&!window.confirm("¿Quitar /"+original+" de tus respuestas rápidas?"))return;
    setPending(true);setError("");
    try{
      if(!remove&&upload){
        if(upload.size>12*1024*1024)throw Error("El máximo es 12 MB.");
        const body=new FormData();body.append("file",upload);
        const res=await fetch(api,{method:"POST",body}),info=await res.json();
        if(!res.ok)throw Error(info.error);item.file=info.url;item.label=info.name;
      }
      const items=book.items.filter(v=>v.name!==original);if(!remove)items.unshift(item);
      const res=await fetch(api,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({version:book.version,items})});
      const saved=await res.json();if(!res.ok)throw Error(saved.error);
      setBook(saved);reset();setFilter("");window.dispatchEvent(new Event("astra-quick-change"));
    }catch(e){setError(e instanceof Error?e.message:"No pude guardar.");}finally{setPending(false);}
  }
  async function insert(item:Entry){
    if(!useEntry||!item.content&&!item.file)return edit(item);
    if(pending||disabled){setError("Revisa el adjunto o borrador actual antes de insertar otra respuesta.");return;}
    setPending(true);
    try{
      let file:File|undefined;
      if(item.file){const res=await fetch(item.file,{cache:"no-store"});if(!res.ok)throw Error();const blob=await res.blob();file=new File([blob],item.label,{type:blob.type});}
      useEntry(item.content,file);exit();
    }catch{setError("No pude preparar el archivo. Inténtalo nuevamente.");}finally{setPending(false);}
  }
  const suggestions=book?.items.filter(a=>(a.content||a.file)&&hit(a,incoming)).slice(0,3);
  const matches=(name:string)=>clean(name).includes(clean(filter));
  return <>
    {!useEntry?<button type="button" style={action} onClick={()=>setLocal(true)}><Zap size={17} color="#007660"/>Respuestas rápidas</button>:
      !visible&&!!suggestions?.length&&<div style={{display:"flex",gap:6,overflowX:"auto",padding:4}}>{suggestions.map(a=><button type="button" key={a.name} disabled={pending||disabled} style={action} onClick={()=>void insert(a)}><Zap size={15}/>/{a.name}</button>)}</div>}
    <dialog ref={modal} aria-label="Mis respuestas rápidas" onCancel={e=>{e.preventDefault();if(!pending)exit();}} style={{position:"fixed",margin:"auto",inset:0,border:0,borderRadius:18,padding:0,width:"min(94vw,480px)",maxHeight:"85dvh",background:"#fff",color:"#163b35",boxShadow:"0 12px 60px #06292138"}}>
      {visible&&<div style={{display:"grid",gap:12,padding:16,textAlign:"left",fontSize:14,lineHeight:1.45,whiteSpace:"normal"}}>
        <div style={{display:"flex",alignItems:"center",gap:8}}><Zap size={20} color="#007660"/><strong style={{flex:1,fontSize:17}}>{draft?original?"Editar respuesta":"Nueva respuesta":"Respuestas rápidas"}</strong><button type="button" aria-label="Cerrar respuestas rápidas" disabled={pending} style={action} onClick={exit}><X size={17}/></button></div>
        {error&&<span role="alert" style={{color:"#ab3329"}}>{error}</span>}
        {!book?<span>Cargando…</span>:draft?<>
          <label>Atajo<input style={{...control,width:"100%"}} value={draft.name} placeholder="/direccion" onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
          <label>Mensaje<textarea style={{...control,width:"100%"}} rows={4} maxLength={4000} value={draft.content} placeholder={draft.name==="ubimaps"?"Pega el enlace oficial de Google Maps":"Escribe el texto que recibirá el cliente"} onChange={e=>setDraft({...draft,content:e.target.value})}/></label>
          <label style={action}><Paperclip size={16}/>{upload?.name||draft.label||"Adjuntar foto, video, audio o documento"}<input hidden type="file" accept={webAccept} onChange={e=>{setUpload(e.target.files?.[0]);e.target.value="";}}/></label>
          {upload||draft.file?<button type="button" style={action} onClick={()=>{setUpload(undefined);setDraft({...draft,file:"",label:""});}}>Quitar archivo</button>:<small>Un archivo de hasta 12 MB por respuesta. PDF, Word, Excel y PowerPoint incluidos.</small>}
          <label>Palabras o variantes separadas por comas<input style={{...control,width:"100%"}} maxLength={500} value={draft.keywords} placeholder="dirección, local, dónde están" onChange={e=>setDraft({...draft,keywords:e.target.value})}/></label>
          <select style={control} aria-label="Coincidencia" value={draft.mode} onChange={e=>setDraft({...draft,mode:e.target.value as Entry["mode"]})}><option value="exact">Mensaje exacto</option><option value="words">Contiene palabra o frase</option><option value="similar">Similares y errores de escritura</option></select>
          <input style={control} aria-label="Probar coincidencia" value={test} placeholder="Prueba una pregunta del cliente" onChange={e=>setTest(e.target.value)}/>
          <small role="status">{test?(hit(draft,test)?"✓ Se sugerirá este atajo":"No coincide"):"La sugerencia aparece en tu chat. Tú decides cuándo enviar."}</small>
          <div style={{display:"flex",gap:6}}>{original&&<button type="button" style={action} disabled={pending} aria-label="Eliminar atajo" onClick={()=>void save(true)}><Trash2 size={16}/></button>}<button type="button" style={action} disabled={pending} onClick={reset}>Volver</button><button type="button" style={{...primary,flex:1}} disabled={pending} onClick={()=>void save()}>{pending?"Guardando…":"Guardar"}</button></div>
        </>:<>
          <button type="button" style={primary} onClick={()=>edit(empty)}><Plus size={18}/>Nueva respuesta</button>
          <input style={control} aria-label="Buscar atajo" placeholder="Buscar por atajo" value={filter} onChange={e=>setFilter(e.target.value)}/>
          {book.items.filter(a=>matches(a.name)).map(a=><div key={a.name} style={{display:"flex",gap:8,alignItems:"center",borderBottom:"1px solid #e5edea",paddingBottom:8,minWidth:0}}>
            <button type="button" disabled={pending} style={{flex:1,minWidth:0,textAlign:"left",padding:5}} onClick={()=>void insert(a)}><strong style={{color:"#007660"}}>/{a.name}</strong><span style={{display:"block",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",fontSize:13}}>{a.file?"📎 "+a.label+" ":""}{a.content||(!a.file?"Completar antes de usar":"")}</span></button>
            <button type="button" disabled={pending} aria-label={"Editar /"+a.name} style={action} onClick={()=>edit(a)}><Pencil size={16}/></button></div>)}
          {legacy.filter(a=>matches(a.name)).map((a,i)=><button key={i} type="button" style={action} onClick={()=>void insert({...empty,...a})}>Plantilla · /{a.name}</button>)}
        </>}
      </div>}
    </dialog>
  </>;
}

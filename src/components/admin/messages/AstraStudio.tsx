"use client";

import { useState, useEffect } from "react";
import { ArchiveRestore, Check, ChevronDown, FlaskConical, Globe, MessageCircle, MessagesSquare, Plus, Save, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { channelNames, channels, policySchema, type Policy, type AstraChannel, type StudioData, type Revision, type Evidence } from "@/lib/astra-policy";
import { AstraSources, peruTime } from "./AstraSources";
import { AstraVisualLibrary } from "./AstraVisualLibrary";
import { AstraEvidence } from "./AstraEvidence";
import { ModelCards } from "./AstraModels";
import { suggestionItems } from "@/lib/astra-suggestion";
import { CatalogPhotoReply } from "@/components/catalog/CatalogPhotoReply";
import s from "./AstraStudio.module.css";
import {Strategy,Campaigns,Performance} from "./TrainingTools";
import {RuleDirectory} from "./RuleDirectory";
import {UserRound,ShoppingBag,Megaphone,BookOpen,GraduationCap,ChartColumn,Library,History,Images,RotateCcw,SlidersHorizontal} from "lucide-react";
import {BehaviorSettings} from "./BehaviorSettings";
import {automaticReplies,verifiedRule} from "@/lib/astra-training";

const icons = { MESSENGER: MessagesSquare, WEB: Globe, WHATSAPP: MessageCircle };
const tabs = ["Personalidad","Reglas del canal","Estrategia","Campañas","Conocimiento","Entrenamiento","Fotos y videos","Reglas y pruebas","Rendimiento","Versiones"] as const;
const tabIcons=[UserRound,SlidersHorizontal,ShoppingBag,Megaphone,BookOpen,GraduationCap,Images,Library,ChartColumn,History];
type Tab=typeof tabs[number];
const templates = [
  ["greeting", "Saludo inicial", "¡Hola! ¿En qué te puedo ayudar hoy?"],
  ["location", "Dirección", "Av. Abancay 752, Cercado de Lima."],
  ["shipping", "Envíos", "Envíos a todo el Perú. Confirmar cobertura y costo."],
] as const;

function Count({ name, min, max, value, set }: {
  name: string; min: number; max: number; value: number; set: (n: number) => void;
}) {
  return <label>{name}<select value={value} onChange={e => set(Number(e.target.value))}>
    {Array.from({ length: max - min + 1 }, (_, i) => <option key={i} value={i + min}>{i + min}</option>)}
  </select></label>;
}

function Rules({ channel, p, update,tab }: {
  tab:Tab;
  channel: AstraChannel; p: Policy; update: (changes: Partial<Policy>) => void;
}) {
  return <>
    {tab==="Personalidad" && <section className={s.card}>
      <div className={s.row}>
        <div><h2>Superbot en este canal</h2><p>Activa las sugerencias y permite respuestas verificadas si hay envío automático. Superbot se pausa cuando interviene una asesora.</p></div>
        <button type="button" role="switch" aria-label="Sugerencias automáticas" aria-checked={p.enabled}
          className={s.toggle} onClick={() => update({ enabled: !p.enabled })}><i /></button>
      </div>
      <div className={s.pair}>
        <label>Trato del cliente<select value={p.tone} onChange={e => update({ tone: e.target.value as Policy["tone"] })}>
          <option value="natural">Cercano · tú</option><option value="formal">Formal · usted</option>
          <option value="direct">Breve y directo</option>
        </select></label>
        <Count name="Mensajes anteriores" min={0} max={12} value={p.history} set={history => update({ history })} />
      </div>
      <label className={s.check}><input type="checkbox" checked={p.emoji} onChange={e => update({ emoji: e.target.checked })} />
        Permitir un emoji al redactar</label>
      <label className={s.check}><input type="checkbox" checked={p.interpretNames} onChange={e => update({ interpretNames: e.target.checked })} />
        Interpretar nombres populares y usos de productos</label>
      <p>Si la búsqueda directa falla, Superbot compara fichas para entender la consulta. Puede consumir tokens adicionales.</p>
      {channel === "MESSENGER" && <label className={s.check}><input type="checkbox" checked={p.corrections} onChange={e => update({ corrections: e.target.checked })} />
        Usar correcciones aprobadas de Messenger</label>}
    </section>}
    {tab==="Conocimiento" && <section className={s.card}>
      <h2>Fotos y audios de clientes</h2>
      <p>Superbot compara las fotos con el catálogo. Las notas de voz se transcriben para identificar el modelo o atender la pregunta.</p>
      <label className={s.check}><input type="checkbox" checked={p.images} onChange={e => update({ images: e.target.checked })} />
        Analizar imágenes recibidas</label>
      <label className={s.check}><input type="checkbox" disabled={!p.images || !p.matchPhoto || !p.interpretNames}
        checked={!!p.multipleViews} onChange={e=>update({multipleViews:e.target.checked})}/>
        Reconocer el producto desde otros ángulos y fondos</label>
      <p>En Fotos y videos vincula al menos dos vistas distintas como «Foto propia» al mismo código. Al activar esta opción se comparan las fotos del canal antes de derivar la consulta. Puede generar cargos de análisis visual. Si hay versiones parecidas, Astra pide el modelo.</p>
      <label className={s.check}><input type="checkbox" checked={p.voice} onChange={e => update({ voice: e.target.checked })} />
        Transcribir y analizar audios</label>
      <p>Superbot compara las fotos localmente cuando es posible. Los análisis que usan la API de OpenAI pueden generar cargos.</p>
    </section>}
    {tab==="Estrategia" && <section className={s.card}>
      <h2>Productos y catálogos</h2>
      <label className={s.check}><input type="checkbox" checked={p.matchPhoto} onChange={e => update({ matchPhoto: e.target.checked })} />
        Ofrecer la foto de cada modelo identificado</label>
      <label className={s.check}><input type="checkbox" disabled={!p.matchPhoto} checked={p.matchPhoto && p.allProductPhotos}
        onChange={e => update({ allProductPhotos: e.target.checked })} />
        Incluir fotos de los modelos y variantes disponibles</label>
      <p>Astra omite las fotos que el cliente ya recibió, salvo que vuelva a pedirlas. Si quedan hasta 10, puedes elegir cuáles enviar. Si quedan más de 10, Astra sugiere un solo mensaje editable con el enlace de la categoría o la búsqueda específica, como «parlantes JBL».</p>
      <div className={s.pair}>
        <Count name={p.matchPhoto && p.allProductPhotos ? "Máx. de alternativas" : "Máx. de productos"} min={1} max={5} value={p.products} set={products => update({ products, photos: Math.min(p.photos, products) })} />
        <Count name="Fotos de referencia" min={0} max={Math.min(3, p.products)} value={p.photos} set={photos => update({ photos })} />
      </div>
      <p>{p.matchPhoto && p.allProductPhotos && "El máximo se aplica a las sugerencias alternativas. "}Las fotos de referencia son solo para consulta del asesor en «Por qué se sugiere».</p>
      <label>Si piden un catálogo<select value={p.catalog} onChange={e => update({ catalog: e.target.value as Policy["catalog"] })}>
        <option value="ask">Catálogo con instrucciones de pedido</option>
        <option value="portal">Incluir el enlace oficial en el borrador</option>
        <option value="advisor">Dejar la selección al asesor</option>
      </select></label>
    </section>}
    {tab==="Entrenamiento" && <section className={s.card}>
      <h2>Aprender de conversaciones</h2>
      <p>Revisa un caso en Rendimiento y reproduce la consulta sin datos personales. Puedes convertir el ejemplo en una respuesta por frase y probarla antes de guardar.</p>
      {channel==="MESSENGER" && <a className={s.jump} href="/admin/mensajes/correcciones" target="_blank" rel="noreferrer">Revisar correcciones reales de Messenger ↗</a>}
      <div className={s.split}/>
      <h2>Respuestas por frase</h2>
      <p>La primera coincidencia tiene prioridad. El texto libre se propone a la asesora. Si eliges una pregunta automática, solo se envía ante la frase completa y con los permisos del canal.</p>
      {p.rules.map((rule, i) => <div className={s.rule} key={i}>
        <div className={s.row}><b>Regla {i + 1}</b>
          <button aria-label={"Quitar regla " + (i + 1)} type="button" onClick={() => update({ rules: p.rules.filter((_, k) => k !== i) })}><Trash2 size={15} /> Quitar</button></div>
        <label>Si el mensaje incluye<input maxLength={80} placeholder="Por ejemplo, venta por mayor" value={rule.phrase}
          onChange={e => update({ rules: p.rules.map((r, k) => k === i ? { ...r, phrase: e.target.value } : r) })} /></label>
        <label>Cuando coincida la frase completa<select value={rule.automatic??""} onChange={e=>{
          const automatic=(e.target.value||undefined) as typeof rule.automatic;
          update({rules:p.rules.map((r,k)=>k===i?{...r,automatic,reply:r.reply||(automatic?automaticReplies[automatic]:"")}:r)});
        }}>
          <option value="">Solo sugerir a la asesora</option>
          <option value="product">Preguntar por producto o foto</option>
          <option value="budget">Preguntar por presupuesto</option>
          <option value="usage">Preguntar por el uso</option>
          <option value="units">Preguntar por modelo y cantidad</option>
        </select></label>
        {rule.automatic&&<div className={s.guard}>{automaticReplies[rule.automatic]}<p>Usa una consulta comercial completa, como «qué ofertas tienen». Los mensajes protegidos se excluyen.</p></div>}
        <label>{rule.automatic?"Sugerencia si coincide solo una parte":"Sugerir este texto"}<textarea maxLength={280} rows={2} value={rule.reply} placeholder="¿Qué producto y cuántas unidades necesitas?"
          onChange={e => update({ rules: p.rules.map((r, k) => k === i ? { ...r, reply: e.target.value } : r) })} /></label>
        {i>0&&<button type="button" onClick={()=>update({rules:[rule,...p.rules.filter((_,k)=>i!==k)]})}>Dar primera prioridad</button>}
      </div>)}
      <button className={s.secondary} disabled={p.rules.length >= 20} type="button" onClick={() => update({ rules: [...p.rules, { phrase: "", reply: "" }] })}>
        <Plus size={15} /> Añadir regla</button>
      <p>Hasta 20 reglas. Escribe borradores sin precios, enlaces ni confirmaciones de transacciones.</p>
    </section>}
    {tab==="Personalidad" && <section className={s.card}>
      <h2>Textos de la tienda</h2>
      <p>Deja el campo vacío para usar la respuesta habitual o escribe el texto exacto. Máximo 280 caracteres.</p>
      {templates.map(([key, label, hint]) => <label key={key}>{label}
        <textarea rows={2} value={p[key]} placeholder={hint} maxLength={280} onChange={e => update({ [key]: e.target.value })} />
      </label>)}
    </section>}
  </>;
}

type TestResult = { text: string; evidence: Evidence };
async function request(data: object) {
  const res = await fetch("/api/admin/astra-policy", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), cache: "no-store",
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || "No se pudo completar la operación.");
  return body;
}
const same = (a: Policy, b: Policy) => JSON.stringify(a) === JSON.stringify(b);
const inputError = (p: Policy) => {
  if (p.rules.some(r => r.phrase.trim().length < 2 || !r.reply.trim())) return "Completa la frase y la respuesta de cada regla.";
  const blocked=p.rules.findIndex(r=>r.automatic&&!verifiedRule({...p,enabled:true},r.phrase));
  if(blocked>=0)return "Entrenamiento · Revisa la regla "+(blocked+1)+". Usa una frase comercial de dos o más palabras sin cifras, ni información de pagos, o dale prioridad sobre otra regla que coincida.";
  if(p.training?.campaigns.some(c=>!c.name.trim()||!c.codes.length||!c.start||!c.end||c.start>c.end))return "En Campañas completa el nombre, el periodo y al menos un producto por campaña.";
  const valid = policySchema.safeParse(p);
  return valid.success ? "" : valid.error.issues[0].message;
};

export function AstraStudio({ versions, source, publications, directory }: StudioData & { publications?: string; directory?:boolean }) {
  const [saved, setSaved] = useState(versions);
  const [forms, setForms] = useState({ MESSENGER: versions.MESSENGER[0].config, WHATSAPP: versions.WHATSAPP[0].config, WEB: versions.WEB[0].config });
  const [channel, setChannel] = useState<AstraChannel>("MESSENGER");
  const [tab, setTab] = useState<Tab>(directory ? "Reglas y pruebas" : publications ? "Fotos y videos" : "Personalidad");
  const [dialog,setDialog]=useState<{role:"user"|"assistant";text:string}[]>([]);
  const [asked,setAsked]=useState("");
  const [message, setMessage] = useState("");
  const [previous, setPrevious] = useState("");
  const [answer, setAnswer] = useState<TestResult>();
  const [baseline,setBaseline]=useState("");
  const previewItems = answer ? suggestionItems(answer.evidence, answer.text) : [];
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<"test" | "save" | "compare">();
  const p = forms[channel];
  const active = saved[channel][0];
  const delivery=source.delivery?.[channel];
  const running=active.config.enabled&&source.available;
  const dirty = !same(p, active.config);
  const unsaved = channels.some(c => !same(forms[c], saved[c][0].config));
  useEffect(() => {
    if (!unsaved) return;
    const warn = (ev: BeforeUnloadEvent) => { ev.preventDefault(); ev.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
  function clear() { setError(""); setNotice(""); setAnswer(undefined);setBaseline(""); }
  function nextTurn(value:string){
    if(answer)setDialog([...dialog,{role:"user" as const,text:asked},{role:"assistant" as const,text:answer.text.slice(0,600)}].slice(-12));
    clear();setMessage(value);
  }
  function update(change: Partial<Policy>) {
    clear();
    setForms({ ...forms, [channel]: { ...p, ...change } });
  }
  async function submit(action: "test" | "save" | "compare") {
    clear();
    const issue = inputError(p);
    if (issue) { setError(issue); return; }
    setBusy(action);
    try {
      if (action === "save") {
        const { saved: version }: { saved: Revision } = await request({ action, channel, config: p, revision: active.revision });
        setSaved({ ...saved, [channel]: [version, ...saved[channel].filter(v => v.revision > 0).slice(0, 19), saved[channel].at(-1)!] });
        setForms({ ...forms, [channel]: version.config });
        setNotice("Guardado en " + channelNames[channel] + " · Versión " + version.revision);
      } else {
        const history = [...(previous.trim() ? [{ role: "user", text: previous }] : []),...dialog].slice(-12);
        const simulate=(config:Policy)=>request({action:"test",channel,config,message,history});
        if(action==="compare"){
          const [before,after]=await Promise.all([simulate(active.config).catch(e=>({text:"Sin respuesta · "+e.message})),simulate(p)]);
          setBaseline(before.text);
          setAnswer(after);
        }else setAnswer(await simulate(p));
        setAsked(message);
        setMessage("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se completó la operación.");
    } finally { setBusy(undefined); }
  }

  return <div className={s.shell}>
    <div className={s.wrap}>
      <header className={s.heading}>
        <div className={s.logo}><Sparkles size={22} /></div>
        <div><h1>Centro de entrenamiento de Superbot</h1><p>Elige un canal, ajusta su comportamiento y prueba la conversación antes de publicar.</p></div>
        <a className={s.pill} href="/admin/mensajes/astra/calidad"><ShieldCheck size={16} /> Monitor de calidad</a>
        <a className={s.pill} href="/admin/mensajes/astra/aprendizaje"><GraduationCap size={16} /> Aprendizaje supervisado</a>
        <a className={s.pill} href="/admin/mensajes/astra/consumo">Consumo y costos</a>
        <a className={s.pill} href="/admin/mensajes/astra/ventas"><ShieldCheck size={16} /> Ventas</a>
      </header>
      <div className={s.toolbar}>
        <div className={s.channels} role="group" aria-label="Canal de venta">{channels.map(c => {
          const Icon = icons[c];
          return <button type="button" key={c} disabled={!!busy} aria-pressed={channel === c}
            onClick={() => { if (c !== channel) { clear(); setChannel(c); setMessage(""); setPrevious("");setDialog([]);setAsked(""); } }}>
            <Icon size={16} />{channelNames[c]}{!same(forms[c], saved[c][0].config) && <span aria-label="Cambios sin guardar">•</span>}
          </button>;
        })}</div>
        <div className={s.actions}>
          {dirty ? <button type="button" disabled={!!busy} onClick={() => update({...active.config,training:active.config.training})}>Deshacer</button> : <span>Versión {active.revision}</span>}
          <button className={s.main} type="button" disabled={!dirty || !!busy} onClick={() => void submit("save")}>
            <Save size={15} /> {busy === "save" ? "Guardando…" : "Guardar cambios"}</button>
        </div>
        {(error || notice) && <div className={error ? s.error : s.notice} role="status">{error || notice}</div>}
      </div>
      {!source.available && <p className={s.error}>Motor de sugerencias en pausa o sin configurar. Revisa Configuración.</p>}
      <div className={s.layout}>
      <nav className={s.rail} aria-label="Secciones de entrenamiento">
        <div className={s.channelStatus}>{running?"● Habilitado":"○ En pausa"} · {channelNames[channel]}</div>
        <select className={s.sectionPicker} aria-label="Sección de entrenamiento" disabled={!!busy} value={tab} onChange={e=>setTab(e.target.value as Tab)}>{tabs.map(t=><option key={t}>{t}</option>)}</select>
        {tabs.map((t,i)=>{const Icon=tabIcons[i];return <button type="button" key={t} disabled={!!busy} onClick={()=>setTab(t)} aria-pressed={tab===t}><Icon size={16}/>{t}</button>;})}
        {tab!=="Fotos y videos"&&<a href="#astra-prueba">Ir al simulador ↓</a>}
      </nav>
      <div className={s.workspace}>
      {tab === "Fotos y videos" ? <AstraVisualLibrary channel={channel} /> : <fieldset className={s.grid} disabled={!!busy}>
        <div className={s.stack} key={channel+tab}>
          {delivery&&<div className={s.liveState} role="status">
            <strong>{channelNames[channel]} · Versión {active.revision}</strong>
            <span>Respuestas verificadas · {running&&delivery.verified?"habilitadas":"en pausa"}</span>
            {delivery.cart!==undefined&&<span>Carrito por chat · {running&&delivery.cart?"habilitado":"en pausa"}</span>}
            {delivery.notice&&<b>{delivery.notice}</b>}
            {dirty&&<b>Tus cambios aún no se aplican a los clientes.</b>}
          </div>}
          {tab==="Reglas del canal"&&<BehaviorSettings channel={channel} p={p} active={active.config} update={update} example={text=>{
            clear();setDialog([]);setPrevious("");setAsked("");setMessage(text);
            document.getElementById("astra-prueba")?.scrollIntoView({block:"nearest"});
          }}/>}
          {tab==="Estrategia"&&<Strategy channel={channel} p={p} update={update}/>}
          {tab==="Campañas"&&<Campaigns channel={channel} p={p} update={update}/>}
          {tab==="Rendimiento"&&<Performance channel={channel}/>}
          {tab==="Reglas y pruebas"&&<RuleDirectory update={update} active={active.config} p={p} channel={channel} source={source} onEdit={name=>{const target=tabs.find(t=>t===name);if(target)setTab(target);}}/>}
          <Rules p={p} channel={channel} update={update} tab={tab}/>
          {tab === "Conocimiento" && <AstraSources channel={channel} config={p} source={source} />}
          {tab === "Versiones" && <section className={s.card}>
            <h2>Historial de {channelNames[channel]}</h2>
            <p>Las últimas 20 versiones y los valores iniciales. Recupera una versión para probarla y guárdala cuando estés conforme.</p>
            {saved[channel].map(v => <div key={v.revision} className={s.version}>
              <div className={s.row}><strong>{v.revision ? "Versión " + v.revision : "Valores iniciales"}</strong>
                <button type="button" disabled={same(v.config, p)} onClick={() => { update({...v.config,training:v.config.training}); setTab("Personalidad"); }}>
                  <ArchiveRestore size={15} /> Recuperar</button></div>
              <p>{v.date && peruTime(v.date) + " · "}{v.revision === active.revision ? "Vigente · " : ""}{v.config.enabled ? "Activa" : "Pausada"} · {v.config.rules.length} reglas propias · {v.config.matchPhoto && v.config.allProductPhotos ? "Hasta 10 fotos o enlace" : v.config.products + " productos"} · {v.config.photos} fotos internas</p>
            </div>)}
          </section>}
        </div>
        <section id="astra-prueba" className={s.lab + " " + s.card}>
          <div className={s.row}><h2><FlaskConical size={18} /> Simulador</h2><button type="button" onClick={()=>{clear();setDialog([]);setPrevious("");setMessage("");setAsked("");}}><RotateCcw size={14}/>Reiniciar</button></div>
          <p>{channelNames[channel]} · Sin envíos ni pedidos reales. Usa ejemplos sin datos personales. Algunas pruebas consumen tokens.</p>
          {dialog.map((m,i)=><div className={m.role==="user"?s.customer:s.bot} key={i}>{m.text}</div>)}
          <label>{answer||dialog.length?"Continuar como cliente":"Mensaje del cliente"}<textarea value={message} rows={3} maxLength={600} placeholder="¿Cuánto cuesta la mascota inteligente?"
            onChange={e => nextTurn(e.target.value)} /></label>
          <div className={s.examples}>{(answer||dialog.length?["La segunda","¿Qué incluye?","Está caro","Quiero tres"]:["¿Tienen ventiladores?", "Precio de N1368", "Parlantes JBL", "JBL bomboxs"]).map(m =>
            <button type="button" key={m} onClick={() => nextTurn(m)}>{m}</button>)}</div>
          {p.history > 0 && !dialog.length && !answer && <details><summary>Mensaje anterior del cliente <ChevronDown size={14} /></summary>
            <textarea aria-label="Mensaje anterior del cliente" rows={2} maxLength={600} value={previous}
              onChange={e => { clear(); setPrevious(e.target.value); }} />
          </details>}
          {dirty&&<><button type="button" className={s.add} disabled={!message.trim()||!source.available||!p.enabled||!!busy} onClick={()=>void submit("compare")}>{busy==="compare"?"Comparando…":"Comparar con la versión guardada"}</button><p>Usa dos pruebas con la misma consulta. La redacción puede variar.</p></>}
          <button type="button" className={s.main} disabled={!message.trim() || !source.available || !p.enabled || !!busy} onClick={() => void submit("test")}>
            <Sparkles size={16} />{busy === "test" ? "Preparando…" : "Probar respuesta"}</button>
          {!p.enabled && <p>Las sugerencias están pausadas en este canal.</p>}
          <div aria-live="polite">{answer && <><div className={s.customer}>{asked}</div>
          {baseline&&<div className={s.bot}><strong>Versión guardada · {active.revision}</strong><div>{baseline}</div></div>}
          <div className={s.result}>
            <strong><Check size={16} /> {baseline?"Con tus cambios":"Borrador de prueba"}</strong>
            {baseline===answer.text&&<p>Este ejemplo produce el mismo texto en ambas versiones.</p>}
            {answer.evidence.reason.startsWith("Regla propia ·")&&<p>Solo sugerencia para la asesora.</p>}
            {previewItems.length > 1 ? <ModelCards products={previewItems} /> : previewItems[0]?.photo
              ? <CatalogPhotoReply text={previewItems[0].caption ?? answer.text} photo={previewItems[0].photo} compact />
              : <div>{answer.text}</div>}
            <AstraEvidence evidence={answer.evidence} />
          </div>
          <div className={s.examples}><button type="button" onClick={()=>{setMessage(asked);clear();}}>Repetir consulta</button>
          <button type="button" disabled={p.rules.length>=20} onClick={()=>{setTab("Entrenamiento");update({rules:[...p.rules,{phrase:asked.slice(0,80),reply:""}]});}}>Crear regla con esta frase</button></div></>}</div>
          <div className={s.foot}>{source.model} · {dirty ? "Cambios sin guardar" : "Reglas vigentes"}</div>
        </section>
      </fieldset>}
      </div></div>
    </div>
  </div>;
}

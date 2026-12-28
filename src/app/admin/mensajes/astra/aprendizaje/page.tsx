import Image from "next/image";
import { requireMessagingOwner } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { lessonChannel } from "@/lib/astra-learning";
import { lessonImage, pendingLesson, scope, trialLesson } from "@/lib/astra-lesson-review";
import { salesChat } from "@/lib/astra-sales-links";
import { decide, reviewCase } from "./actions";
import s from "../calidad/quality.module.css";
import ui from "./review.module.css";

export const dynamic="force-dynamic";
export const metadata={title:"Aprendizaje supervisado | Astra"};
const path="/admin/mensajes/astra/aprendizaje";
const statuses={PENDING:"Pendientes",ACCEPTED:"Aprobadas",REJECTED:"Descartadas",REVOKED:"Revocadas"};
const notices={
  approve:"Corrección aprobada. Astra la comprobará en las próximas consultas de este canal.",
  reject:"Caso descartado. No se activó ninguna corrección.",
  revoke:"Corrección revocada. Ya no se aplicará.",
  stale:"No se guardó el cambio. Vuelve a abrir el caso y comprueba la ficha antes de aprobar.",
  missing:"No se encontró una consulta de modelo o foto apta para aprender en ese mensaje.",
};
const date=new Intl.DateTimeFormat("es-PE",{timeZone:"America/Lima",dateStyle:"medium",timeStyle:"short"});
type Params={status?:string;page?:string;id?:string;code?:string;notice?:string};

async function CaseReview({id,code}:Params) {
  const row=id && await pendingLesson(id);
  if(!row)return <article>El caso ya no está pendiente. <a href={path}>Volver a la lista</a></article>;
  const channel=lessonChannel(row.channel)!;
  const chat=salesChat({...row,channel});
  const photo=row.rule==="photo";
  const image=await lessonImage(row).catch(()=>undefined);
  const value=(typeof code==="string" ? code : row.productCode || "").trim().toUpperCase().slice(0,50);
  const trial=code && value && await trialLesson(row,value,image);
  const result=trial && !("error" in trial) ? trial : null;
  return <article>
    <header><b>{chat.name} · {date.format(row.createdAt)}</b><a href={chat.href} target="_blank" rel="noopener noreferrer">Abrir conversación ↗</a></header>
    <div className={ui.compare}>
      <div><small>Consulta del cliente</small>
        {photo ? image ? <Image unoptimized src={image.src} width={360} height={270} alt="Foto recibida del cliente"/> :
          <p role="alert">La imagen está protegida, ya fue revisada o no se pudo recuperar. No se puede aprobar.</p> :
          <h2>{row.original}</h2>}
        {row.productCode && <p>Código detectado en la respuesta de la asesora <b>{row.productCode}</b></p>}
      </div>
      <div><small>Ficha del catálogo</small>
        {result ? <>
          <Image unoptimized src={result.photo} width={360} height={270} alt={result.name}/>
          <b>{result.code} · {result.name}</b>
          <p>{result.price} · {result.stock} en stock</p>
        </> : <p>Busca el código en el catálogo. Al simular podrás comparar la ficha y comprobar si coincide con otros casos.</p>}
      </div>
    </div>
    {(!photo || image) && <form action={path} method="get">
      <input type="hidden" name="id" value={row.id}/>
      <label>Código del producto <input className={ui.code} name="code" required maxLength={49} defaultValue={value} placeholder="Ej. O802"/></label>
      <button className={ui.primary}>Simular corrección</button>
    </form>}
    {trial && "error" in trial && <p role="alert">{trial.error}</p>}
    {result && <>
      <p>Se verificó la ficha actual. {!result.sample
        ? "Este es el primer caso disponible para la simulación. Aún no hay otros ejemplos del canal para comparar."
        : !result.matches ? "Se revisaron "+result.sample+" ejemplos de otros chats del canal y ninguno coincide."
        : "De "+result.sample+" ejemplos de otros chats del canal en los últimos 30 días, "+result.matches+" coinciden con esta "+(photo?"foto":"consulta")+". A favor del código hay "+result.agreed+" y con otro código hay "+result.conflicts+"."}</p>
      {result.conflicts ? <p role="alert">Hay códigos en conflicto. Revisa los casos antes de aprobar.</p> :
        <form className={ui.approve} action={decide}>
          <input type="hidden" name="id" value={row.id}/>
          <input type="hidden" name="code" value={result.code}/>
          <input type="hidden" name="revision" value={result.revision}/>
          <label><input type="checkbox" required name="confirmed"/> Confirmo que corresponde a {result.code}{photo?" y que la imagen solo muestra el producto, sin datos personales ni comprobantes":""}.</label>
          <button className={ui.primary} name="action" value="approve">Aprobar para {chat.name}</button>
        </form>}
    </>}
    <form action={decide}><input type="hidden" name="id" value={row.id}/>
      <button name="action" value="reject">Descartar caso</button><a href={path}>Volver sin aprobar</a>
    </form>
  </article>;
}

export default async function LearningPage({searchParams}:{searchParams:Promise<Params>}) {
  await requireMessagingOwner();
  const params=await searchParams;
  const status=Object.hasOwn(statuses,params.status || "")?params.status!:"PENDING";
  const page=Math.min(10000,Math.max(1,Math.floor(Number(params.page))||1));
  const notice=params.notice && Object.hasOwn(notices,params.notice) && notices[params.notice as keyof typeof notices];
  const since=new Date(+new Date()-30*86400000);
  const [rows,totals,answered,suggestions]=await Promise.all([
    prisma.superBotCorrection.findMany({where:{...scope,status},orderBy:[{createdAt:"desc"},{id:"desc"}],skip:(page-1)*20,take:21}),
    prisma.superBotCorrection.groupBy({by:["status"],where:scope,_count:true}),
    prisma.astraDispatch.count({where:{state:"sent",createdAt:{gte:since}}}),
    prisma.superBotCorrection.count({where:{...scope,status:"PENDING",createdAt:{gte:since},productCode:{not:null}}}),
  ]);
  return <main className={s.board+" "+ui.page}>
    <header><a href="/admin/mensajes/astra">← Astra</a><a href="/admin/mensajes/astra/calidad">Monitor de calidad</a></header>
    <h1>Aprendizaje supervisado</h1>
    {notice && <div className={params.notice==="stale" || params.notice==="missing" ? s.warn : s.live} role="status">{notice}</div>}
    {params.id ? <CaseReview {...params}/> : <>
      <p>Astra propone casos cuando falta identificar un producto o una asesora señala otra ficha. Solo se activan con tu aprobación y en el canal de origen. Una foto debe coincidir exactamente. El precio y el stock se consultan de nuevo.</p>
      <section className={ui.stats} aria-label="Actividad">
        <div><strong>{answered}</strong>Envíos automáticos registrados en 30 días</div>
        <div><strong>{suggestions}</strong>Pendientes con código de asesora</div>
        <div><strong>{totals.find(t=>t.status==="ACCEPTED")?._count || 0}</strong>Correcciones aprobadas</div>
      </section>
      <small>Los envíos registrados no miden aciertos. Los pendientes se conservan hasta 30 días.</small>
      <nav>{Object.entries(statuses).map(([key,label])=><a key={key} aria-current={key===status} href={path+"?status="+key}>{label} · {totals.find(t=>t.status===key)?._count || 0}</a>)}</nav>
      {!rows.length && <article><b>No hay casos en esta vista.</b><p>El monitor revisa las conversaciones y espera 15 minutos para recoger una posible corrección. También puedes abrir un caso desde una alerta de calidad.</p></article>}
      {rows.slice(0,20).map(row=>{
        const chat=salesChat({...row,channel:lessonChannel(row.channel)!});
        return <article key={row.id}>
          <header><b>{row.original}</b><small>{chat.name} · {date.format(row.createdAt)}</small></header>
          <p>{row.productCode ? (status==="PENDING"?"Sugerencia de la asesora · ":"Producto · ")+row.productCode : "Sin código confirmado"}
            {status==="ACCEPTED" && " · "+row.preview}{row.reviewedAt && " · Revisada el "+date.format(row.reviewedAt)}</p>
          <form action={status==="PENDING"?reviewCase:decide}>
            <input type="hidden" name="id" value={row.id}/>
            {status==="PENDING" && <button className={ui.primary}>{row.rule==="photo"?"Revisar foto":"Revisar consulta"}</button>}
            {status==="ACCEPTED" && <><label><input type="checkbox" name="confirmed" required/> Confirmo la revocación</label><button name="action" value="revoke">Revocar</button></>}
            <a href={chat.href} target="_blank" rel="noopener noreferrer">Abrir chat ↗</a>
          </form>
        </article>;
      })}
      <nav>{page>1 && <a href={path+"?status="+status+"&page="+(page-1)}>← Anterior</a>}
        {rows.length>20 && <a href={path+"?status="+status+"&page="+(page+1)}>Siguiente →</a>}</nav>
    </>}
  </main>;
}

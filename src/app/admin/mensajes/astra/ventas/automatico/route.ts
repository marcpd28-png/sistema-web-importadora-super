import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import QRCode from "qrcode";
import { getMessagingOwnerSession } from "@/lib/auth";
import { salesBridge } from "@/lib/sales-vps-socket";

export const dynamic = "force-dynamic";
const secure = {
  "Cache-Control":"private, no-store, max-age=0",
  "X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer",
  "X-Frame-Options":"DENY","X-Robots-Tag":"noindex, nofollow",
};
const denied=()=>new Response(null,{status:403,headers:secure});

// No storefront scripts, analytics, third-party QR generators or session recording on the pairing page.
export async function GET(){
  if(!await getMessagingOwnerSession())return denied();
  const nonce=randomUUID();
  return new Response(`<!doctype html><html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>WhatsApp automático · Importaciones Super</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui;color:#16283d;background:#f2f5f8}
main{margin:clamp(16px,6vw,76px) auto;max-width:690px;padding:0 16px}
a{color:#124882;font-weight:600;text-decoration:none}article{border:1px solid #d9e2eb;background:white;border-radius:20px;padding:clamp(18px,5vw,36px);margin-top:18px}
h1{font-size:clamp(25px,5vw,34px);letter-spacing:-.04em;margin:0}h2{font-size:17px;margin:20px 0 5px}p{margin:6px 0 12px}small{display:block;color:#47596f}#state{font-weight:650;color:#07594b;background:#e7f6ef;border-radius:10px;padding:12px 14px}
button{border:0;border-radius:10px;background:#076955;color:white;font:600 16px system-ui;padding:13px 18px;cursor:pointer;margin:10px 6px 0 0}
#pause{background:#324960}img{max-width:100%;height:auto;display:block;margin:auto}[hidden]{display:none!important}
hr{border:0;border-top:1px solid #d9e2eb;margin:22px 0}#notice,#review{color:#913400;overflow-wrap:anywhere}
</style><main><a href="/admin/mensajes/astra/ventas">← Canal de ventas</a><article>
<h1>WhatsApp automático</h1><p>💲*Ventas* tienda virtual 🦁</p>
<p id="state" role="status">Consultando el VPS…</p>
<div id="setup" hidden><h2>Vincula la cuenta de ventas</h2>
<p>En el teléfono de la cuenta que pertenece al grupo, abre WhatsApp → Dispositivos vinculados → Vincular un dispositivo. Escanea aquí el QR y mantenlo privado.</p>
<small>Se vinculará una sesión de WhatsApp en el VPS con acceso a la cuenta. La conexión usa una biblioteca no oficial. WhatsApp podría interrumpirla o restringir la cuenta.</small>
<button id="link" hidden>Mostrar QR y activar la prueba</button>
<img hidden id="code" alt="QR privado para vincular el teléfono con el VPS" width="352" height="352"></div>
<p id="notice" role="alert"></p><hr>
<h2>Prueba de envío</h2><p id="test">Al vincular la cuenta se enviará una prueba al grupo con una cotización PDF y un comprobante de ejemplo.</p>
<h2>Pagos confirmados</h2>
<p>Después de la prueba se enviarán los pedidos nuevos, incluidos los datos del cliente, el despacho, los productos, la operación de pago y los dos adjuntos. No se enviarán ventas anteriores a la activación.</p>
<p id="stats"></p><p id="review"></p>
<small id="last"></small>
<button id="pause" hidden>Pausar envíos</button>
</article></main>
<script nonce="${nonce}">
const el=id=>document.getElementById(id);
let paused=false,busy=false,show=false;
function hideQR(){el("code").hidden=true;el("code").removeAttribute("src")}
const labels={offline:"Esperando vinculación",connecting:"Conectando con WhatsApp…",qr:"Escanea el QR desde tu teléfono",checking:"Verificando el grupo…",account:"La cuenta no coincide con la vinculada",group:"No se encontró un único grupo de ventas con el nombre e identificador esperados",online:"WhatsApp conectado"};
async function refresh(action){
 if(busy)return;
 busy=true;
 try{
  const r=await fetch(location.pathname,{method:"POST",cache:"no-store",headers:{"X-Super-Ventas":"1","Content-Type":"application/json"},body:JSON.stringify({action})});
  if(!r.ok)throw Error(r.status===403?"Acceso restringido. Revisa tu sesión de administrador.":"No hay conexión con el servicio del VPS.");
  const s=await r.json();
  if(s.denied)throw Error("Solo el administrador que inició la vinculación puede gestionarla.");
  paused=s.paused;
  el("notice").textContent=(!s.feed || Date.now()-s.feed.updated>180000)?"El proceso de ventas no ha informado su estado recientemente.":"";
  el("setup").hidden=!["offline","qr","connecting"].includes(s.status);
  el("link").hidden=s.status==="connecting"||!!s.image;
  if(s.image){el("code").src=s.image;el("code").hidden=false}else hideQR();
  el("state").textContent=(labels[s.status]||"Sin conexión")+(paused?" · En pausa":s.since && s.status==="online"?" · Envío activo":"");
  el("pause").hidden=!s.managed;
  el("pause").textContent=paused?"Reanudar envíos":"Pausar envíos";
  el("test").textContent=s.test==="sent"?"WhatsApp confirmó la recepción del PDF y la imagen de prueba.":s.busy && !s.since?"Enviando la prueba…":s.test==="pending"?"Al vincular la cuenta se enviará una prueba al grupo con una cotización PDF y un comprobante de ejemplo.":"Revisa el grupo antes de reintentar. Falta confirmar al menos un adjunto. Las ventas automáticas están bloqueadas.";
  const counts=Object.fromEntries((s.feed?.counts||[]).map(c=>[c.status,c.count]));
  el("stats").textContent=s.since?"Enviados "+(counts.sent||0)+" · En espera "+(counts.waiting||0)+" · En revisión "+((counts.review||0)+(counts.sending_pdf||0)+(counts.sending_proof||0)):"";
  el("review").textContent=(s.feed?.review||[]).map(o=>(o.number||"Pedido")+" · "+(o.status==="review"?"Revisar venta y archivos":o.status==="sending_pdf"?"Verificar envío del PDF":"Verificar envío del comprobante")).join(" / ");
  el("last").textContent=s.last?"Último intento · "+new Date(s.last.modified).toLocaleString("es-PE",{timeZone:"America/Lima"})+" (Lima)":"";
 }catch(e){hideQR();el("state").textContent="Sin confirmar";el("notice").textContent=e.message;}
 finally{busy=false;}
}
el("link").onclick=()=>{show=true;refresh("pair")};
el("pause").onclick=()=>refresh(paused?"resume":"pause");
document.addEventListener("visibilitychange",()=>{if(document.hidden)hideQR();else refresh(show?"qr":"status")});
setInterval(()=>{if(!document.hidden)refresh(show?"qr":"status")},3000);
refresh("status");
</script></html>`,{headers:{...secure,"Content-Type":"text/html; charset=utf-8",
    "Content-Security-Policy":"default-src 'none'; connect-src 'self'; img-src data:; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}});
}

export async function POST(request:Request){
  const session=await getMessagingOwnerSession();
  if(!session || request.headers.get("origin")!=="https://tiendavirtualsuper.com" ||
    request.headers.get("x-super-ventas")!=="1" || Number(request.headers.get("content-length"))>128)return denied();
  const action=(await request.json().catch(()=>null))?.action;
  if(!["status","pair","qr","pause","resume"].includes(action))return denied();
  try{
    const {qr,...state}=await salesBridge({action,user:session.userId});
    const feed=await readFile("/var/lib/super-ventas-feed/status.json","utf8").then(s=>JSON.parse(s)).catch(()=>null);
    const image=qr?await QRCode.toDataURL(qr,{width:440,margin:4,errorCorrectionLevel:"M"}):null;
    return Response.json({...state,feed,image},{headers:secure});
  }catch{return new Response(null,{status:503,headers:secure});}
}

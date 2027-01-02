"use client";

import { customerLookup } from "./customer-lookup";
import { useSwipeReply } from "@/components/use-swipe-reply";
import { storeMessageReply, type MessageReply } from "@/lib/message-reply";
import Link from "next/link";
import Image from "next/image";
import { PhotoViewer, ProductPhoto, type PhotoDetails } from "./product-photo";
import { useChatPhoto } from "@/components/use-chat-photo";
import { Fragment, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type ReactNode } from "react";
import {
  ArrowLeft, ArrowUpRight, Bell, BellRing, BookOpen, CheckCheck, ChevronLeft, ChevronRight, CircleAlert, Clock3,
  EllipsisVertical, Globe2, Headset, ImagePlus, MapPin, MessageCircleMore, Minus, Motorbike, Music2, Package, Plus, RotateCcw, SendHorizontal,
  Reply, ShoppingCart, Smile, Store, Trash2, Truck, UserRound, X, Zap,
} from "lucide-react";
import { getPublicProductName } from "@/lib/product-name";
import type { ShopAssistantProductCard, ShopAssistantReply } from "@/lib/shop-assistant-types";
import { orderUnitPrice as linePrice, limaDelivery, shalomDelivery, type WebOrder } from "@/lib/web-order";
import { ShalomTransfer } from "./entrega/ShalomTransfer";
import { shalomFee, storePickup, type Destination } from "@/lib/delivery-quote";
import { isMetroDistrict, shalomOffices } from "@/lib/shalom-directory";
import dynamic from "next/dynamic";
const ShalomCheckout = dynamic(() => import("./entrega/ShalomCheckout"));
const DistrictCheckout = dynamic(() => import("./entrega/LocalCheckout").then(m => m.DistrictCheckout));
const PickupLocation = dynamic(() => import("./entrega/LocalCheckout").then(m => m.PickupLocation));
import { WebOrderReceipt } from "./web-order-receipt";
import { chatOrderHeading, chatOrderReferences } from "@/lib/chat-order-code";
import { PaymentImage, PaymentSheet } from "./payment-sheet";
import { QuoteFile } from "./quote-file";
import { currentCartProducts } from "./current-cart-products";
import { AssistantCatalog } from "./assistant-catalog";
import { WebVoiceControl, SentVoice, type SendVoice } from "./web-voice-control";
import { useWebChat } from "./use-web-chat";
import { CustomerCalls, CustomerIncomingCall } from "@/components/web-call";
import { ChatAlertSettings, JoinAlerts, notificationSession, requestChatPermission, supportHint, useChatAlerts } from "./call-alerts";
import { ChatInstallGuide, InstallChoice, useChatInstall } from "./chat-install";
import { savedWebSession, webSession, webChatReadyKey } from "@/lib/web-assistant-session";
import { webContactSchema, contactHint } from "@/lib/web-contact";
import { readStoreVisitorProfile, saveStoreVisitorProfile, type StoreVisitorProfile } from "@/lib/store-visitor-profile";
import { catalogPhotoCode } from "@/lib/telegram-product-image";
import { galleryGroups, galleryIntro, gallerySelectionLabel, withoutGalleryClosing } from "@/lib/web-catalog";
import { webPreviewSize, webBrowseFilter } from "@/lib/astra-catalog-search";
import { catalogDraft, isShippingPaymentMenu, shippingPaymentMenu, webPrompts, webBotName as customerBotName, webFirstName, webWelcome, visibleWebMessages } from "@/lib/web-assistant-shortcuts";
import { STORE_ORDER_HASH } from "./cart-events";
import { announceCartAddition, dismissCartFeedback } from "./cart-feedback";
import { CartUnitStepper } from "./cart-unit-stepper";
import { isCartStoreHydrated, rehydrateCartStore, useCartStore } from "./cart-store";
import { trackStoreEvent } from "@/lib/store-analytics-client";
import { MessageText, ProductActions } from "./store-assistant";
import styles from "./assistant-workspace.module.css";

type ChatMessage = ShopAssistantReply & {
  advisorPhotoOnly?: boolean;
  photoOnly?: boolean;
  webFile?:{url:string;type:string};webQuote?:string;
  replyTo?: MessageReply;
  replyKind?: "TEXT" | "IMAGE";
  senderType?: "AGENT" | "BOT";
  id: string;
  role: "user" | "assistant";
  createdAt: string;
  agent?: boolean;
  webOrder?: WebOrder;
  voiceId?: string;
  photoId?: string;
  status?: "pending" | "failed";
};
type AssistantWorkspaceProps = { businessName: string; currencySymbol: string; initialCatalog: boolean };
type CheckoutMode = "pickup" | "courier" | "lima" | "shalom";
const deliveryOptions = [
  { mode: "lima", label: "Lima y Callao · Motorizado", Icon: Motorbike },
  { mode: "shalom", label: "Shalom · Lima y provincias", Icon: Package },
  { mode: "courier", label: "Enviar mi propio motorizado", Icon: Motorbike },
  { mode: "pickup", label: "Recojo en nuestra tienda", Icon: Store },
] as const;
const pickupMode = (mode: string) => mode === "pickup" || mode === "courier";
type Overlay = "customerTools" | "catalog" | "order" | "cartShalom" | "proposalShalom" | CheckoutMode | "menu" | "prompts" | "contact" | "alerts" | PhotoDetails;

const quickPrompts = [
  [shippingPaymentMenu.label, Truck],
  ["Ubicación", MapPin], ["Horarios", Clock3],
] as const;

const publicPrompts = [["Ver catálogo", BookOpen], ["Mi selección", ShoppingCart], ...quickPrompts] as const;

function StoreLocationLink() {
  return <a href={storePickup.map} target="_blank" rel="noopener noreferrer"
    aria-label={`Abrir ${storePickup.address} en Google Maps`}
    style={{display:"flex",alignItems:"center",gap:12,width:"min(72vw,300px)",maxWidth:"100%",margin:"5px 0 16px",
      padding:12,borderRadius:12,border:"1px solid #cde3dc",background:"#f1f9f6",color:"#163d36",textDecoration:"none"}}>
    <span aria-hidden="true" style={{display:"grid",placeItems:"center",flexShrink:0,width:46,height:46,
      borderRadius:14,background:"#d5ede5",color:"#006953"}}><MapPin size={26}/></span>
    <span style={{display:"grid",gap:3}}>
      <strong>Importaciones Super</strong>
      <span style={{fontSize:14}}>{storePickup.address}</span>
      <span style={{display:"flex",alignItems:"center",gap:4,color:"#006953",fontWeight:600,fontSize:14}}>
        Abrir en Google Maps <ArrowUpRight size={16} aria-hidden="true"/>
      </span>
    </span>
  </a>;
}
const profilePhoto = "/brand/importaciones-super-dayana.png";
const messageTime = new Intl.DateTimeFormat("es-PE", { hour: "2-digit", minute: "2-digit", hour12: false });

function newId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // A phone opening a local HTTP preview may only have getRandomValues.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return Array.from(bytes, (byte, index) =>
    ([4, 6, 8, 10].includes(index) ? "-" : "") + byte.toString(16).padStart(2, "0")
  ).join("");
}

function dayLabel(date: Date) {
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return "Hoy";
  today.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Ayer";
  return date.toLocaleDateString("es-PE", { day: "numeric", month: "long", year: "numeric" });
}

function money(value: number, symbol: string) {
  return `${symbol} ${value.toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function Modal({ title, variant, close, children, dismissible = true }: {
  title: string;
  variant: "sheet" | "menu" | "deliveryEditor";
  close: () => void;
  children: ReactNode;
  dismissible?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const startY = useRef(0);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} className={`${styles.modal} ${styles[variant]}`} aria-label={title}
      onCancel={event => { event.preventDefault(); close(); }} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div>
        {variant === "sheet" && (
          <div className={styles.grip} aria-hidden="true"
            onTouchStart={event => { startY.current = event.touches[0].clientY; }}
            onTouchEnd={event => { if (event.changedTouches[0].clientY - startY.current > 42) close(); }} />
        )}
        {variant === "sheet" && dismissible && (
          <button type="button" className={styles.close} onClick={close} aria-label="Cerrar">
            <X size={22} />
          </button>
        )}
        {children}
      </div>
    </dialog>
  );
}

function OfficialStoreName({ name }: { name: string }) {
  const label = name.trim();
  const lastWord = label.lastIndexOf(" ") + 1;
  const badge = (
    <svg className={styles.officialBadge} viewBox="0 0 26 26" width="18" height="18"
      role="img" aria-label="Tienda oficial" focusable="false">
      <title>{"Tienda oficial de " + label}</title>
      <path fill="#25d366" d="M12.2 0.89Q13 -0.15 13.8 0.89L14.66 2.01Q15.45 3.05 16.64 2.5
        L17.92 1.91Q19.11 1.36 19.33 2.65L19.57 4.04Q19.8 5.33 21.11 5.39
        L22.51 5.46Q23.82 5.53 23.42 6.78L22.99 8.12Q22.58 9.37 23.71 10.03
        L24.93 10.75Q26.05 11.41 25.12 12.33L24.11 13.32Q23.18 14.24 23.86 15.35
        L24.61 16.55Q25.3 17.66 24.04 18.04L22.69 18.45Q21.44 18.82 21.53 20.13
        L21.63 21.54Q21.72 22.84 20.43 22.59L19.05 22.33Q17.76 22.08 17.24 23.28
        L16.67 24.57Q16.15 25.77 15.12 24.95L14.02 24.07Q13 23.25 11.98 24.07
        L10.88 24.95Q9.85 25.77 9.33 24.57L8.76 23.28Q8.24 22.08 6.95 22.33
        L5.57 22.59Q4.28 22.84 4.37 21.54L4.47 20.13Q4.56 18.82 3.31 18.45
        L1.96 18.04Q0.7 17.66 1.39 16.55L2.14 15.35Q2.82 14.24 1.89 13.32
        L0.88 12.33Q-0.05 11.41 1.07 10.75L2.29 10.03Q3.42 9.37 3.01 8.12
        L2.58 6.78Q2.18 5.53 3.49 5.46L4.89 5.39Q6.2 5.33 6.43 4.04
        L6.67 2.65Q6.89 1.36 8.08 1.91L9.36 2.5Q10.55 3.05 11.34 2.01Z" />
      <path d="M7.8 13.3 11.5 17 18.3 9.8" fill="none" stroke="white" strokeWidth="2.55"
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
  return <strong>
    {label.slice(0, lastWord)}<span className={styles.nameEnd}>{label.slice(lastWord)}{badge}</span>
  </strong>;
}

function StoreProfilePhoto({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className={styles.profileViewer} aria-label="Foto de perfil de Importaciones Super"
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <header>
      <OfficialStoreName name="Importaciones Super" />
      <button type="button" aria-label="Cerrar foto de perfil" onClick={close}><X size={24} /></button>
    </header>
    <Image unoptimized className={styles.brandPoster} src={profilePhoto}
      alt="Importaciones Super · asesora comercial Dayana" width={1254} height={1254} />
  </dialog>;
}

function ProductCarousel({ products, currencySymbol, onPreview, latest }: {
  products: ShopAssistantProductCard[];
  currencySymbol: string;
  onPreview: (photo: PhotoDetails) => void;
  latest: boolean;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [atEnd, setAtEnd] = useState(false);
  const [visible, setVisible] = useState(1);

  useEffect(() => {
    const row = track.current!;
    const update = () => {
      const first = row.children[0] as HTMLElement;
      const second = row.children[1] as HTMLElement | undefined;
      const step = second ? second.offsetLeft - first.offsetLeft : 0;
      const end = row.scrollWidth - row.clientWidth - row.scrollLeft <= 1;
      const perView = step ? Math.max(1, Math.floor((row.clientWidth - first.offsetLeft) / step)) : 1;
      setVisible(perView);
      setIndex(end ? Math.max(0, row.children.length - perView) : step ? Math.round(row.scrollLeft / step) : 0);
      setAtEnd(end);
    };
    const observer = new ResizeObserver(update);
    observer.observe(row);
    row.addEventListener("scroll", update);
    return () => {
      observer.disconnect();
      row.removeEventListener("scroll", update);
    };
  }, []);

  function move(delta: number) {
    const row = track.current!;
    const card = row.children[index + delta] as HTMLElement | undefined;
    if (card) row.scrollTo({ left: card.offsetLeft - (row.children[0] as HTMLElement).offsetLeft });
  }

  return (
    <section className={styles.carousel} aria-label="Productos disponibles" aria-roledescription="carrusel"
      data-latest-photo={latest || undefined}>
      <div className={styles.track} ref={track}>
        {products.map((product) => {
          const name = getPublicProductName(product.name);
          return (
            <article key={product.id} className={styles.card}>
              <ProductPhoto variant="card" src={product.imageUrl} title={name} code={product.code} onPreview={onPreview} />
              {product.imageUrl ? <AddPhotoToCart code={product.code}/> : <ProductActions product={product} carousel>
                {quantity => {
                  const wholesale = product.wholesalePriceValue !== null && product.wholesalePriceValue > 0
                    && quantity >= product.wholesaleMinQty;
                  const price = wholesale ? product.wholesalePriceValue! : product.unitPriceValue;
                  return (
                    <div className={styles.productInfo}>
                      <h2 title={name}>{name}</h2>
                      <div>
                        <strong>{money(price, currencySymbol)}{wholesale && " c/u"}</strong>
                        <small data-stock={product.stockUnits > 0}>{product.availabilityLabel}</small>
                      </div>
                      {wholesale ? <p>Por mayor · {quantity} unid. por {money(quantity * price, currencySymbol)}</p>
                        : product.wholesalePriceValue !== null && (
                          <p>Desde {product.wholesaleMinQty} unid. a {money(product.wholesalePriceValue, currencySymbol)} c/u</p>
                        )}
                    </div>
                  );
                }}
              </ProductActions>}
            </article>
          );
        })}
      </div>
      {products.length > 1 && !(index === 0 && atEnd) && (
        <div className={styles.navigation}>
          <button type="button" onClick={() => move(-1)} disabled={index === 0} aria-label="Ver modelos anteriores"><ChevronLeft size={19} /></button>
          <span aria-live="polite">{index + 1}{visible > 1 && `–${Math.min(products.length, index + visible)}`} de {products.length}</span>
          <button type="button" onClick={() => move(1)} disabled={atEnd} aria-label="Ver más modelos"><ChevronRight size={19} /></button>
        </div>
      )}
    </section>
  );
}

function FilePreview({file}:{file:File}){
  const attach = useCallback((node: HTMLImageElement | HTMLMediaElement | HTMLAnchorElement | null) => {
    if (!node) return;
    const url = URL.createObjectURL(file);
    if (node instanceof HTMLAnchorElement) node.href = url;
    else node.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const style={display:"block",width:"min(100%,310px)",maxHeight:"38dvh",borderRadius:10,objectFit:"contain"} as const;
  // The private file only has a browser-local blob URL while this element is mounted.
  // eslint-disable-next-line @next/next/no-img-element
  if(file.type.startsWith("image/"))return <img data-reply-image ref={attach} width={320} height={320} alt={file.name} style={{...style,height:"auto"}}/>;
  if(file.type.startsWith("audio/"))return <audio style={style} controls ref={attach}/>;
  if(file.type.startsWith("video/"))return <video playsInline style={style} controls ref={attach}/>;
  return <a style={{textDecoration:"underline",color:"#007660",overflowWrap:"anywhere"}} ref={attach} download={file.name}>📎 {file.name}</a>;
}
function SentWebFile({path,session}:{path:string;session:string}){
  const [file,setFile]=useState<File>(),[error,setError]=useState(false),[loading,setLoading]=useState(false);
  async function load(){
    if(!/^\/asistente\/prueba-astra\/recursos\?file=[a-f0-9-]{36}$/.test(path))return;
    setLoading(true);
    try{const res=await fetch(path,{headers:{"x-web-session":session},redirect:"error",cache:"no-store"});
      if(!res.ok)throw Error();const blob=await res.blob();setFile(new File([blob],res.headers.get("x-file-name")||"archivo",{type:blob.type}));
    }catch{setError(true);}finally{setLoading(false);}
  }
  return file?<FilePreview file={file}/>:<button type="button" style={visualButton} disabled={loading} onClick={()=>void load()}>{loading?"Cargando…":error?"Reintentar descarga":"📎 Abrir archivo"}</button>;
}
const requestLink=/https:\/\/tiendavirtualsuper\.com\/asistente#cotizar-(envio|producto)/;
function FreightRequest({send,busy,initial=false}:{send:(text:string)=>void;busy:boolean;initial?:boolean}){
  const [open,setOpen]=useState(initial),[item,setItem]=useState(""),[qty,setQty]=useState("1"),[method,setMethod]=useState(""),[dest,setDest]=useState("");
  const needsDestination = method === "lima" || method === "shalom";
  const field={border:"1px solid #b8cfc8",borderRadius:10,background:"white",color:"#153933",padding:12,minHeight:44,width:"100%",fontSize:16} as const;
  return <div style={{maxWidth:"94%",width:310,marginBottom:10}}><button type="button" style={visualButton} onClick={()=>setOpen(true)}><Truck size={18}/>Cotizar sin carrito</button>
    {open&&<Modal title="Solicitar cotización" variant="sheet" close={()=>setOpen(false)}>
      <form style={{display:"grid",gap:12}} onSubmit={e=>{e.preventDefault();if(busy||!item.trim()||!method||!qty||needsDestination&&!dest.trim())return;
        send("Solicito cotización de "+qty+" × "+item.trim()+" · "+deliveryOptions.find(option => option.mode === method)!.label+(needsDestination?" · "+dest.trim():""));setOpen(false);}}>
        <h2>Solicitar cotización</h2><label>Producto o código<input style={field} required maxLength={100} value={item} onChange={e=>setItem(e.target.value)}/></label>
        <label>Cantidad<input style={field} type="number" inputMode="numeric" required min={1} max={9999} value={qty} onChange={e=>setQty(e.target.value)}/></label>
        <label>¿Cómo lo recibirás?<select style={field} value={method} required onChange={e=>{setMethod(e.target.value);setDest("");}}><option value="">Elige una opción</option>{deliveryOptions.map(option => <option key={option.mode} value={option.mode}>{option.label}</option>)}</select></label>
        {needsDestination&&<label>{method==="lima"?"Distrito de Lima o Callao":"Distrito y agencia Shalom"}<input style={field} maxLength={140} required value={dest} onChange={e=>setDest(e.target.value)}/></label>}
        <small>Un asesor confirmará el costo antes del pago. Esta consulta no crea un pedido.</small>
        <button type="submit" style={visualButton} disabled={busy}>Enviar consulta al chat</button><button type="button" onClick={()=>setOpen(false)}>Cancelar</button>
      </form></Modal>}
  </div>;
}
async function snapshots(file:File,body:FormData){
  const video=document.createElement("video"),url=URL.createObjectURL(file);
  video.muted=true;video.playsInline=true;video.preload="auto";
  const wait=(name:string)=>new Promise<void>((resolve,reject)=>{
    const finish=(ok:boolean)=>{clearTimeout(timer);video.removeEventListener(name,ready);video.removeEventListener("error",fail);if(ok)resolve();else reject();};
    const ready=()=>finish(true),fail=()=>finish(false),timer=window.setTimeout(fail,3500);
    video.addEventListener(name,ready);video.addEventListener("error",fail);
  });
  try{
    const meta=wait("loadedmetadata");video.src=url;await meta;
    if(!Number.isFinite(video.duration)||!video.duration)return;
    const canvas=document.createElement("canvas"),scale=Math.min(1,1100/Math.max(video.videoWidth,video.videoHeight));
    canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale);
    for(const f of [0.15,0.5,0.85]){
      const ready=wait("seeked");video.currentTime=f*video.duration;await ready;
      canvas.getContext("2d")?.drawImage(video,0,0,canvas.width,canvas.height);
      const jpg=await new Promise<Blob|null>(done=>canvas.toBlob(done,"image/jpeg",0.85));if(jpg)body.append("frame",jpg,"frame.jpg");
    }
  }catch{/* Algunos códecs móviles no permiten extraer cuadros. */}finally{video.removeAttribute("src");video.load();URL.revokeObjectURL(url);}
}

const QuestionContext = createContext<((text:string, code:string) => void) | null>(null);

function ProductQuestion({code, busy}: {code:string; busy?:boolean}) {
  const send=useContext(QuestionContext);
  const [open,setOpen]=useState(false);
  const [name,setName]=useState("");
  const [value,setValue]=useState("");
  const field=useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{
    if(!open)return;
    field.current?.focus();
    let active=true;
    void currentCartProducts([code]).then(({products})=>{
      const product=products.find(p=>p.code===code && p.isVisible);
      if(active && product)setName(getPublicProductName(product.name));
    }).catch(()=>{});
    return ()=>{active=false;};
  },[code,open]);
  if(!send)return null;
  return <>
    <button type="button" disabled={busy} aria-expanded={open}
      style={{...visualButton,flex:"1 1 92px",background:"#e0f4ed",color:"#005846"}}
      onClick={()=>setOpen(!open)}>Preguntar</button>
    {open && <form className={styles.productQuestion} onSubmit={event=>{
      event.preventDefault();
      if(busy || !value.trim())return;
      send(value.trim(),code);
      setValue("");
      setOpen(false);
    }}>
      <label>
        <strong>{name || "Pregunta sobre este producto"}</strong>
        <textarea ref={field} value={value} onChange={event=>setValue(event.target.value)}
          aria-label="Pregunta sobre este producto" placeholder="¿Qué te gustaría saber?" rows={2} maxLength={160} required/>
      </label>
      <button type="submit" disabled={busy || !value.trim()} style={visualButton}>Enviar pregunta</button>
    </form>}
  </>;
}

function AddPhotoToCart({code, busy}: {code:string; busy?:boolean}) {
  const unit = useCartStore(state => state.items.find(item => item.code === code && item.mode === "unit"));
  const boxes = useCartStore(state => state.items.find(item => item.code === code && item.mode === "box"));
  const reserved = boxes ? boxes.quantity * (boxes.unitsPerBox || boxes.stockUnits) : 0;
  const pending=useRef(false);
  const live=useRef(true);
  const [status,setStatus]=useState("");
  useEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  useEffect(()=>{if(!status || status==="Consultando…")return;
    const timer=window.setTimeout(()=>setStatus(""),2300);return ()=>window.clearTimeout(timer);
  },[status]);
  async function add(){
    if(busy||pending.current)return;
    pending.current=true;setStatus("Consultando…");
    try{
      if(!isCartStoreHydrated())await rehydrateCartStore();
      const {products}=await currentCartProducts([code]);
      if(!live.current)return;
      const product=products.find(p=>p.code===code);
      if(!product?.isVisible||!product.hasPhoto||!Number.isSafeInteger(product.stockUnits)||product.stockUnits<1){setStatus("Sin disponibilidad");return;}
      if(!Number.isFinite(product.unitPrice)||product.unitPrice<=1){setStatus("Consulta el precio en el chat");return;}
      const cart=useCartStore.getState();
      const related=cart.items.filter(i=>i.code===code||i.id===product.id);
      if(related.some(i=>i.id!==product.id||i.code!==code)){setStatus("Revisa tu carrito");return;}
      const units=related.reduce((sum,i)=>sum+i.quantity*(i.mode==="box"?(product.unitsPerBox||product.stockUnits):1),0);
      if(units>=product.stockUnits){setStatus("Máximo disponible en tu carrito");return;}
      const before=related.find(i=>i.mode==="unit")?.quantity??0;
      cart.addItem(product,"unit",1);
      if(useCartStore.getState().items.find(i=>i.id===product.id&&i.mode==="unit")?.quantity!==before+1){setStatus("Revisa tu carrito");return;}
      setStatus("");
      announceCartAddition({ productName: `${code} · ${getPublicProductName(product.name)}`, quantity: 1 });
      try{trackStoreEvent("add_to_cart",{productCode:code});}catch{/* La medición es opcional. */}
    }catch{setStatus("Reintentar");}finally{pending.current=false;}
  }
  return <div style={{display:"flex",flexWrap:"wrap",gap:6,marginTop:5}}>
    <ProductQuestion code={code} busy={busy}/>
    {unit ? <>
      <CartUnitStepper item={unit} disabled={busy || status === "Consultando…"}
        canIncrease={unit.quantity + reserved < unit.stockUnits}
        onIncrease={() => void add()} onDecrease={() => { setStatus(""); dismissCartFeedback(); }} />
      {status && status !== "Consultando…" && <small role="status" style={{flexBasis:"100%"}}>{status}</small>}
    </> : <button type="button" style={{...visualButton,flex:"1 1 92px",background:"#007660"}}
      disabled={busy||status==="Consultando…"} aria-live="polite" onClick={()=>void add()}>{status||"Agregar"}</button>}
  </div>;
}

function Quote({ reply }: { reply: MessageReply }) {
  const author = reply.senderType === "CUSTOMER" ? "Tú" : reply.senderType === "BOT" ? customerBotName : "Asesor";
  return <blockquote className={styles.quote}><strong>{author}</strong><span>{reply.content}</span></blockquote>;
}

function Bubble({ message, sessionId, onPreview, onReply, latest, busy }: {
  busy?: boolean;
  onReply?: (target: MessageReply) => void;
  message: ChatMessage; sessionId?: string | null; onPreview?: (photo: PhotoDetails) => void; latest?: boolean;
}) {
  const outgoing = message.role === "user";
  const menuImage = !outgoing && message.meta?.intent === shippingPaymentMenu.intent;
  const productCode=!outgoing && message.agent && !message.webOrder && !message.paymentSheet && !message.proofFor && !message.erpDocument && !message.webFile && !message.webQuote && message.catalogPhoto ? catalogPhotoCode(message.catalogPhoto) : null;
  const bare=productCode && (!message.text.trim() || message.text.trim().toUpperCase()===productCode.toUpperCase());
  const paymentNumber = message.proofFor ?? message.paymentSheet;
  const sender = message.id.startsWith("shop-status-") ? "Estado del pedido" :
    message.agent && !message.id.startsWith("astra-") ? "Asesor" : customerBotName;
  const text = message.agent ? message.text.replace(requestLink,"").trim() : message.text;
  const { replyKind, senderType } = message;
  const respond = onReply && message.agent && !outgoing && replyKind && senderType
    ? () => onReply(storeMessageReply({
        id: message.id, content: text, messageType: replyKind, senderType, mediaUrl: message.catalogPhoto ?? null,
      }))
    : undefined;
  const swipe = useSwipeReply(respond);
  const botText = !outgoing && sender === customerBotName
    ? text.replace(/^(¡?Hola!\s*Soy )(?:ASTRA 2\.0|Super\s?bot)(?: 🦁)?(?= de Importaciones Super)/i, "$1"+customerBotName) : text;
  const location = !outgoing && sender === customerBotName &&
    /^(?:📍\s*)?(?:Nuestra tienda está en |Estamos en |Ubicación[: ]+)?(?:Av\.?|Avenida) Abancay 752, Cercado de Lima\.?$/i.test(
      botText.replace(storePickup.map,"").replace(/Ubicación:\s*$/i,"").trim());
  return (
    <article {...swipe.handlers} className={`${outgoing ? styles.outgoing : styles.incoming} ${swipe.className}`} aria-label={outgoing ? "Tú" : sender}
      data-message-id={message.agent ? message.id : undefined}
      data-latest-photo={latest && (menuImage || message.agent && (message.catalogPhoto || message.paymentSheet)) ? true : undefined}>
      {swipe.indicator}
      {respond && <button type="button" className={styles.replyButton} aria-label="Responder" title="Responder" onClick={respond}>
        <Reply size={18} aria-hidden="true" />
      </button>}
      {message.agent && !message.advisorPhotoOnly && !(bare && message.id.startsWith("astra-")) && <strong className={styles.agent}>{sender}</strong>}
      {message.agent && message.webQuote && <Quote reply={{ id: message.id, senderType: "CUSTOMER", content: message.webQuote }} />}
      {outgoing && message.replyTo && <Quote reply={message.replyTo} />}
      {message.agent&&message.webFile&&sessionId&&<SentWebFile path={message.webFile.url} session={sessionId}/>}
      {message.agent && paymentNumber && sessionId && <PaymentSheet session={sessionId}
        number={paymentNumber} caption={message.text} reported={message.paymentReported}
        additional={message.id.startsWith("astra-balance-")}
        requestErpQuote={message.requestErpQuote} busy={!!busy} />}
      {message.photoId && sessionId && <CustomerPhoto session={sessionId} id={message.photoId} />}
      {message.webOrder ? <WebOrderReceipt order={message.webOrder} /> : null}
      {message.voiceId && sessionId && <SentVoice sessionId={sessionId} voiceId={message.voiceId} />}
      {message.webOrder || message.voiceId ? <div className={styles.received}>
        <CheckCheck size={16} aria-label="Recibido por la tienda" /> {message.voiceId ? "Nota de voz enviada" : "Pedido enviado"} · {messageTime.format(new Date(message.createdAt))}
      </div> : paymentNumber ? null : message.agent && message.erpDocument && sessionId ?
        <><QuoteFile session={sessionId} id={message.id} number={message.erpDocument}/>
          <time className={styles.stamp} dateTime={message.createdAt}>{messageTime.format(new Date(message.createdAt))}</time></>
        : bare && productCode && message.catalogPhoto ? <div style={{width:"min(76vw,320px,42dvh)",maxWidth:"100%"}}>
          <ProductPhoto variant="message" src={message.catalogPhoto} title="Foto del producto" code={productCode} onPreview={onPreview}
            hideGalleryLabel={message.advisorPhotoOnly}/>
          {!message.advisorPhotoOnly && <AddPhotoToCart code={productCode} busy={busy}/>}
        </div> : location ? <>
          <StoreLocationLink/>
          <time className={styles.stamp} dateTime={message.createdAt}>{messageTime.format(new Date(message.createdAt))}</time>
        </> : <MessageText text={botText} photo={message.agent ? message.catalogPhoto : undefined} onPreview={onPreview}>
        <span className={styles.stamp}>
          <time dateTime={message.createdAt}>{messageTime.format(new Date(message.createdAt))}</time>
          {outgoing && (message.status === "pending" ? <Clock3 size={13} aria-label="Enviando" />
            : message.status === "failed" ? <CircleAlert size={15} color="#ae2424" aria-label="No enviado" />
            : <CheckCheck size={17} strokeWidth={2.2} color="#159bd7" aria-label="Recibido por la tienda" />)}
        </span>
      </MessageText>}
      {menuImage && sessionId && <PaymentImage session={sessionId} />}
      {productCode&&!bare&&<AddPhotoToCart code={productCode} busy={busy}/>}
    </article>
  );
}

function CustomerPhoto({ session, id }: { session: string; id: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    void fetch("/api/shop-assistant/photo?id=" + encodeURIComponent(id), {
      signal: controller.signal, headers: { "x-web-session": session },
    }).then(async response => {
      if (!response.ok) return;
      const image = await response.blob();
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(image);
      setSrc(url);
    }).catch(() => {});
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [session, id]);
  return src ? <Image unoptimized className={styles.sentPhoto} src={src} alt="Imagen adjunta enviada" width={400} height={400} /> : null;
}

function Composer({ busy, send, showPrompts, sendVoice, covered, initialDraft, privatePick, webPick, textOnly = false, archive = false, replyTo, replyPhoto, onCancelReply }: {
  archive?: boolean;
  replyTo?: MessageReply;
  replyPhoto?: string;
  onCancelReply?: () => void;
  textOnly?: boolean; privatePick?:()=>void;webPick?:{current:HTMLInputElement|null};
  initialDraft: string;
  sendVoice: SendVoice;
  covered: boolean;
  busy: boolean;
  send: (text: string) => void;
  showPrompts?: () => void;
}) {
  const replyImage = useChatPhoto(replyPhoto);
  const localAttachment = useRef<HTMLInputElement>(null);
  const attachment = webPick ?? localAttachment;
  const [file,setFile]=useState<File | null>(null);
  const [uploadError,setUploadError]=useState("");
  const [draft, setDraft] = useState(initialDraft);
  const [emojisOpen, setEmojisOpen] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    if (replyTo) input.current?.focus({ preventScroll: true });
  }, [replyTo]);

  function setImage(file: File | null) {
    if (textOnly || replyTo) return;
    if (!file) return;
    if (!file.size || file.size > 6 * 1024 * 1024 || !/^image\/(?:png|webp|jpeg)$/.test(file.type)) {
      setFile(null);
      setUploadError("Elige una imagen PNG, JPG o WebP de hasta 6 MB.");
      return;
    }
    setUploadError("");
    setFile(file);
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const item = Array.from(event.clipboardData.items).find(entry => entry.kind === "file" && entry.type.startsWith("image/"));
    const file = item?.getAsFile();
    if (!file) return;
    event.preventDefault();
    setImage(file);
  }

  useEffect(() => {
    const field = input.current!;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [draft]);

  function submit() {
    if (!draft.trim() || busy) return;
    send(draft);
    if (!archive) setDraft("");
    setEmojisOpen(false);
    input.current?.focus({ preventScroll: true });
  }

  return (
    <form className={styles.composer} onSubmit={event => { event.preventDefault(); submit(); }}
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        if (emojisOpen) setEmojisOpen(false);
        else if (replyTo) onCancelReply?.();
      }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setEmojisOpen(false); }}>
      {replyTo && <div className={styles.replyPreview} role="status">
        <Quote reply={replyTo} />
        {replyImage.source && <Image unoptimized width={44} height={44} src={replyImage.source} alt="" onError={replyImage.onError} />}
        <button type="button" aria-label="Cancelar respuesta" onClick={() => {
          onCancelReply?.();
          input.current?.focus({ preventScroll: true });
        }}><X size={19} /></button>
      </div>}
      {emojisOpen && <div className={styles.emojis} aria-label="Emojis">
        {["👋", "😊", "👍", "🙌", "❤️", "🙏", "😍", "😄", "🤔", "🎧", "🛒", "📦"].map(emoji => (
          <button key={emoji} type="button" onPointerDown={event => event.preventDefault()} onClick={() => {
            const field = input.current!;
            if (draft.length - (field.selectionEnd - field.selectionStart) + emoji.length > field.maxLength) return;
            field.setRangeText(emoji, field.selectionStart, field.selectionEnd, "end");
            setDraft(field.value);
          }}>{emoji}</button>
        ))}
      </div>}
      {!replyTo && (file || uploadError) && <section className={styles.photoConfirm}>
        {file && <small>¿Enviar «{file.name}»? Si es un comprobante, verifica que estés en el chat del pedido y oculta los datos personales innecesarios.</small>}
        {uploadError && <small role="alert">{uploadError}</small>}
        {file && <button type="button" disabled={busy} onClick={async()=>{
          setUploadError("");
          try { await sendVoice(file,newId()); setFile(null); }
          catch (e) { setUploadError(e instanceof Error ? e.message : "No se pudo enviar la foto."); }
        }}>Enviar foto</button>}
        <button type="button" disabled={busy} onClick={()=>{setFile(null);setUploadError("");}}>Cancelar</button>
      </section>}
      <div className={styles.inputBar}>
        {privatePick&&<button type="button" disabled={busy} onClick={privatePick} aria-label="Adjuntar foto, video, audio o documento"><Plus size={23}/></button>}
        {!textOnly && !replyTo && <>
        <input type="file" ref={attachment} hidden accept="image/jpeg,image/webp,image/png" onChange={e=>{
          const selected=e.currentTarget.files?.[0];
          e.currentTarget.value="";
          if (!selected)return;
          setImage(selected);
        }}/>
        {!draft.trim() && <button type="button" disabled={busy} aria-label="Adjuntar foto de producto o comprobante" onClick={()=>{setEmojisOpen(false);attachment.current?.click();}}><ImagePlus size={21}/></button>}
        </>}
        <button type="button" aria-label="Emojis" aria-expanded={emojisOpen}
          onPointerDown={event => { if (input.current === document.activeElement) event.preventDefault(); }}
          onClick={() => setEmojisOpen(!emojisOpen)}><Smile size={25} /></button>
        <textarea ref={input} value={draft} onChange={event => setDraft(event.target.value)}
          onFocus={() => setEmojisOpen(false)} onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          rows={1} readOnly={archive && busy} maxLength={textOnly && !archive ? 160 : 1200} placeholder={replyTo ? "Escribe tu respuesta…" : "Mensaje"} aria-label={textOnly || showPrompts ? "Mensaje para el asistente" : "Mensaje para el asesor"} enterKeyHint="send" onPaste={textOnly || replyTo ? undefined : handlePaste} />
        {showPrompts && <button type="button" aria-label="Consultas rápidas" disabled={busy} onClick={() => { setEmojisOpen(false); showPrompts(); }}><Zap size={22} /></button>}
      </div>
      {draft.trim() || replyTo || (textOnly&&!privatePick) ? (
        <button className={styles.send} type="submit" disabled={busy || !draft.trim()} aria-label="Enviar mensaje">
          <SendHorizontal size={24} />
        </button>
      ) : (
        <WebVoiceControl busy={busy} covered={covered} send={sendVoice} newId={newId} closeEmojis={() => setEmojisOpen(false)} />
      )}
    </form>
  );
}

// On short screens, scrolling all the way to the cart controls hides the top of the poster.
function latestPosition(body: HTMLElement) {
  const bottom = body.scrollHeight - body.clientHeight;
  const photo = body.querySelector("[data-latest-photo]");
  if (!photo) return bottom;
  const top = body.scrollTop + photo.getBoundingClientRect().top - body.getBoundingClientRect().top;
  return Math.max(0, Math.min(bottom, top - 5));
}

type PreviewPhoto = Pick<PhotoDetails, "src" | "title" | "code">;
type VisualItem = PreviewPhoto & {price:string};
type VisualPage = {query:string;items:VisualItem[];next:number|null};
type ReadPage = (query:string,offset:number,related?:string[])=>Promise<VisualPage|undefined>;
const visualButton={display:"flex",alignItems:"center",justifyContent:"center",gap:6,width:"100%",minHeight:44,borderRadius:12,padding:"8px 10px",fontWeight:600,fontSize:14,background:"var(--action)",color:"white"} as const;

function VisualCatalog({first,readPage,choose,busy,buttonOnly}:{buttonOnly?:boolean;first:VisualPage;readPage:ReadPage;choose:(items:VisualItem[])=>void;busy:boolean}) {
  const [page,setPage]=useState(first);
  const [open,setOpen]=useState(false);
  const [selected,setSelected]=useState<string[]>([]);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState(false);
  const [onlyPicked,setOnlyPicked]=useState(false);
  const related=first.items.length && first.next===null && first.query!=="Catálogo" && !webBrowseFilter(first.query)
    ? first.items.slice(0,webPreviewSize).map(p=>p.code) : undefined;
  const expand=!!related && page.query!=="Catálogo";
  const title=related?"Productos de la categoría":first.query.charAt(0).toUpperCase()+first.query.slice(1);
  const picked=page.items.filter(p=>selected.includes(p.code));
  function toggle(code:string) {
    setSelected(old=>old.includes(code)?old.filter(x=>x!==code):[...old,code]);
    if (selected.length===1 && selected.includes(code)) setOnlyPicked(false);
  }
  async function more() {
    const offset=expand ? 0 : page.next;
    if (pending || offset===null) return;
    setPending(true);setError(false);
    try {
      const part=await readPage(related?"Catálogo":page.query,offset,related);
      if (!part) throw Error();
      setPage(old=>({...part,items:[...old.items,...part.items.filter(p=>!old.items.some(a=>a.code===p.code))]}));
    } catch {setError(true);} finally {setPending(false);}
  }
  function confirm() {if (!picked.length || busy) return;choose(picked);setOpen(false);}
  const cards = buttonOnly ? [] : first.items.filter(p=>p.src).slice(0,webPreviewSize);
  return <>{cards.map(p=><article key={p.code} className={styles.incoming} aria-label={"Ficha "+p.code} style={{width:"min(80vw,340px,42dvh)",maxWidth:"95%",padding:4}}>
    <ProductPhoto variant="message" src={p.src} code={p.code} title={p.title}/>
    <button type="button" disabled={busy} style={visualButton} onClick={()=>choose([p])}>Agregar</button>
  </article>)}
    <button type="button" style={{...visualButton,width:"min(80vw,340px)",marginBottom:10}}
      onClick={()=>{setOnlyPicked(false);setOpen(true);if(expand)void more();}}><BookOpen size={18}/>Ver catálogo completo<ChevronRight size={17}/></button>
    {open && <Modal title="Catálogo de productos" variant="sheet" close={()=>setOpen(false)}>
      <h2 style={{paddingRight:36,overflowWrap:"anywhere"}}>{title}</h2>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",fontSize:14,marginBottom:12,gap:8}}>
        <span>Selecciona uno o varios</span>
        <button type="button" disabled={!picked.length} style={{color:"var(--action)",fontWeight:600,minHeight:40}} onClick={()=>setOnlyPicked(!onlyPicked)}>{onlyPicked?"Ver todos":"Elegidos ("+picked.length+")"}</button>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))",gap:10}}>
        {(onlyPicked?picked:page.items).map(p=>{
          const chosen=selected.includes(p.code);
          return <div key={p.code} style={{display:"flex",flexDirection:"column",gap:4,border:"2px solid "+(chosen?"var(--action)":"#e4ebe9"),borderRadius:14,padding:5,overflow:"hidden"}}>
            <ProductPhoto variant="card" src={p.src || null} code={p.code} title={p.title}/>
            {!p.src && <span>{p.title} · {p.price}</span>}
            <button type="button" aria-label={"Seleccionar "+p.code} aria-pressed={chosen} onClick={()=>toggle(p.code)} style={{...visualButton,background:chosen?"var(--action)":"#e7f6f1",color:chosen?"white":"#006452",fontSize:13,padding:4}}>{chosen?"✓ Elegido":"Agregar"}</button>
          </div>;
        })}
      </div>
      {!onlyPicked && (page.next!==null || expand) && <button type="button" style={{...visualButton,marginTop:12,color:"var(--action)",background:"#e7f6f1"}} onClick={()=>void more()} disabled={pending}>{pending?"Cargando…":error?"Reintentar":"Ver más productos"}</button>}
      <div style={{position:"sticky",bottom:0,paddingBlock:10,background:"white"}}>
        <button type="button" disabled={!picked.length || busy} style={{...visualButton,opacity:picked.length?1:0.58}} onClick={confirm}>Usar selección ({picked.length})</button>
        <small style={{display:"block",textAlign:"center",marginTop:5}}>Solo consulta · No se genera ningún pedido</small>
      </div>
    </Modal>}
  </>;
}

type PreviewTrace = { tools:string[]; requests:number; inputTokens:number; outputTokens:number };
type PreviewQuote = { code:string; qty:number; cents:number };
// Deliberately local. Never mount PaymentSheet or upload a receipt in the preview.
function PreviewPayment() {
  const [method,setMethod]=useState("");
  const [reported,setReported]=useState(false);
  const [delivery,setDelivery]=useState("");
  return <section aria-label="Pago de prueba" className={styles.incoming} style={{width:330,maxWidth:"94%",display:"grid",gap:10,padding:14}}>
    <strong>Pago de prueba</strong>
    <small>Simulación sin cobro, reserva ni pedido real. No envíes dinero ni comprobantes.</small>
    {!reported ? <>
      <label>Medio de pago
        <select value={method} onChange={e=>setMethod(e.target.value)} style={{display:"block",background:"white",color:"#193e35",width:"100%",minHeight:44,border:"1px solid #b7d4cb",borderRadius:10,padding:8,marginTop:5}}>
          <option value="">Elige un medio</option><option>Yape</option><option>Plin</option><option>Transferencia</option>
        </select>
      </label>
      <button type="button" style={{...visualButton,opacity:method?1:0.55}} disabled={!method} onClick={()=>setReported(true)}>Simular aviso de pago</button>
    </> : <>
      <span>Aviso simulado por {method}. En una compra real, se adjunta el comprobante para su revisión.</span>
      {delivery ? <strong>{delivery} · Fin de la simulación</strong> : <>
        <strong>¿Cómo recibirías tu pedido?</strong>
        {["Recojo en tienda","Envío a Lima","Envío a provincia"].map(label=><button type="button" key={label} style={visualButton} onClick={()=>setDelivery(label)}>{label}</button>)}
      </>}
    </>}
  </section>;
}

type PreviewTurn = ChatMessage & { file?:File; quote?: PreviewQuote; payment?:boolean; sheet?: PreviewPhoto; trace?:PreviewTrace; catalog?:VisualPage; chosen?:VisualItem[] };
type PreviewAction = (text: string, codes: string[], consent: boolean, history:string[], pending?:PreviewQuote,state?:unknown) => Promise<{memo?:unknown; quote?:PreviewQuote; payment?:boolean; text: string; codes: string[]; ai: boolean; photo?: PreviewPhoto; trace?:PreviewTrace; catalog?:VisualPage }>;

// Mount only one conversation. A private test must never acquire a visitor
// session, subscribe to customer events or initialize the checkout flow.
export function AssistantWorkspace(props: AssistantWorkspaceProps | { previewAction: PreviewAction; previewPage: ReadPage; previewReady: boolean }) {
  if ("previewAction" in props) return <PrivateThread readPage={props.previewPage} ask={props.previewAction} ready={props.previewReady} />;
  return <StoreThread {...props} />;
}

function PrivateThread({ ask, ready, readPage }: { ask: PreviewAction; ready:boolean; readPage:ReadPage }) {
  const [consentOpen,setConsentOpen]=useState(false);
  const [turns, setTurns] = useState<PreviewTurn[]>([]);
  const [busy, setBusy] = useState(false);
  const memo=useRef<unknown>(undefined),picker=useRef<HTMLInputElement>(null);
  const [menu,setMenu]=useState(false),[attachment,setAttachment]=useState<File>(),[notice,setNotice]=useState("");
  const [dragging,setDragging]=useState(false);
  function pickFile(file?:File){
    if(!file||lock.current)return;setMenu(false);setNotice("");
    if(!file.size||file.size>12*1024*1024){setNotice("Selecciona un archivo de hasta 12 MB.");return;}
    setAttachment(file);
  }
  async function upload(file:File){
    if(lock.current)throw Error("Consulta en curso.");
    lock.current=true;setBusy(true);setNotice("");setMenu(false);
    try{
      const body=new FormData();body.set("file",file);body.set("memo",JSON.stringify(memo.current||{}));
      if(file.type.startsWith("video/"))await snapshots(file,body);
      const res=await fetch("/asistente/prueba-astra/adjunto",{method:"POST",body});
      const data=await res.json() as Awaited<ReturnType<PreviewAction>>&{error?:string};
      if(!res.ok)throw Error(data.error||"Error de carga.");
      if(data.memo)memo.current=data.memo;if(data.codes)codes.current=data.codes;
      const createdAt=new Date().toISOString();
      setTurns(old=>[...old.slice(-78).map((turn,i,all)=>turn.file&&i<all.length-10?{...turn,file:undefined}:turn),
        {id:newId(),createdAt,role:"user",file,text:file.name},
        {id:newId(),createdAt,role:"assistant",text:data.text,sheet:data.photo,catalog:data.catalog}]);
      setAttachment(undefined);
    }catch(e){const error=e instanceof Error&&e.message.length<110?e.message:"No pude procesar el archivo.";setNotice(error);throw Error(error);}
    finally{lock.current=false;setBusy(false);}
  }
  async function reuse(src:string){
    try{const local=new URL(src,location.origin);if(local.origin!==location.origin)throw Error();
      const res=await fetch(local,{redirect:"error"});if(!res.ok)throw Error();
      const blob=await res.blob();if(!blob.type.startsWith("image/"))throw Error();
      pickFile(new File([blob],"ficha.jpg",{type:blob.type}));
    }catch{setNotice("Adjunta la foto desde tu galería.");}
  }
  const options=<section aria-label="Menú principal de ASTRA" style={{width:390,maxWidth:"100%",padding:10,borderRadius:16,background:"white",color:"#153933",margin:"0 auto 10px"}}>
    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:7}}>
      {([ ["Ver catálogo",BookOpen],["Buscar por foto",ImagePlus],["Mi selección",ShoppingCart],["Envíos y pagos",Truck] ] as const).map(([name,Icon])=><button style={{...visualButton,background:"#e8f6f2",color:"#006953",flexWrap:"wrap"}} disabled={busy} type="button" key={name} onClick={()=>{setMenu(false);if(name==="Buscar por foto"){if(picker.current){picker.current.accept="image/jpeg,image/webp,image/png,video/mp4,video/quicktime,video/webm";picker.current.click();}}else void send(name);}}><Icon size={17}/>{name}</button>)}
    </div>
    <details style={{fontSize:13,padding:8}}><summary>Memoria y estado visual</summary><p>Si la guardas, podrás recuperar tu selección y preferencias durante 7 días.</p>
      {["Guardar memoria","Recuperar memoria","Olvidar memoria","Estado visual"].map(q=><button type="button" disabled={busy} style={{color:"#007660",minHeight:42,paddingInline:8,fontWeight:600}} key={q} onClick={()=>{setMenu(false);void send(q);}}>{q}</button>)}
    </details>
  </section>;

  const greeted = useRef(false);
  const [consent, setConsent] = useState(false);
  const [revision, setRevision] = useState(0);
  const codes = useRef<string[]>([]);
  const recent = useRef<string[]>([]);
  const lock = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const shell = useRef<HTMLElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    function fit() {
      if (!viewport || !shell.current || viewport.scale !== 1) return;
      shell.current.style.setProperty("--visible-height", viewport.height + "px");
      shell.current.style.setProperty("--visible-top", viewport.offsetTop + "px");
    }
    fit();
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
    };
  }, []);
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [turns, busy]);
  async function send(raw: string) {
    const text = raw.trim();
    if (!text || lock.current) return;
    lock.current = true;
    setBusy(true);
    const turn: ChatMessage = { id: newId(), role: "user", text, createdAt: new Date().toISOString() };
    const hello = /^[¡!¿? ]*(hola|buenas|buen(os)? d[ií]as|buenas (tardes|noches)|hola buenas|holi)[!.? ]*$/i.test(text);
    if (hello && greeted.current) {
      lock.current = false;
      setBusy(false);
      setTurns(old=>[...old.slice(-78),turn]);
      return;
    }
    setTurns(old => [...old.slice(-78), { ...turn, status: "pending" }]);
    let reply: string;
    let quote: PreviewQuote | undefined;
    let payment = false;
    let sheet: PreviewPhoto | undefined;
    let catalog: VisualPage | undefined;
    let trace: PreviewTrace | undefined;
    let failed = false;
    try {
      const result = await ask(text, codes.current, consent, consent ? recent.current : [], turns.at(-1)?.quote,memo.current);
      memo.current=result.memo;
      if (hello) greeted.current = true;
      quote=result.quote;
      payment=!!result.payment;
      trace = result.trace;
      if (consent && trace?.tools.length) recent.current = [...recent.current, text].slice(-6);
      codes.current = result.codes;
      sheet = result.photo; catalog=result.catalog;
      reply = result.text;
    } catch {
      failed = true;
      reply = "No pude consultar la tienda. Revisa tu sesión e inténtalo de nuevo.";
    } finally {
      lock.current = false;
      setBusy(false);
    }
    const photoCodes = sheet?.src ? [sheet.code] : catalog?.items.every(p=>p.src) ? catalog.items.map(p=>p.code) : [];
    if (!quote && !payment && !specificQuestion(text) &&
        !/acabó el stock|memoria|selección|alternativas.*precio/i.test(reply) &&
        galleryIntro(text, reply, photoCodes)) reply = "";
    const answer: PreviewTurn = { id: newId(), role: "assistant", sheet, trace, catalog, quote, payment, text: reply, createdAt: new Date().toISOString() };
    setTurns(old => [...old.slice(0,-1), { ...turn, status: failed ? "failed" : undefined }, answer]);
  }
  function choose(items:VisualItem[]) {
    if (!items.length || lock.current) return;
    codes.current=items.length<=5 ? items.map(p=>p.code) : [];
    if(codes.current.length){const state=memo.current as {bag?:{code:string;qty:number}[]} | undefined;
      memo.current={...state,bag:codes.current.map(code=>state?.bag?.find(b=>b.code===code)||{code,qty:1}).concat(state?.bag?.filter(b=>!codes.current.includes(b.code))||[]).slice(0,5)};}
    const item:PreviewTurn={id:newId(),role:"user",text:"Mi selección",createdAt:new Date().toISOString(),chosen:items};
    setTurns(old=>[...old.slice(-78),item]);
  }
  return <main className={styles.page} ref={shell} onPasteCapture={e=>{const files=e.clipboardData.files;if(files.length){e.preventDefault();if(files.length===1)pickFile(files[0]);else setNotice("Adjunta un archivo a la vez.");}}}
    onDragOver={e=>{if(e.dataTransfer.types.includes("Files")){e.preventDefault();setDragging(true);}}} onDragLeave={()=>setDragging(false)} onDrop={e=>{e.preventDefault();setDragging(false);if(e.dataTransfer.files.length===1)pickFile(e.dataTransfer.files[0]);else setNotice("Suelta un archivo a la vez.");}} style={{ gridTemplateColumns: "minmax(0,1fr)", maxWidth: 840, zIndex: 1000 }}>
    <section className={styles.chat} aria-label="Chat Web · ASTRA 2.0">
      <header className={styles.topbar}>
        <Link href="/admin/mensajes/web" className={styles.back} aria-label="Volver a Chat Web"><ArrowLeft size={24}/></Link>
        <span className={styles.avatar}><Image src={profilePhoto} alt="" width={44} height={44}/></span>
        <div className={styles.brand}><span className={styles.identity}>
          <OfficialStoreName name="ASTRA 2.0" />
          <span role="status">{busy ? "Consultando…" : "Chat Web · Prueba privada"}</span>
        </span></div>
        <input type="file" ref={picker} hidden onChange={e=>{pickFile(e.currentTarget.files?.[0]);e.currentTarget.value="";}}/>
        <button type="button" disabled={busy} aria-label="Menú principal" onClick={()=>setMenu(true)}><EllipsisVertical size={23}/></button>
        <button type="button" disabled={busy} aria-label="Reiniciar chat" onClick={()=>{
          setTurns([]);setAttachment(undefined);memo.current=undefined;setNotice(""); greeted.current = false; codes.current = []; recent.current = []; setConsent(false); setRevision(n=>n+1);
        }}><RotateCcw size={21}/></button>
      </header>
      <div className={styles.chatBody} ref={list} role="log" aria-label="Mensajes">
        <div className={styles.day}>Solo tú · Sin pedidos ni envíos a clientes</div>
        <article className={styles.incoming}><p>¡Hola! 😊 ¿Qué buscas? Escribe un nombre, pega una foto o graba una nota de voz.</p></article>
        {!turns.length&&options}
        {turns.map(message => <Fragment key={message.id}>
          {message.text&&/^((Se nos acabó el stock)|(Por ahora no tengo stock))/.test(message.text)&&(message.catalog||message.sheet)&&<Bubble message={message}/>}
          {message.file?<article className={styles.outgoing}><FilePreview file={message.file}/></article>:message.catalog ? (
          <VisualCatalog first={message.catalog} readPage={readPage} choose={choose} busy={busy}/>
        ) : message.chosen ? <article className={styles.outgoing} style={{maxWidth:"94%"}}>
          <strong>Mi selección ({message.chosen.length})</strong>
          <div style={{display:"flex",gap:6,maxWidth:"min(70vw,380px)",overflowX:"auto",paddingBlock:6}}>
            {message.chosen.map(p=><button key={p.code} type="button" disabled={busy} style={{flex:"0 0 90px",fontWeight:600,fontSize:13}} onClick={()=>choose([p])}>
              {p.src && <Image src={p.src} alt={p.title} unoptimized width={90} height={135} style={{borderRadius:6,objectFit:"contain"}}/>}
            </button>)}
          </div><small>{message.chosen.length===1?"Puedes consultar precio o stock.":"Toca una ficha para consultar ese producto."}</small>
        </article> : message.sheet ? (
          <><article key={message.id} className={styles.incoming} aria-label={"Ficha " + message.sheet.code}
            style={{width:"min(80vw, 340px, 42dvh)",maxWidth:"95%",padding:4}}>
            <div style={{position:"relative"}}>
              <ProductPhoto variant="message" {...message.sheet} />
              <button type="button" disabled={busy} aria-label="Buscar por esta foto" title="Buscar por esta foto" style={{position:"absolute",top:4,right:4,borderRadius:24,background:"white",color:"#007660",padding:9}} onClick={()=>void reuse(message.sheet!.src)}><ImagePlus size={18}/></button>
            </div>
            <button type="button" disabled={busy} style={visualButton} onClick={()=>choose([{...message.sheet!,price:""}])}>Agregar</button>
          </article>
          {!message.payment&&!message.quote&&<VisualCatalog buttonOnly first={{query:"Categoría",items:[{...message.sheet,price:""}],next:null}} readPage={readPage} choose={choose} busy={busy}/>}</>
        ) : <Bubble message={message} />}
          {(message.sheet||message.catalog) && message.text && !/^((Se nos acabó el stock)|(Por ahora no tengo stock))/.test(message.text) && <Bubble message={message} />}
          {message.text&&!message.file&&!message.chosen&&<button type="button" style={{fontSize:12,color:"#075b4b",padding:5,alignSelf:message.role==="user"?"flex-end":"flex-start"}} onClick={()=>void navigator.clipboard.writeText(message.text).then(()=>setNotice("Texto copiado.")).catch(()=>setNotice("Selecciona el texto y usa Copiar."))}>Copiar</button>}
          {!busy && message.role === "user" && !message.chosen && turns.at(-1)?.id===message.id && <div className={styles.prompts}>{["Ventiladores", "Parlantes", "Audífonos"].map(q=><button type="button" key={q} onClick={()=>void send(q)}>{q}</button>)}</div>}
          {message.quote && turns.at(-1)?.id===message.id && <div style={{width:310,maxWidth:"94%",paddingBottom:8}}>
            <button type="button" style={visualButton} disabled={busy} onClick={()=>void send("Confirmar y ver pago")}>Confirmar y ver pago de prueba</button>
          </div>}
          {message.payment && turns.at(-1)?.id===message.id && <PreviewPayment />}
          {message.trace && <details style={{background:"white",color:"#435966",fontSize:12,borderRadius:10,padding:"7px 11px",margin:"-2px 0 12px",maxWidth:"90%"}}>
            <summary style={{cursor:"pointer"}}>IA · {message.trace.tools.length} herramientas · {message.trace.requests} solicitudes</summary>
            <p>{message.trace.tools.map(s=>s.replaceAll("_"," ")).join(" · ") || "Sin consultas verificadas"}</p>
            <p>Tokens registrados · {message.trace.inputTokens} entrada · {message.trace.outputTokens} salida</p>
          </details>}
        </Fragment>)}
        {busy && <div className={styles.thinking} role="status" aria-label="Consultando"><i/><i/><i/></div>}
      </div>
      <label style={{display:"flex",alignItems:"center",gap:10,padding:"9px 16px",background:"white",color:"var(--ink)",fontSize:14,minHeight:44}}>
        <input type="checkbox" style={{width:18,height:18,flexShrink:0}} checked={consent} disabled={busy || !ready} onChange={e => {
          recent.current = [];
          if (e.target.checked) setConsentOpen(true); else setConsent(false);
        }}/>
        {ready ? "IA con 9 herramientas (con costo)" : "IA sin configurar · Catálogo sin IA disponible"}
      </label>
      {consentOpen && <Modal title="Activar IA" variant="sheet" close={()=>setConsentOpen(false)}>
        <h2>Activar IA</h2><p style={{lineHeight:1.5,marginBottom:14}}>¿Activar ASTRA 2.0 con nueve herramientas de consulta? Se enviarán a OpenAI tu pregunta, hasta seis consultas previas con IA y datos de catálogo. Evita datos personales. Hasta 3 solicitudes y 8 usos de herramientas por turno. GPT-6.3-Astra estándar cobra US$8 por millón de tokens de entrada y US$40 de salida. Ejemplo de un turno de 6000 de entrada y 1500 de salida, US$0.108. El costo varía según el uso. Desmarca la opción para volver al modo sin IA.</p>
        <button type="button" style={visualButton} onClick={()=>{setConsentOpen(false); setConsent(true);}}>Activar IA con costo</button>
        <button type="button" style={{...visualButton,color:"var(--action)",background:"transparent"}} onClick={()=>setConsentOpen(false)}>Seguir sin IA</button>
      </Modal>}
      {menu&&<Modal title="Menú principal" variant="sheet" close={()=>setMenu(false)}>{options}</Modal>}
      {(notice||dragging)&&!attachment&&<button type="button" style={{padding:7,background:"#ddf6e9",color:"#075b4b"}} onClick={()=>setNotice("")}>{dragging?"Suelta tu archivo aquí":notice+" ×"}</button>}
      {attachment&&<Modal title="Vista previa" variant="sheet" close={()=>{if(!busy){setAttachment(undefined);setNotice("");}}}>
        <FilePreview file={attachment}/><p style={{overflowWrap:"anywhere"}}>{attachment.name} · {Math.ceil(attachment.size/1024)} KB</p>
        {notice&&<p role="alert">{notice}</p>}<button type="button" style={visualButton} disabled={busy} onClick={()=>void upload(attachment).catch(()=>{})}>{busy?"Analizando…":"Enviar archivo"}</button>
        <button type="button" style={{minHeight:44,width:"100%"}} disabled={busy} onClick={()=>{setAttachment(undefined);setNotice("");}}>Cancelar</button></Modal>}
      <Composer key={revision} initialDraft="" busy={busy} send={send} covered={!!attachment||menu||consentOpen} textOnly sendVoice={upload} privatePick={()=>{if(picker.current){picker.current.accept="image/jpeg,image/webp,image/png,video/mp4,video/quicktime,video/webm,audio/*,.pdf,.txt";picker.current.click();}}} />
    </section>
  </main>;
}

// Keep original messages for order matching and history. Only collapse a complete,
// same-reply group of verified product photos in the customer presentation.
function specificQuestion(raw:string){
  const q=raw.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  // Requests for more options are browsing, even when they begin with «tiene».
  const browse=q.replace(/[^a-z0-9]+/g," ").trim().replace(/^(?:por favor|porfa) /,"").replace(/ (?:por favor|porfa)$/,"");
  if(/^(?:y |que |cuales )?(?:(?:tiene|tienes|tienen|hay|vende|venden|manejan|manejas|ofrecen|ofreces) )?(?:mas|otras?|otros?|algun otro|alguna otra)(?: (?:opcion(?:es)?|modelos?|productos?|alternativas?|fotos?|variedades?|disponibles?|marcas?|tipos?))?(?: disponibles?)?(?: tiene| tienes| tienen| hay)?$/.test(browse)||/^(?:que mas|cuales mas) (?:tiene|tienes|tienen|hay|ofrecen)$/.test(browse))return false;
  return /\b(?:cuant\w*|precio\w*|cuesta\w*|costo\w*|vale\w*|que incluye|que tiene|como|cual\w*|que trae|sirve|viene|tiene|trae|incluye|dura\w*|potencia|volt\w*|watt\w*|bateria\w*|stock|stok|compara\w*|diferencia\w*|detalle\w*|especific\w*|caracteristica\w*|medidas?|garantia|mayor\w*|unidad\w*|cotiza\w*|total|envio\w*|pago\w*|pedido\w*|comprar|quiero pagar|confirm\w*|agrega\w*|quita\w*|dame \d+)\b/.test(q);
}
type CategoryEnd = { filter?:string; codes:string[]; complete:boolean; moreModels?: boolean };
function CategoryEndButton({group, open, busy, preview}: {group:CategoryEnd; open:(group:CategoryEnd)=>void; busy:boolean; preview:(photo:PhotoDetails)=>void}) {
  const [more,setMore]=useState<{code:string;url:string}[]>([]);
  const {filter,complete,codes}=group;
  // Older replies and fallback routes may carry only two or three photos.
  // Fill the remaining slots with fresh certified photos from this category.
  useEffect(()=>{
    if(!filter || complete || codes.length>=webPreviewSize)return;
    const controller=new AbortController();
    void fetch("/api/shop-assistant/catalog?preview="+encodeURIComponent(filter),{signal:controller.signal})
      .then(async response=>{
        if(!response.ok)return;
        const {photos}=await response.json();
        if(Array.isArray(photos)&&!controller.signal.aborted)
          setMore(photos.filter(p=>typeof p?.url==="string" && p.code && catalogPhotoCode(p.url)===p.code));
      }).catch(()=>{/* The original photos and the catalog button remain available. */});
    return ()=>controller.abort();
  },[filter,complete,codes.length]);
  const seen=new Set(codes);
  const extras=complete?[]:more.filter(p=>{if(seen.has(p.code))return false;seen.add(p.code);return true;}).slice(0,Math.max(0,webPreviewSize-codes.length));
  return <>
    {extras.map(p=><article key={p.code} className={styles.incoming} aria-label={customerBotName}>
      <div style={{width:"min(76vw,320px,42dvh)",maxWidth:"100%"}}>
        <ProductPhoto variant="message" src={p.url} code={p.code} title="Foto del producto" onPreview={preview}/>
        <AddPhotoToCart code={p.code} busy={busy}/>
      </div>
    </article>)}
    {group.moreModels && <p>Puedes ver todos los modelos de esta categoría en el catálogo completo.</p>}
    <button type="button" style={{...visualButton,width:"min(80vw,340px)",maxWidth:"94%",marginBottom:12,background:"#006453"}}
      onClick={()=>open(group)}><BookOpen size={18}/>Ver catálogo completo<ChevronRight size={17}/></button>
  </>;
}

function photoPresentation(messages:readonly ChatMessage[]){
  const endings=new Map<string,CategoryEnd>();
  const labels=new Map<string,string>();
  const {groups,hidden}=galleryGroups(messages);
  // The button belongs to the last photo, regardless of the phrasing of
  // the question. Only a verified category response can add extra photos.
  const photoFilters=new Map(messages.filter(m=>m.catalogPhoto && m.galleryFilter).map(m=>[m.id,m.galleryFilter]));
  for (const photos of groups.values()) {
    const last=[...photos.values()].at(-1)!;
    endings.set(last,{codes:[...photos.keys()],complete:true,filter:photoFilters.get(last)});
  }
  let raw="";
  for(const m of messages){
    if(m.role==="user"){raw=m.text;continue;}
    if(m.webOrder||m.proposal||m.paymentSheet||m.proofFor||m.erpDocument||m.webQuote||m.webFile||m.catalogPhoto)continue;
    if(!groups.has(m.id) && m.products?.slice(0,webPreviewSize).some(p=>p.imageUrl)){
      const codes=m.products.slice(0,webPreviewSize).filter(p=>p.imageUrl).map(p=>p.code);
      endings.set(m.id,{codes,complete:true,filter:webBrowseFilter(raw)});
    }
    const photos=groups.get(m.id);
    if (photos) {
      const subject = raw.replace(/^(?:hola[,! ]+)?(?:(?:quiero|deseo|necesito|quisiera|dame|me das) )?info(?:rmaci[oó]n)? (?:de|sobre|del) /i,"");
      const filter = m.galleryFilter ?? webBrowseFilter(subject);
      const codes = [...photos.keys()];
      const moreModels = /\b(?:m[aá]s|otr[oa]s)\s+(?:modelos|opciones|productos)\b|\bqu[eé] otros\b/i.test(raw);
      endings.set([...photos.values()].at(-1)!, { codes, complete: !!m.galleryFilter || !filter, filter, moreModels });
      if (m.photoOnly !== false) labels.set(m.id, "");
      continue;
    }
    if(!raw)continue;
    const cards=m.products?.length&&m.products.every(p=>p.imageUrl)?m.products:undefined;
    if(!cards)continue;
    const text=withoutGalleryClosing(m.text.replace(/\r/g,"").trim());
    // Older replies can mix product cards and a transaction or stock notice.
    // Preserve those notices even when the remaining lines look like a gallery.
    if (/\b(?:pedidos?|pagos?|pagar|abonos?|subtotal|total|confirm\w*|reservas?|reclamos?|comprobantes?|transfiere|monto|transferencias?|dep[oó]sitos?|env[ií]os?|asesor(?:a|es|as)?|direcci[oó]n|devoluci[oó]n|no hay|sin stock|no disponible[s]?|no queda[n]?)\b|×/i.test(text)) continue;
    if (/\bagotad[oa]s?\b/i.test(text) && !/^.{1,70}? est[áa] agotad[oa]\./i.test(text)) continue;
    if(specificQuestion(raw)&&!webBrowseFilter(raw))continue;
    const previewCodes = cards.map(card => card.code);
    if ((!m.agent || m.id.startsWith("astra-")) && galleryIntro(raw, text, previewCodes)) {
      labels.set(m.id, "");
      continue;
    }
    if(/\b(?:confirmas?|pedido|pago|abono|total|subtotal|dep[oó]sito|reserva|reclamo|direcci[oó]n|asesor|comprobante|transfiere|monto|transferencia|env[ií]o)\b|https?:|×/i.test(text))continue;
    const listed=text.split("\n").filter(line=>/^\s*\d+\.\s/.test(line));
    const codes=previewCodes;
    if(!codes.length||codes.some(code=>!text.includes("("+code+")")&&!text.includes(code+" ·")))continue;
    if(!/agotad|no tengo|no hay|sin stock|confirmad|no disponible|no queda|devoluci[oó]n|no encontr/i.test(text) &&
       /S\/|por unidad|¿Cuál te interesa|¿Cuál prefieres|¿Cuántas unidades/i.test(text)){
      labels.set(m.id,"");
      continue;
    }
    if(listed.length){
      if(listed.length!==codes.length||listed.some((line,i)=>!line.includes("("+codes[i]+")")&&!line.includes(codes[i]+" ·")))continue;
      if(!/¿Cuál prefieres\?|Responde con el número de opción|¿Cuál te interesa\?/i.test(text))continue;
    }else if(/¿Cuál te interesa\?\s*$/i.test(text)){
      const rows=text.split("\n").map(line=>line.trim()).filter(Boolean);
      if(rows.pop()!=="¿Cuál te interesa?"||rows.length!==codes.length||rows.some((line,i)=>
        !line.includes("("+codes[i]+")")||! /\) (?:a|·) S\/\.?\s*[\d,.]+ por unidad\.(?: Hay \d+ disponibles?\.)?$/i.test(line)))continue;
    }else if(codes.length!==1||!text.includes("por unidad")||text.split("\n").length>3)continue;
    const unavailable=text.match(/^No tengo stock confirmado de [^.!?\n]{1,80}\./i)?.[0];
    const sold=text.match(/^(.{1,70}?) est[áa] agotad[oa]\./i)?.[1];
    const lead=text.split(/¿Cuál prefieres\?|\n1\. /)[0];
    if(listed.length&&lead&&!sold&&!unavailable&&!/^(Estos son robots de compañía|Alternativas de la misma categoría)/i.test(lead))continue;
    labels.set(m.id,sold?"Se nos acabó el stock de "+sold+" 😔":unavailable||"");
  }
  return {labels,endings,hidden};
}

type ToolTab="save"|"load"|"forget"|"last"|"week"|"media"|"compare";
type SavedLine={code:string;qty:number;mode:"unit"|"box"};
type SavedChoice={at:number;lines:SavedLine[];budget:string;color:string};
const selectionTTL=7*86400000;
function memoryKey(session:string){return "super:selection:2:"+session;}
function savedChoice(session:string):SavedChoice|undefined{
  const key=memoryKey(session);
  try{
    const entry=JSON.parse(localStorage.getItem(key)||"null");
    if(!entry)return;
    if(!Number.isSafeInteger(entry.at)||entry.at>Date.now()||Date.now()-entry.at>=selectionTTL||
      !Array.isArray(entry.lines)||entry.lines.length>100||
      !entry.lines.every((v:SavedLine)=>v&&typeof v.code==="string"&&v.code.length<=64&&
        Number.isSafeInteger(v.qty)&&v.qty>0&&["unit","box"].includes(v.mode))||
      !/^\d{0,5}(?:\.\d{1,2})?$/.test(entry.budget)||!/^\p{L}{0,20}$/u.test(entry.color)){
      localStorage.removeItem(key);return;
    }
    return entry;
  }catch{return;}
}

async function frameData(file:File){
  const data=new FormData(),result=new FormData();
  if(file.type.startsWith("audio/")){
    if(file.size>760000)throw Error("Usa el micrófono del chat para enviar una nota de voz más larga.");
    result.set("sample",file);return result;
  }
  if(file.type.startsWith("video/"))await snapshots(file,data);
  else data.set("frame",file);
  const frames=data.getAll("frame").slice(0,3);
  if(!frames.length)throw Error("No se pudo leer el video. Prueba con una captura.");
  for(const part of frames){
    if(!(part instanceof File))continue;
    const image=await createImageBitmap(part);
    try{
      if(!image.width||!image.height||image.width*image.height>24000000)throw Error("Prueba con una imagen más pequeña.");
      const limit=frames.length===1?1480:960;
      const scale=Math.min(1,limit/Math.max(image.width,image.height));
      const canvas=document.createElement("canvas");
      canvas.width=Math.round(image.width*scale);canvas.height=Math.round(image.height*scale);
      const ctx=canvas.getContext("2d");
      if(!ctx)throw Error("No pude leer la imagen.");
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const jpeg=async(q:number)=>new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/jpeg",q));
      let blob=await jpeg(.84);
      if(blob&&blob.size>750000/frames.length)blob=await jpeg(.58);
      if(blob&&blob.size<=750000/frames.length)result.append("sample",blob,"producto.jpg");
    }finally{image.close();}
  }
  if(!result.has("sample"))throw Error("Prueba con una imagen más pequeña.");
  return result;
}

function CustomerTools({session,initial,close,ask,basket,photos}:{
  session:string;initial:ToolTab;close:()=>void;ask:(text:string)=>void;basket:()=>void;photos:string[];
}){
  const items=useCartStore(state=>state.items);
  const [saved,setSaved]=useState(()=>savedChoice(session));
  const [budget,setBudget]=useState(saved?.budget??"");
  const [color,setColor]=useState(saved?.color??"");
  const [query,setQuery]=useState("");
  const tab = initial;
  const [file,setFile]=useState<File>();
  const [found,setFound]=useState<string[]>([]);
  const [status,setStatus]=useState("");
  const [working,setWorking]=useState(false);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const lineCodes=[...new Set(items.map(i=>i.code))];
  const refs=lineCodes.length>=2?lineCodes:photos;
  const compact={...visualButton,background:"#e5f6f0",color:"#075c50"};
  const field={padding:10,border:"1px solid #b5cfc9",borderRadius:10,width:"100%",minWidth:0,fontSize:16};
  function save(){
    if(!items.length&&!budget&&!color)return setStatus("Elige productos, un presupuesto o un color para guardar.");
    if(items.length>100||!/^\d{0,5}(?:\.\d{1,2})?$/.test(budget)||!/^\p{L}{0,20}$/u.test(color))
      return setStatus("Revisa el presupuesto y el color. Puedes guardar hasta 100 referencias.");
    const value={at:Date.now(),lines:items.map(i=>({code:i.code,qty:i.quantity,mode:i.mode})),budget,color};
    try{localStorage.setItem(memoryKey(session),JSON.stringify(value));setSaved(value);setStatus("Selección guardada durante 7 días en este navegador.");}
    catch{setStatus("Tu navegador no permite guardar la selección.");}
  }
  async function recover(){
    const current=savedChoice(session);
    if(!current){setSaved(undefined);return setStatus("No hay una selección guardada vigente en esta consulta.");}
    setBudget(current.budget);setColor(current.color);
    if(!current.lines.length)return setStatus("Preferencias recuperadas. Puedes buscar un producto con esos filtros.");
    setWorking(true);
    try{
      const {products}=await currentCartProducts(current.lines.map(l=>l.code));
      if(!mounted.current||savedChoice(session)?.at!==current.at)return;
      let added=0;
      for(const line of current.lines){
        const cart=useCartStore.getState();
        const product=products.find(p=>p.code===line.code);
        if(!product?.isVisible||!product.hasPhoto||product.unitPrice<=1||cart.items.some(i=>i.code===line.code||i.id===product.id))continue;
        if(line.mode==="box"&&(!product.unitsPerBox||!product.boxPrice))continue;
        if(line.qty*(line.mode==="box"?product.unitsPerBox!:1)>product.stockUnits)continue;
        cart.addItem(product,line.mode,line.qty);added++;
      }
      setStatus("Productos recuperados con precio actual: "+added+". Los que ya tenías o no están disponibles se omitieron. Revisa tu selección antes de confirmar.");
    }catch{setStatus("No pude comprobar el catálogo. Intenta de nuevo.");}finally{setWorking(false);}
  }
  async function lookup(kind:"photo"|"voice"|"last"|"week"){
    setWorking(true);setStatus("");setFound([]);
    try{
      const samples=file?await frameData(file):new FormData();
      const result=await customerLookup(session,kind,samples);
      setFound(result.codes);setStatus(result.text||"Selecciona el modelo para consultar la ficha.");
    }catch{setStatus("No pude completar la consulta. Prueba con una foto más pequeña o escribe el código.");}
    finally{setWorking(false);}
  }
  const previous=tab==="last"||tab==="week";
  const documentFile=file&&["application/pdf","text/plain"].includes(file.type);
  return <Modal title={customerBotName} variant="sheet" close={close}>
    <h2>{customerBotName}</h2>
    <div style={{display:"grid",gap:10,color:"#173d36",lineHeight:1.4}}>
      {tab==="compare"&&<>
        <strong>Comparar productos</strong>
        <p>Usa los modelos de tu selección o escribe de dos a cinco códigos separados por espacios.</p>
        <input aria-label="Códigos para comparar" style={field} maxLength={135} value={query}
          placeholder="N1153 N1331" onChange={e=>setQuery(e.target.value)}/>
        {refs.length>=2&&<button type="button" style={compact} onClick={()=>setQuery(refs.slice(0,5).join(" "))}>Usar {refs.slice(0,5).join(", ")}</button>}
        <button type="button" style={visualButton} onClick={()=>{
          const ids=[...new Set(query.toUpperCase().split(/[,;\s]+/).filter(k=>k&&k!=="Y"))];
          if(ids.length<2||ids.length>5||ids.some(id=>!(/^[A-Z]{1,8}-?\d{2,}[A-Z0-9-]*$/.test(id))))return setStatus("Escribe de dos a cinco códigos diferentes.");
          ask("Compara "+ids.join(" y "));
        }}>Comparar en el chat</button>
      </>}
      {(tab==="save"||tab==="load")&&<>
        <strong>{tab==="save"?"Guardar memoria":"Recuperar memoria"}</strong>
        <p>Solo en este navegador y esta consulta, durante 7 días. Se guardan códigos, cantidades, modalidad, color y presupuesto. Los precios se vuelven a consultar.</p>
        {tab==="load"&&<><p>{saved?("Productos guardados: "+saved.lines.length):"No hay una selección guardada vigente."}</p>
          <button type="button" disabled={working||!saved} style={visualButton} onClick={()=>void recover()}>Recuperar sin reemplazar mi carrito</button></>}
        <label>Presupuesto por unidad (S/)<input style={field} inputMode="decimal" maxLength={8} value={budget} onChange={e=>setBudget(e.target.value.replace(",","."))}/></label>
        <label>Color preferido<input style={field} maxLength={20} value={color} onChange={e=>setColor(e.target.value.trim())}/></label>
        {tab==="save"&&<button type="button" style={visualButton} onClick={save}>Guardar memoria</button>}
        <button type="button" disabled={working} style={compact} onClick={basket}>Ver mi selección</button>
        <label>Producto para buscar<input style={field} placeholder="Ventiladores" maxLength={70} value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <button type="button" style={compact} disabled={working||!query.trim()} onClick={()=>{
          if((budget&&(!/^\d{1,5}(?:\.\d{1,2})?$/.test(budget)||Number(budget)<=0))||!/^\p{L}{0,20}$/u.test(color))return setStatus("Revisa el presupuesto y el color.");
          ask("Busco "+query.trim()+(color?" "+color:"")+(budget?" hasta S/ "+budget:""));
        }}>Buscar con estas preferencias</button>
      </>}
      {tab==="forget"&&<><p>Se eliminará solo la copia guardada en este navegador. Tu carrito y tus pedidos se conservarán.</p>
        <button type="button" style={visualButton} onClick={()=>{try{localStorage.removeItem(memoryKey(session));setSaved(undefined);setBudget("");setColor("");setStatus("Memoria eliminada.");}catch{setStatus("No pude eliminar la copia.");}}}>Olvidar memoria</button></>}
      {previous&&<>
        <p>Consulta tus compras confirmadas con tu cuenta de cliente. Los precios y la disponibilidad se actualizan al consultar.</p>
        <button type="button" style={compact} disabled={working} onClick={()=>void lookup("last")}>Mi última compra</button>
        <button type="button" style={compact} disabled={working} onClick={()=>void lookup("week")}>Compra de la semana pasada</button>
      </>}
      {tab==="media"&&<>
        <p>Busca un producto con una foto o hasta tres capturas de un video. También puedes transcribir un audio corto. Evita documentos personales y comprobantes.</p>
        <input aria-label="Archivo de producto" style={{maxWidth:"100%"}} type="file" disabled={working}
          accept="image/png,image/webp,image/jpeg,video/mp4,video/quicktime,video/webm,audio/*,application/pdf,text/plain" onChange={e=>{
            const f=e.target.files?.[0];setFile(undefined);setFound([]);setStatus("");
            if(f&&f.size>0&&f.size<=12*1024*1024)setFile(f);else if(f)setStatus("Elige un archivo de hasta 12 MB.");
          }}/>
        {file&&<><FilePreview file={file}/>{documentFile?<p>Documento seleccionado para vista local. Los PDF y TXT no se guardan ni se envían. Usa una captura de la ficha para buscar el producto.</p>:
          <button type="button" style={visualButton} disabled={working} onClick={()=>void lookup(file.type.startsWith("audio/")?"voice":"photo")}>{file.type.startsWith("audio/")?"Transcribir audio":"Buscar coincidencias"}</button>}</>}
      </>}
      <div role="status" style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{working?"Consultando…":status}</div>
      {found.map(code=><button style={compact} type="button" key={code} onClick={()=>ask("Muéstrame "+code)}>Consultar {code} en el chat</button>)}
      <button type="button" style={{minHeight:44,color:"#006453"}} disabled={working} onClick={close}>Volver al chat</button>
    </div>
  </Modal>;
}

async function readHistory(id: string, signal: AbortSignal, before?: string) {
  const response = await fetch("/api/shop-assistant/history", {
    headers: { "x-web-session": id, ...(before ? { "x-history-before": before } : {}) },
    cache: "no-store", signal,
  });
  if (!response.ok) throw new Error("history");
  const payload = await response.json() as {
    messages?: ChatMessage[]; older?: string; firstName?: string; hasContact?: boolean; messengerOrigin?: boolean;
  };
  if (!Array.isArray(payload.messages)) throw new Error("history");
  return {
    messages: payload.messages.filter(message => message && typeof message.text === "string")
      .map(message => ({ ...message, createdAt: message.createdAt || new Date().toISOString() })),
    older: payload.older || null,
    firstName: payload.firstName ?? "",
    hasContact: payload.hasContact === true,
    messengerOrigin: payload.messengerOrigin === true,
  };
}

async function resumeContact(sessionId: string, signal: AbortSignal, phone?: string, privateLink = false): Promise<string | null> {
  const response = await fetch("/api/shop-assistant/contact", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal,
    body: JSON.stringify({ action: "resume", sessionId, phone,
      ...(privateLink ? { privateLink: true } : { useRegisteredContact: true }) }),
  });
  if (!response.ok) throw new Error("resume");
  const { resumedSession } = await response.json();
  return resumedSession || null;
}

type ContactResult = { id: string } | { error: string };
async function registerContact(sessionId: string, contact: StoreVisitorProfile, signal: AbortSignal, remember: boolean, recoverOnly?: true): Promise<ContactResult> {
  const response = await fetch("/api/shop-assistant/contact", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal,
    body: JSON.stringify({ sessionId, contact, remember, recoverOnly }),
  });
  const result = await response.json();
  if (!response.ok) return { error: result.error || "Revisa tus datos de contacto." };
  if (signal.aborted) throw signal.reason;
  const id = remember && result.resumedSession ? result.resumedSession : sessionId;
  if (remember) webSession(() => id, null, true);
  return { id };
}

// A burst of tabs can all read the empty history before the first save completes.
// Recheck the shared session under a browser-wide lock before creating anything.
async function openContact(sessionId: string, contact: StoreVisitorProfile | null, signal: AbortSignal, create: boolean) {
  const open = async () => {
    const id = await resumeContact(sessionId, signal, contact?.phone);
    signal.throwIfAborted();
    if (id) {
      if (id !== savedWebSession()) webSession(() => id, null, true);
      return { id };
    }
    // An archive can open an existing registration using the saved profile.
    // Recovery-only prevents attaching an unrelated profile to that archive.
    return contact ? registerContact(sessionId, contact, signal, true, create ? undefined : true) : null;
  };
  return create && contact && navigator.locks
    ? navigator.locks.request("super-web-contact", { signal }, open) : open();
}

function webQuoteText(message?: ChatMessage) {
  return message?.agent && /^astra-web-[a-f0-9]{64}$/.test(message.id) ? message.text : "";
}

function webProposal(message?: ChatMessage) {
  return message?.agent && message.proposal?.items.every(line =>
    line.mode === "unit" && line.priceCents > 100) ? message.proposal : undefined;
}

function StoreThread({ businessName, currencySymbol, initialCatalog }: AssistantWorkspaceProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [replyTo, setReplyTo] = useState<MessageReply>();
  const [toolTab,setToolTab]=useState<ToolTab>("media");
  const [linkedQuote,setLinkedQuote]=useState(false);
  useEffect(()=>{const check=()=>setLinkedQuote(/^#cotizar-(envio|producto)$/.test(window.location.hash));check();window.addEventListener("hashchange",check);return()=>window.removeEventListener("hashchange",check);},[]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [initialDraft, setInitialDraft] = useState("");
  const archiveMessage = useRef("");
  const referral = useRef<string | undefined>(undefined);
  const [dismissedAlerts, setDismissedAlerts] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [restoreError, setRestoreError] = useState(false);
  const [messengerTransfer, setMessengerTransfer] = useState<{ token: string; failed: boolean } | null>(null);
  const [expiredMessenger, setExpiredMessenger] = useState(false);
  useEffect(() => {
    const openLink = () => {
      if (/^#messenger=[a-f0-9-]{36}$/i.test(location.hash)) setAttempt(n => n + 1);
    };
    window.addEventListener("hashchange", openLink);
    return () => window.removeEventListener("hashchange", openLink);
  }, []);
  const restoreId = useRef<string | null>(null);
  const privateLink = useRef(false);
  const [personalBrowser, setPersonalBrowser] = useState(false);
  const [older, setOlder] = useState<string | null>(null);
  const [paging, setPaging] = useState<"idle" | "loading" | "failed">("idle");
  const pageRequest = useRef<AbortController | null>(null);
  const scrollAnchor = useRef<{ node: Element; top: number } | null>(null);
  const [firstName, setFirstName] = useState("");
  const [hasContact, setHasContact] = useState(false);
  const alerts = useChatAlerts(hasContact ? sessionId : null);
  const installation = useChatInstall();
  // Keep contact events for inbox and polling, never for the conversation bubbles.
  const { timeline: events, label, incoming, refresh } = useWebChat(sessionId, messages, hasContact, setHasContact);
  const timeline = useMemo(() => visibleWebMessages(events), [events]);
  const {labels:captions,endings,hidden}=photoPresentation(timeline);
  const webPick=useRef<HTMLInputElement>(null);
  const [calling, setCalling] = useState(false);
  const [contactError, setContactError] = useState("");
  const contactForm = useRef<HTMLFormElement>(null);
  const [loading, setLoading] = useState(false);
  const [startedAt, setStartedAt] = useState("");
  const [note, setNote] = useState("");
  const [delivery, setDelivery] = useState<CheckoutMode | "delivery">("pickup");
  const [proposalId, setProposalId] = useState("");
  const [localDistrict, setLocalDistrict] = useState<Destination>();
  const [address, setAddress] = useState("");
  const [reference, setReference] = useState("");
  const [district, setDistrict] = useState<Destination>();
  const [agency, setAgency] = useState("");
  const [givenNames, setGivenNames] = useState("");
  const [surnames, setSurnames] = useState("");
  const [dni, setDni] = useState("");
  const [recipient, setRecipient] = useState("");
  const [phone, setPhone] = useState("");
  const [sendingVoice, setSendingVoice] = useState(false);
  const [sendingOrder, setSendingOrder] = useState(false);
  const [orderError, setOrderError] = useState("");
  const pendingOrder = useRef<{ signature: string; requestId: string } | null>(null);
  const [requestedOverlay, setOverlay] = useState<Overlay | null>(initialCatalog ? "catalog" : null);
  const [messengerOrigin, setMessengerOrigin] = useState(false);
  const messengerToken = messengerTransfer?.token;
  const showWelcome = Boolean(sessionId && !hasContact);
  const readingArchive = showWelcome && (messages.length > 0 || !!older);
  const transferringMessenger = Boolean(sessionId && hasContact && messengerToken && !messengerTransfer?.failed);
  // Keep the original destination (for example a pending order) under the guide.
  const installing = hasContact && installation.needsAppleGuide && installation.guideFor === sessionId && !incoming && !calling;
  const overlay = restoreError || !sessionId ? null : showWelcome && !readingArchive ? "contact"
    : installing ? "install" : requestedOverlay==="customerTools"&&label ? null : requestedOverlay;
  const profile = overlay === "contact" && personalBrowser ? readStoreVisitorProfile() : null;
  const [brandPosterOpen, setBrandPosterOpen] = useState(false);
  const [lastReadAgent, setLastReadAgent] = useState<string>();
  const lastAgent = timeline.findLast(item => item.agent)?.id;
  const [gallery,setGallery]=useState<CategoryEnd>();
  function showCategory(group?:CategoryEnd) { setGallery(group); setLastReadAgent(lastAgent); setOverlay("catalog"); }
  function openCatalog() { showCategory(); }
  const active = useRef<AbortController | null>(null);
  const read = useRef(new Set<string>());
  const chatBody = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  const items = useCartStore(state => state.items);
  const setQuantity = useCartStore(state => state.setQuantity);
  const removeItem = useCartStore(state => state.removeItem);

  useEffect(() => {
    if (!sessionId || overlay || calling || incoming || !chatBody.current) return;
    const root = chatBody.current;
    const pending = new Set<string>();
    let timer: number | undefined;
    const controller = new AbortController();
    const observer = new IntersectionObserver(entries => {
      if (document.hidden) return;
      for (const entry of entries) {
        if (!(entry.isIntersecting && entry.intersectionRect.height >= Math.min(entry.boundingClientRect.height, 24))) continue;
        const id = (entry.target as HTMLElement).dataset.messageId;
        if (id && !read.current.has(id)) pending.add(id);
      }
      if (pending.size && timer === undefined) timer = window.setTimeout(() => {
        timer = undefined;
        const ids = [...pending];
        pending.clear();
        for (let i = 0; i < ids.length; i += 20) {
          const batch = ids.slice(i, i + 20);
          void fetch("/api/shop-assistant/history", {
            method: "PATCH", headers: { "Content-Type": "application/json", "x-web-session": sessionId },
            body: JSON.stringify({ ids: batch }), signal: controller.signal,
          }).then(response => { if (response.ok) batch.forEach(id => read.current.add(id)); }).catch(() => {});
        }
      }, 300);
    }, { root, threshold: [0, 0.5, 1] });
    function observeVisible() {
      observer.disconnect();
      if (document.hidden) return;
      root.querySelectorAll<HTMLElement>("[data-message-id]").forEach(item => {
        if (item.dataset.messageId && !read.current.has(item.dataset.messageId)) observer.observe(item);
      });
    }
    observeVisible();
    document.addEventListener("visibilitychange", observeVisible);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("visibilitychange", observeVisible);
    };
  }, [calling, incoming, overlay, sessionId, timeline]);

  useEffect(() => {
    let disposed = false;
    const history = new AbortController();
    void (async () => {
      if (!isCartStoreHydrated()) await rehydrateCartStore();
      if (history.signal.aborted) return;
      const fromUrl = new URLSearchParams(window.location.search).get("s");
      // Keep the same capability for retries, including single-use notification links.
      const link = fromUrl || (!restoreId.current && notificationSession());
      if (link) privateLink.current = link !== savedWebSession();
      if (fromUrl && !privateLink.current) {
        const personalUrl = new URL(window.location.href);
        personalUrl.searchParams.delete("s");
        window.history.replaceState(window.history.state, "", personalUrl);
      }
      let id = restoreId.current ?? webSession(newId, link || null);
      restoreId.current = id;
      const source = /^#astra=([a-f0-9]{48})$/.exec(window.location.hash);
      if (initialCatalog && source && !fromUrl) {
        referral.current = source[1];
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      }

      let restored: ChatMessage[];
      const messenger = !fromUrl && !initialCatalog && /^#messenger=([a-f0-9-]{36})$/i.exec(window.location.hash);
      const timeout = window.setTimeout(() => history.abort(), 15000);
      try {
        let result = await readHistory(id, history.signal);
        if (history.signal.aborted) return;
        // An archived history can still resume a known chat, but must never
        // receive another person's details just because a store profile exists.
        if (privateLink.current && !result.hasContact) {
          const repaired = await resumeContact(id, history.signal, undefined, true);
          if (repaired === id) result = await readHistory(id, history.signal);
        } else if (!result.hasContact) {
          const visitor = readStoreVisitorProfile();
          const saved = await openContact(id, visitor, history.signal, !result.messages.length && !result.older);
          if (history.signal.aborted) return;
          if (saved && "id" in saved) {
            restoreId.current = id = saved.id;
            result = await readHistory(id, history.signal);
            if (history.signal.aborted) return;
          } else if (saved) {
            setContactError(saved.error);
          }
        }
        setPersonalBrowser(!privateLink.current);
        restored = result.messages;
        if (messenger && window.location.hash === messenger[0]) {
          setMessengerTransfer({ token: messenger[1], failed: false });
          setExpiredMessenger(false);
        }
        setRestoreError(false);
        setFirstName(result.firstName);
        setHasContact(result.hasContact);
        setMessengerOrigin(result.messengerOrigin);
        setOlder(result.older);
      } catch {
        if (!disposed) setRestoreError(true);
        return;
      } finally {
        window.clearTimeout(timeout);
      }
      // A store link opens the existing checkout. Only its confirmation can place an order.
      if (!initialCatalog && !fromUrl && window.location.hash === STORE_ORDER_HASH) {
        if (useCartStore.getState().items.length) setOverlay("order");
        else window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      }
      const inquiry = !initialCatalog && !fromUrl && catalogDraft(window.location.hash);
      if (inquiry) {
        setInitialDraft(inquiry);
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      }
      setStartedAt(restored[0]?.createdAt || new Date().toISOString());
      setMessages(restored);
      if (initialCatalog) setLastReadAgent(restored.findLast(item => item.agent)?.id);
      setSessionId(id);
    })();
    return () => {
      disposed = true;
      history.abort();
      pageRequest.current?.abort();
      active.current?.abort();
    };
  }, [initialCatalog, attempt]);

  const restoreChat = useCallback((id: string) => {
    restoreId.current = id;
    setContactError("");
    setMessages([]);
    setOlder(null);
    setStartedAt("");
    setReplyTo(undefined);
    setSessionId(null);
    setHasContact(false);
    setOverlay(value => value === "contact" ? null : value);
    setAttempt(value => value + 1);
  }, []);

  // Tabs left at the welcome screen should follow a successful registration
  // without interrupting active or private conversations.
  useEffect(() => {
    if (!showWelcome || readingArchive || !personalBrowser || !sessionId || loading) return;
    const controller = new AbortController();
    let timer: number | undefined;
    const check = async () => {
      const raw = contactForm.current?.querySelector<HTMLInputElement>("[name=phone]")?.value;
      const phone = raw && webContactSchema.shape.phone.safeParse(raw);
      if (phone && !phone.success) return;
      try {
        const id = await resumeContact(savedWebSession() ?? sessionId, controller.signal, phone ? phone.data : undefined);
        if (!id || controller.signal.aborted || active.current) return;
        restoreChat(id);
      } catch { /* A later focus or manual submission retries the lookup. */ }
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(check, 120);
    };
    const changed = (event: StorageEvent) => {
      if (event.key === webChatReadyKey && event.newValue) schedule();
    };
    window.addEventListener("storage", changed);
    window.addEventListener("focus", schedule);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener("storage", changed);
      window.removeEventListener("focus", schedule);
    };
  }, [showWelcome, readingArchive, personalBrowser, sessionId, loading, restoreChat]);

  useEffect(() => {
    // Import the original question only after this session has saved both contact fields.
    if (!sessionId || !messengerToken || !transferringMessenger) return;
    const request = new AbortController();
    let disposed = false;
    const timeout = window.setTimeout(() => request.abort(), 12000);
    void (async () => {
      try {
        const response = await fetch("/api/shop-assistant/messenger", {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: request.signal,
          body: JSON.stringify({ token: messengerToken, sessionId }),
        });
        if (response.ok) {
          const result = await readHistory(sessionId, request.signal);
          if (disposed) return;
          setMessages(result.messages);
          setOlder(result.older);
          setFirstName(result.firstName);
          setHasContact(result.hasContact);
          setMessengerOrigin(result.messengerOrigin);
          refresh();
        } else if (response.status === 409) {
          if (!disposed) setHasContact(false);
          return;
        } else if (response.status === 410 || response.status === 400) {
          if (disposed) return;
          setExpiredMessenger(true);
        } else {
          throw Error("messenger_unavailable");
        }
        if (window.location.hash === "#messenger=" + messengerToken) {
          window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
        }
        setMessengerTransfer(null);
      } catch {
        if (!disposed) setMessengerTransfer({ token: messengerToken, failed: true });
      } finally {
        window.clearTimeout(timeout);
      }
    })();
    return () => {
      disposed = true;
      request.abort();
      window.clearTimeout(timeout);
    };
  }, [sessionId, messengerToken, transferringMessenger, refresh]);

  // Preserve the order destination while collecting the required contact details.
  useEffect(() => {
    if (sessionId && overlay === "order" && window.location.hash === STORE_ORDER_HASH) {
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }
  }, [sessionId, overlay]);

  async function loadEarlier() {
    if (!sessionId || !older || pageRequest.current) return;
    const request = new AbortController();
    pageRequest.current = request;
    setPaging("loading");
    const timeout = window.setTimeout(() => request.abort(), 15000);
    try {
      const result = await readHistory(sessionId, request.signal, older);
      if (pageRequest.current !== request) return;
      if (result.firstName) setFirstName(result.firstName);
      const node = chatBody.current?.querySelector("article");
      if (node) scrollAnchor.current = { node, top: node.getBoundingClientRect().top };
      setMessages(current => {
        const known = new Set(current.map(message => message.id));
        return [...result.messages.filter(message => !known.has(message.id)), ...current]
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      });
      setOlder(result.older);
      setPaging("idle");
    } catch {
      if (pageRequest.current === request) setPaging("failed");
    } finally {
      window.clearTimeout(timeout);
      if (pageRequest.current === request) pageRequest.current = null;
    }
  }

  useLayoutEffect(() => {
    const body = chatBody.current!;
    const anchor = scrollAnchor.current;
    scrollAnchor.current = null;
    if (anchor?.node.isConnected) body.scrollTop += anchor.node.getBoundingClientRect().top - anchor.top;
    else body.scrollTop = latestPosition(body);
  }, [timeline, loading]);

  useEffect(() => {
    // iOS resizes the visual viewport when its keyboard opens, even with 100dvh.
    const viewport = window.visualViewport;
    const shell = page.current!;
    const body = chatBody.current!;
    let atBottom = true;
    function rememberPosition() {
      atBottom = body.scrollHeight - body.clientHeight - body.scrollTop < 48 || Math.abs(latestPosition(body) - body.scrollTop) < 2;
    }
    const observer = new ResizeObserver(() => {
      if (atBottom) body.scrollTop = latestPosition(body);
    });
    observer.observe(body);
    body.addEventListener("scroll", rememberPosition);
    function fitKeyboard() {
      if (!viewport || viewport.scale !== 1) return;
      shell.style.setProperty("--visible-height", `${viewport.height}px`);
      shell.style.setProperty("--visible-top", `${viewport.offsetTop}px`);
    }
    fitKeyboard();
    viewport?.addEventListener("resize", fitKeyboard);
    viewport?.addEventListener("scroll", fitKeyboard);
    return () => {
      observer.disconnect();
      body.removeEventListener("scroll", rememberPosition);
      viewport?.removeEventListener("resize", fitKeyboard);
      viewport?.removeEventListener("scroll", fitKeyboard);
    };
  }, []);

  const lastText = timeline.findLast(m => (!m.agent || !m.catalogPhoto) &&
    m.meta?.intent !== shippingPaymentMenu.intent && !(m.role === "user" && isShippingPaymentMenu(m.text)));
  const proposal = !label ? webProposal(lastText) : undefined;
  const editingShalom = overlay === "cartShalom" || overlay === "proposalShalom";
  const directMode = overlay === "proposalShalom" ? "shalom" :
    overlay === "shalom" || overlay === "lima" || overlay === "pickup" || overlay === "courier" ? overlay : undefined;
  const direct = directMode && lastText?.id === proposalId ? proposal : undefined;
  const mode = directMode ?? delivery;
  const selectedLines = direct?.items ?? items;
  const cartCents = items.reduce((sum, item) => sum + Math.round(linePrice(item) * 100) * item.quantity, 0);
  const subtotal = direct?.subtotalCents ?? cartCents;
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  const carton = selectedLines.some(i=>i.mode==="box");
  const usingShalom = mode === "shalom" && !carton;
  const usingLima = mode === "lima" && !carton;
  const transferCents = usingShalom ? shalomFee(subtotal) : 0;
  const totalCents = subtotal + (usingLima ? localDistrict?.price ?? 0 : transferCents);
  const lima = usingLima ? limaDelivery.safeParse({
    district:localDistrict?.name, address, reference, recipient, phone,
  }).data : undefined;
  const province = district && !isMetroDistrict(district.name, district.area);
  const shipping = usingShalom ? shalomDelivery.safeParse({
    district: district?.name, area: district?.area, agency, phone,
    ...(province ? {recipient:givenNames, surnames, dni} : {recipient}),
  }).data : undefined;
  const office = shipping && shalomOffices(shipping.district,shipping.area).find(row=>row.name===shipping.agency);
  const grandTotal = money(totalCents / 100, currencySymbol);
  const savingOrRestoring = loading || sendingVoice || sendingOrder || transferringMessenger || !sessionId;
  const busy = savingOrRestoring || !hasContact;
  const incomplete = (usingShalom && !office) || (usingLima && !lima);
  const reviewFreight = mode === "delivery" || (usingLima && localDistrict?.price === null);
  const totalLabel = reviewFreight || (usingLima && !localDistrict) ? "Subtotal" :
    usingLima ? "Total con envío" : usingShalom ? "Pago a Super" : "Total";
  const submitLabel = sendingOrder ? "Enviando pedido…" : carton ? "Consultar a una asesora" :
    reviewFreight ? "Solicitar cotización de envío" : label === "Te atiende un asesor" ? "Enviar pedido a la asesora" :
    direct ? "Confirmar pedido y ver QR" : "Enviar pedido y ver QR";
  const orderNumber = !label ? chatOrderHeading.exec(webQuoteText(lastText))?.[1] : undefined;
  const chatReceipt=lastText?.agent && (orderNumber || lastText.paymentSheet ||
    /^astra-(?:handoff|payment)-/.test(lastText.id) && /pedido /i.test(lastText.text) && chatOrderReferences(lastText.text).length>0)
    ? lastText.text : "";
  // Keep each menu with the turn that created it. Old prompts must never
  // send a bare selection or a cancellation against a different order.
  function messageMenus(message: ChatMessage) {
    if (!message.agent) return null;
    const quote = webQuoteText(message);
    const proposal = webProposal(message);
    const orderNumber = chatOrderHeading.exec(quote)?.[1];
    const choices = quote.startsWith("¿Cuál prefieres?") && !captions.has(message.id) &&
      !timeline.some(m => m.catalogPhoto && m.id.startsWith(message.id + "-photo-") && catalogPhotoCode(m.catalogPhoto))
      ? [...quote.matchAll(/^([1-5])\. /gm)].map(m => m[1]) : [];
    if (!proposal && !orderNumber && choices.length < 2) return null;
    const archived = !!label || message.id !== lastText?.id;
    const disabled = archived || busy;
    const archivedStyle = archived ? { opacity: 0.7 } : undefined;
    return <>
      {(orderNumber || proposal) && <div className={styles.prompts} style={archivedStyle} aria-label="Continuar pedido">
        {proposal ? <>
          {deliveryOptions.map(({mode, label, Icon}) => <button type="button" key={mode}
            disabled={disabled} onClick={() => chooseDelivery(mode, true)}>
            <Icon size={18} aria-hidden /> {label}
          </button>)}
        </> : orderNumber && quote.includes("«Confirmo mi pedido»") ?
          <button type="button" disabled={disabled} onClick={()=>void send("Confirmo mi pedido "+orderNumber)}>
            {quote.includes("solicitar la cotización")?"Confirmar y cotizar envío":"Confirmar pedido y ver QR"}
          </button> : quote.includes("¿Recojo en tienda o envío?") && <>
            <button type="button" disabled={disabled} onClick={()=>void send("Recojo en tienda")}>Recojo en tienda</button>
            <button type="button" disabled={disabled} onClick={()=>void send("Quiero envío")}>Envío por cotizar</button>
          </>}
        <button type="button" disabled={disabled} onClick={()=>void send("Cancelar mi pedido")}>Descartar resumen</button>
      </div>}
      {choices.length>1 && <div className={styles.prompts} style={archivedStyle} aria-label="Elegir producto">
        {choices.map(n=><button key={n} type="button" disabled={disabled} onClick={()=>void send(n)}>Opción {n}</button>)}
      </div>}
    </>;
  }

  function openTools(which:ToolTab){setToolTab(which);setOverlay("customerTools");}
  async function send(text: string, fromTools=false, productQuestionCode?:string, galleryCodes?:string[], quote?: MessageReply) {
    if (!hasContact) return;
    const message = text.trim();
    if(!quote && !fromTools && !label && !direct && !chatReceipt && !busy && !proposal){
      const q=message.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[¿?¡!.]/g,"").trim();
      const commands=new Map<string,ToolTab>([
        ["guardar memoria","save"],["recuperar memoria","load"],["olvidar memoria","forget"],
        ["mi ultima compra","last"],["mi ultimo pedido","last"],["compra de la semana pasada","week"],
        ["buscar por foto","media"],["buscar por video","media"],["comparar productos","compare"],
      ]);
      const command=commands.get(q);
      if(command)return openTools(command);
      if(["mi seleccion","mi carrito","ver carrito"].includes(q))return setOverlay("order");
      if(q==="ver catalogo")return openCatalog();
    }
    if (!message || !sessionId || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const userMessage: ChatMessage = {
      id: newId(), role: "user", text: message, createdAt: new Date().toISOString(),
      replyTo: quote,
    };
    if (quote) setReplyTo(undefined);
    setMessages(current => [...current, { ...userMessage, status: "pending" }]);
    setLoading(true);
    let reply: ShopAssistantReply & { createdAt?: string };
    let failed = false;
    try {
      const response = await fetch("/api/shop-assistant", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({
          message, presentation: "web-carousel", context: { sessionId }, productQuestionCode, galleryCodes,
          replyToMessageId: quote?.id,
            recentMessages: messages.filter(item => !item.agent && !item.voiceId && !item.webOrder && item.meta?.intent !== "web-call").slice(-24).map(item => ({ role: item.role, text: item.text.slice(0, 1600) })),
        }),
      });
      if (quote && response.status === 409) {
        failed = true;
        reply = { text: "No se envió tu respuesta porque el mensaje citado ya no está disponible." };
      } else {
        if (!response.ok) throw new Error("assistant_unavailable");
        reply = await response.json() as ShopAssistantReply;
        if (typeof reply.text !== "string") throw new Error("invalid_response");
      }
    } catch {
      failed = true;
      reply = { text: "No pude consultar el catálogo en este momento. Inténtalo nuevamente o pide apoyo a un asesor." };
    }
    if (controller.signal.aborted) return;
    active.current = null;
    const createdAt = reply.createdAt || new Date().toISOString();
    const answer: ChatMessage = { ...reply, id: newId(), role: "assistant", createdAt };
    setMessages(current => {
      const updated = current.map(item => item.id !== userMessage.id ? item :
        { ...userMessage, createdAt, status: failed ? "failed" as const : undefined });
      return reply.text ? [...updated, answer] : updated;
    });
    setLoading(false);
  }

  const sendVoice: SendVoice = async (file, requestId) => {
    if (!sessionId || !hasContact || active.current) throw new Error("Espera a que termine el envío anterior.");
    const controller = new AbortController();
    active.current = controller;
    setSendingVoice(true);
    const timeout = window.setTimeout(() => controller.abort(), 45000);
    try {
      const photo=file.type.startsWith("image/");
      const response = await fetch(photo ? "/api/shop-assistant/photo" : "/api/shop-assistant/voice", {
        method: "POST", body: file, signal: controller.signal,
        headers: { "Content-Type": file.type, "x-web-session": sessionId, "x-web-request-id": requestId },
      }).catch(() => null);
      const result = await response?.json().catch(() => null) as { error?: string; message?: ChatMessage; chatCode?: string } | null;
      const saved = result?.message;
      if (!response?.ok || !saved?.id || (!photo && !saved.voiceId)) {
        throw new Error(result?.error || "No se pudo enviar. Revisa tu conexión y vuelve a intentarlo.");
      }
      if (active.current !== controller) return;
      setMessages(current => current.some(m => m.id === saved.id) ? current : [...current, saved]);
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        setSendingVoice(false);
      }
    }
  };

  function chooseDelivery(value: CheckoutMode, fromSummary = false) {
    if (fromSummary) {
      if (!lastText?.id || !proposal) return;
      setProposalId(lastText.id);
      setOverlay(value === "shalom" ? "proposalShalom" : value);
    } else {
      setDelivery(value);
      if (value === "shalom") setOverlay("cartShalom");
    }
    setOrderError("");
    const customer = readStoreVisitorProfile();
    if (!recipient) setRecipient(customer?.name ?? "");
    if (!phone) setPhone((customer?.phone ?? "").replace(/\D/g, "").replace(/^519(\d{8})$/, "9$1"));
  }

  async function sendOrder() {
    if (!sessionId || !hasContact || !selectedLines.length || active.current || (directMode && !direct) || incomplete) return;
    if(carton) {
      const detail=items.map(i=>i.quantity+(i.mode==="box"?" cajones de ":" unidades de ")+i.code).join(", ");
      return send("Quiero cotizar por cajón. "+detail+". "+(delivery==="courier"?"Enviar mi propio motorizado":delivery==="pickup"?"Recojo en nuestra tienda":"Envío")+(note ? ". "+note : ""));
    }
    const controller = new AbortController();
    active.current = controller;
    setSendingOrder(true);
    setOrderError("");
    const timeout = window.setTimeout(() => controller.abort(), 30000);
    try {
      const draft = {
        sessionId, delivery: pickupMode(mode) ? "pickup" : "delivery",
        pickupByCourier: mode === "courier" ? true : undefined, shalom: shipping, lima,
        note: direct ? "" : note.trim(), totalCents, referral: direct ? undefined : referral.current, confirmOrder: true,
        summaryId: direct ? lastText?.id : undefined,
        items: direct ? direct.items.map(({code,mode,quantity,priceCents,unitsPerBox}) =>
          ({code,mode,quantity,priceCents,unitsPerBox})) : items.map(item => ({
          code: item.code, mode: item.mode, quantity: item.quantity, priceCents: Math.round(linePrice(item) * 100),
          unitsPerBox: item.mode === "box" ? item.unitsPerBox : null,
        })),
      };
      const signature = JSON.stringify(draft);
      if (pendingOrder.current?.signature !== signature) {
        pendingOrder.current = { signature, requestId: newId() };
      }
      const response = await fetch("/api/shop-assistant/order", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ ...draft, requestId: pendingOrder.current.requestId }),
      });
      const result = await response.json() as { message?: ChatMessage; error?: string; chatCode?: string };
      if (active.current !== controller) return;
      if (!response.ok) {
        setOrderError(result.error || "No pudimos enviar el pedido. Vuelve a intentarlo.");
        if (!direct && response.status === 409) {
          const latest = await currentCartProducts([...new Set(items.map(item => item.code))]);
          const store = useCartStore.getState();
          if (active.current === controller && store.items === items) store.reconcileProducts(latest.products);
        }
        return;
      }
      const saved = result.message;
      if (!saved?.webOrder || !saved.id) throw new Error("order_response");
      setMessages(history => history.some(m => m.id === saved.id) ? history : [...history, saved]);
      pendingOrder.current = null;
      refresh(); // Fetch the private payment sheet even if the live event was missed.
      if (!direct) {
        referral.current = undefined;
        // Do not remove other products added while the request was in flight.
        const submitted = new Map(items.map(item => [item.key, item.quantity]));
        useCartStore.setState(state => ({ items: state.items.flatMap(item => {
          const quantity = item.quantity - (submitted.get(item.key) ?? 0);
          return quantity > 0 ? [{ ...item, quantity }] : [];
        }) }));
        setNote("");
        setDelivery("pickup");
      }
      setDistrict(undefined);
      setLocalDistrict(undefined);
      setAddress("");
      setReference("");
      setAgency("");
      setGivenNames("");
      setSurnames("");
      setDni("");
      setRecipient("");
      setPhone("");
      setOverlay(null);
    } catch {
      if (active.current === controller) setOrderError("No pudimos confirmar el envío. Reintenta con el mismo pedido.");
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        setSendingOrder(false);
      }
    }
  }

  function showContact() {
    setContactError("");
    setOverlay("contact");
  }

  async function finishContact(id: string, signal: AbortSignal) {
    const message = archiveMessage.current;
    if (message) {
      const response = await fetch("/api/shop-assistant", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal,
        body: JSON.stringify({ message, presentation: "web-carousel", context: { sessionId: id } }),
      });
      if (!response.ok) throw new Error("message_not_saved");
      archiveMessage.current = "";
      setInitialDraft("");
    }
    restoreChat(id);
  }

  async function continueArchivedChat(message = "") {
    if (active.current) return;
    archiveMessage.current = message;
    const contact = personalBrowser && readStoreVisitorProfile();
    if (!contact || !sessionId) return showContact();
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    try {
      const result = await registerContact(sessionId, contact, controller.signal, true, true);
      if (controller.signal.aborted) return;
      if (result && "id" in result) {
        await finishContact(result.id, controller.signal);
        return;
      }
      showContact();
      setContactError(result?.error ?? contactHint);
    } catch {
      if (!controller.signal.aborted) {
        showContact();
        setContactError("No pudimos recuperar tu chat. Inténtalo de nuevo.");
      }
    } finally {
      if (active.current === controller) { active.current = null; setLoading(false); }
    }
  }

  async function saveContact(form: HTMLFormElement) {
    if (!sessionId || active.current) return;
    const values = new FormData(form);
    const parsed = webContactSchema.safeParse({
      name: String(values.get("name") ?? ""),
      phone: String(values.get("phone") ?? ""),
      location: String(values.get("location") ?? ""),
    });
    if (!parsed.success) {
      setContactError(contactHint);
      return;
    }
    const contact = { ...parsed.data, location: parsed.data.location ?? "" };
    const joining = showWelcome && personalBrowser && !readingArchive;
    const permission = joining && values.has("joinAlerts") ? requestChatPermission() : null;
    const controller = new AbortController();
    active.current = controller;
    setContactError("");
    setLoading(true);
    try {
      const result = showWelcome && !privateLink.current
        ? await openContact(sessionId, contact, controller.signal, true)
        : await registerContact(sessionId, contact, controller.signal, !privateLink.current);
      if (controller.signal.aborted) return;
      if (!result || !("id" in result)) {
        setContactError(result?.error || contactHint);
        return;
      }
      if (!privateLink.current) saveStoreVisitorProfile(contact);
      if (joining && installation.needsAppleGuide && values.has("installChat")) installation.open(result.id);
      if (permission) {
        void alerts.save({ messages: true, calls: true }, { session: result.id, permission });
      } else if (joining && !supportHint()) {
        setDismissedAlerts(result.id);
      }
      if (showWelcome || result.id !== sessionId) {
        await finishContact(result.id, controller.signal);
        return;
      }
      setHasContact(true);
      setFirstName(webFirstName(contact.name));
      if (requestedOverlay === "contact") setOverlay(null);
    } catch {
      if (!controller.signal.aborted) setContactError("No pudimos guardar los datos. Revisa tu conexión.");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setLoading(false);
      }
    }
  }

  const welcomeAt = messages[0]?.createdAt || startedAt;
  const promptButtons = (prompts: ReadonlyArray<(typeof publicPrompts)[number]>) => (
    <div className={styles.prompts} role="group" aria-label="Menú principal">
      {prompts.map(([prompt,Icon]) => (
        <button key={prompt} type="button" disabled={busy} onClick={() => {
          if (prompt === "Ver catálogo") return openCatalog();
          if (prompt === "Mi selección") { setOrderError(""); setOverlay("order"); return; }
          setOverlay(null);
          void send(prompt === "Horarios" ? "Horario de atención" : prompt);
        }}>
          <Icon size={19} /> {prompt}
        </button>
      ))}
    </div>
  );

  const returnToOrder = () => setOverlay(overlay === "proposalShalom" ? "shalom" : "order");
  const deliveryFields = usingShalom ? <>
    <div className={styles.shalomSummary}>
      <div><strong>{agency || "Agencia de recojo"}</strong>
        {office && <small>{office.address} · {district?.name}</small>}
        <small>{shipping ? [shipping.recipient, shipping.surnames].filter(Boolean).join(" ") + " · " + phone :
          "Completa los datos de recojo para continuar."}</small>
        {shipping?.dni && <small>DNI ••••{shipping.dni.slice(-4)}</small>}
        <small>El flete se paga a Shalom al recoger.</small>
      </div>
      <button type="button" onClick={() => setOverlay(direct ? "proposalShalom" : "cartShalom")}>
        {shipping ? "Editar" : "Completar datos"}
      </button>
    </div>
    <ShalomTransfer subtotal={subtotal} fee={transferCents} />
  </> :
    usingLima ? <DistrictCheckout place={localDistrict} subtotal={subtotal} onPick={value => {
      setLocalDistrict(value);
      setAddress("");
      setReference("");
      setOrderError("");
    }} address={address} setAddress={setAddress} reference={reference} setReference={setReference}
      recipient={recipient} setRecipient={setRecipient} phone={phone} setPhone={setPhone} /> :
    pickupMode(mode) ? <PickupLocation /> : null;
  const checkout = <div className={styles.checkout}>
    {orderError && <p role="alert" className={styles.orderError}>{orderError}</p>}
    <div className={styles.total}>{totalLabel}<strong>{carton ? "Por cotizar" : grandTotal}</strong></div>
    <button type="button" className={styles.share} disabled={busy || incomplete} onClick={() => void sendOrder()}>
      <SendHorizontal size={19} /> {submitLabel}
    </button>
  </div>;
  const order = (
    <section className={styles.order} aria-label="Pedido editable">
      <h2><ShoppingCart size={21} /> Mi pedido</h2>
      {orderError && !items.length && <p role="alert" className={styles.orderError}>{orderError}</p>}
      {!items.length ? (
        <div className={styles.empty}>
          <Package size={36} />
          {chatReceipt ? <>
            <strong>{orderNumber?"Resumen por confirmar":"Pedido en el chat"}</strong>
            <p style={{whiteSpace:"pre-line",overflowWrap:"anywhere"}}>{chatReceipt}</p>
            <button type="button" onClick={()=>{
              closeOverlay();
              const body=chatBody.current;
              if(body)body.scrollTop=body.scrollHeight;
            }}>Ver en la conversación</button>
          </> : <strong>Tu carrito del catálogo está vacío</strong>}
          <button type="button" onClick={openCatalog}><BookOpen size={18} /> Comprar por categoría</button>
        </div>
      ) : <fieldset disabled={sendingOrder} className={styles.fields}>
        {items.map(item => (
          <article key={item.key} className={styles.line}>
            <div>
              <strong>{item.name}</strong>
              <button type="button" onClick={() => removeItem(item.key)} aria-label={`Quitar ${item.name}`}><Trash2 size={19} /></button>
            </div>
            <small>{item.code} · {item.mode === "box" ? "Cajón por cotizar" : money(linePrice(item),currencySymbol) + (item.wholesalePrice && item.quantity >= item.wholesaleMinQty ? " c/u · Mayorista" : " c/u")}</small>
            <div>
              <div className={styles.stepper}>
                <button type="button" disabled={item.quantity === 1} onClick={() => setQuantity(item.key, item.quantity - 1)} aria-label="Reducir cantidad"><Minus size={17} /></button>
                <b>{item.quantity}</b>
                <button type="button" disabled={item.quantity >= (item.mode === "box" && item.unitsPerBox ? Math.floor(item.stockUnits / item.unitsPerBox) : item.stockUnits)}
                  onClick={() => setQuantity(item.key, item.quantity + 1)} aria-label="Aumentar cantidad"><Plus size={17} /></button>
              </div>
              {item.mode!=="box" && <strong>{money(linePrice(item) * item.quantity, currencySymbol)}</strong>}
            </div>
          </article>
        ))}
        <fieldset className={styles.delivery}>
          <legend>Entrega</legend>
          <div className={styles.deliveryOptions}>
            {deliveryOptions.filter(option => !carton || pickupMode(option.mode)).map(({mode, label, Icon}) =>
              <label key={mode}><input type="radio" name="delivery" checked={delivery === mode}
                onChange={() => chooseDelivery(mode)} /><Icon size={18} aria-hidden /><span>{label}</span></label>)}
            {carton && <label><input type="radio" name="delivery" checked={!pickupMode(delivery)}
              onChange={() => { setOrderError(""); setDelivery("delivery"); }} /><Truck size={18} aria-hidden /> Envío por cotizar</label>}
          </div>
        </fieldset>
        {deliveryFields}
        <label className={styles.note}>Nota para el pedido
          <textarea value={note} onChange={event => setNote(event.target.value)} placeholder="Ej.: entregar por la tarde" maxLength={300} rows={2} />
        </label>
        <small>{carton ? "Una asesora te cotizará por cajón en el chat." : "Al enviar confirmas tu pedido."} No se realiza ningún cobro ni se reserva stock.
          {delivery === "delivery" && " Espera el costo final del envío antes de pagar."}</small>
        {checkout}
      </fieldset>}
    </section>
  );

  function showInstallGuide() {
    setOverlay(null);
    installation.open(sessionId);
  }

  function showAlerts() {
    if (personalBrowser && installation.needsAppleGuide) return showInstallGuide();
    if (alerts.current) alerts.clear();
    setDismissedAlerts(sessionId);
    setOverlay("alerts");
  }

  function closeOverlay() {
    if (overlay === "install") return installation.close();
    if ((!showWelcome || readingArchive) && !sendingOrder && (overlay !== "alerts" || !alerts.busy) && (overlay !== "contact" || !loading)) {
      if (overlay === "contact") archiveMessage.current = "";
      setOverlay(null);
    }
  }

  return (
    <main className={styles.page} ref={page} onDragOver={e=>{if(e.dataTransfer.types.includes("Files"))e.preventDefault();}} onDrop={e=>{
      if(!e.dataTransfer.files.length)return;
      e.preventDefault();const input=webPick.current;
      if(!input||busy||overlay||calling||incoming)return;
      if(e.dataTransfer.files.length!==1||!e.dataTransfer.files[0].type.startsWith("image/")){window.alert("Suelta una foto del producto a la vez.");return;}
      input.files=e.dataTransfer.files;input.dispatchEvent(new Event("change",{bubbles:true}));
    }}>
      <QuestionContext.Provider value={(text,code)=>void send(text,true,code)}>
      <section className={styles.chat} aria-label="Conversación con el asistente">
        <header className={styles.topbar}>
          <Link href="/" className={styles.back} aria-label="Volver a la tienda"><ArrowLeft size={24} /></Link>
          <button className={styles.avatar} type="button" aria-haspopup="dialog" aria-label="Ver foto de perfil de Importaciones Super" onClick={() => setBrandPosterOpen(true)}>
            <Image src={profilePhoto} alt="" width={44} height={44} />
          </button>
          <button className={styles.brand} type="button" aria-label={businessName + " · Ver catálogo completo"} onClick={() => showCategory({codes:[],complete:true})}>
            <span className={styles.identity}>
              <OfficialStoreName name={businessName} />
              <span style={{display:"inline-flex",alignItems:"center",gap:4,fontWeight:600}}>
                <BookOpen size={13} aria-hidden="true"/>Ver catálogo completo<ChevronRight size={13} aria-hidden="true"/>
              </span>
            </span>
          </button>
          <CustomerCalls key={sessionId} name={businessName} session={sessionId || ""} disabled={busy}
            onOpen={setCalling} onRequest={(message) => {
              setMessages(current => [...current, message]);
            }} />
          <button type="button" className={styles.cart} onClick={() => setOverlay("order")}
            aria-haspopup="dialog" title="Ver carrito"
            aria-label={!count && chatReceipt ? "Ver pedido en el chat" : `Ver carrito, ${count} ${count === 1 ? "unidad" : "unidades"}`}>
            <ShoppingCart size={23} />
            {count > 0 && <b aria-hidden="true">{count > 99 ? "99+" : count}</b>}
          </button>
          <button type="button" onClick={() => setOverlay("menu")} aria-label="Más opciones"><EllipsisVertical size={24} /></button>
        </header>

        {sessionId && hasContact && dismissedAlerts !== sessionId &&
          <div className={styles.alertInvite}>
            <button type="button" onClick={showAlerts} aria-haspopup="dialog" disabled={alerts.busy}>
              <Bell size={18} /> {alerts.busy ? "Configurando avisos…" : alerts.current?.calls && alerts.current.messages
                ? "Avisos guardados · Probar notificaciones" : supportHint() ? "Cómo activar las notificaciones"
                : alerts.current?.messages ? "Activar avisos de llamadas" : alerts.current?.calls ? "Activar avisos de mensajes"
                : alerts.hint ? "Revisar notificaciones" : "Activar notificaciones"}
            </button>
            <button type="button" onClick={() => setDismissedAlerts(sessionId)} aria-label="Ocultar invitación a activar avisos">
              <X size={18} />
            </button>
          </div>}
        <div className={styles.chatBody} ref={chatBody} role="log" aria-label="Mensajes">
          {label && <div className={styles.day} role="status">{label}</div>}
          {!sessionId && (restoreError ? <div className={styles.day} role="alert">
            No pudimos cargar tu conversación. Revisa tu conexión.
            <button type="button" style={{ ...visualButton, marginTop: 8 }} onClick={() => {
              setRestoreError(false);
              setAttempt(value => value + 1);
            }}>Reintentar</button>
          </div> : <div className={styles.day} role="status">Recuperando conversación…</div>)}
          {older && <div className={styles.day}>
            <button type="button" style={{ color: "#006453", padding: "8px 12px", fontWeight: 600 }}
              disabled={paging === "loading"} onClick={() => void loadEarlier()}>
              {paging === "loading" ? "Cargando…" : paging === "failed" ? "Reintentar carga de mensajes anteriores" : "Ver mensajes anteriores"}
            </button>
          </div>}
          {startedAt && !showWelcome && <>
            <div className={styles.day}>{dayLabel(new Date(older ? timeline[0]?.createdAt || startedAt : welcomeAt))}</div>
            {!messengerToken && !messengerOrigin && !older && !timeline.length &&
              <Bubble message={{ id: "welcome", role: "assistant", createdAt: welcomeAt, text: webWelcome(firstName) }} />}
            {!timeline[0]?.id.startsWith("astra-web-welcome-") && promptButtons(publicPrompts)}
          </>}
          {transferringMessenger && <p role="status">Recuperando tu consulta de Messenger…</p>}
          {messengerTransfer?.failed && <p role="status">Puedes contarnos aquí qué producto buscas. <button type="button"
            disabled={busy} onClick={() => setMessengerTransfer({ token: messengerTransfer.token, failed: false })}>Reintentar cargar la consulta</button></p>}
          {expiredMessenger && <p role="status">Este enlace de Messenger venció. Puedes continuar tu consulta en este chat.</p>}
          {linkedQuote&&sessionId&&<FreightRequest initial send={send} busy={busy}/>}
          {timeline.map((message, i) => message.replacedSheet || hidden.has(message.id) ? null : (
            <Fragment key={message.id}>
              {new Date(message.createdAt).toDateString() !== new Date(timeline[i - 1]?.createdAt || (older ? message.createdAt : welcomeAt)).toDateString()
                && <div className={styles.day}>{dayLabel(new Date(message.createdAt))}</div>}
              {captions.get(message.id)===""&&!message.catalogPhoto?<span data-message-id={message.id} aria-hidden="true" style={{height:1,width:1}}/>:
                <Bubble message={captions.has(message.id)?{...message,text:captions.get(message.id)!}:message} sessionId={sessionId}
                  busy={busy} onReply={setReplyTo} onPreview={setOverlay} latest={i===timeline.length-1}/>}
              {i === 0 && message.id.startsWith("astra-web-welcome-") && promptButtons(publicPrompts)}
              {message.agent&&requestLink.test(message.text)&&<FreightRequest send={send} busy={busy}/>} 
              {message.role === "assistant" && message.quickActions?.some(action => action.href.startsWith("https://")) && (
                <div className={styles.prompts}>
                  {message.meta?.intent === "web-catalog" && <button type="button" onClick={openCatalog}>
                    <ShoppingCart size={18} /> Comprar por categoría
                  </button>}
                  {message.quickActions.filter(action => action.href.startsWith("https://")).map(action => (
                    <a key={action.href} href={action.href} target="_blank" rel="noreferrer">
                      <ArrowUpRight size={19} /> {action.label}
                    </a>
                  ))}
                </div>
              )}
              {message.role === "assistant" && message.products?.length ? (
                <ProductCarousel products={endings.has(message.id)?message.products.slice(0,webPreviewSize):message.products} currencySymbol={currencySymbol} onPreview={setOverlay}
                  latest={i === timeline.length - 1} />
              ) : null}
              {endings.has(message.id)&&<CategoryEndButton group={endings.get(message.id)!} open={showCategory} busy={busy} preview={setOverlay}/>}
              {messageMenus(message)}
            </Fragment>
          ))}
          {savingOrRestoring && !sendingVoice && !sendingOrder && !transferringMessenger && !label && <div className={styles.thinking} role="status" aria-label={loading ? "Enviando mensaje" : "Cargando conversación"}><i /><i /><i /></div>}
        </div>

        {count > 0 && <button type="button" className={styles.orderBar} onClick={() => setOverlay("order")}>
          <ShoppingCart size={18} /> Ver pedido ({count}) <b>{money(cartCents / 100, currencySymbol)}</b><ChevronRight size={19} />
        </button>}
        <Composer key={sessionId} webPick={webPick} initialDraft={initialDraft} archive={readingArchive} textOnly={readingArchive}
          replyTo={replyTo} onCancelReply={() => setReplyTo(undefined)}
          replyPhoto={replyTo && timeline.find(m => m.id === replyTo.id)?.catalogPhoto}
          send={text => readingArchive ? void continueArchivedChat(text) : void send(text, false, undefined, undefined, replyTo)} sendVoice={sendVoice}
          covered={!!overlay || calling || !!incoming} busy={readingArchive ? savingOrRestoring : busy}
          showPrompts={readingArchive ? undefined : () => setOverlay("prompts")} />
      </section>
      </QuestionContext.Provider>
      {sessionId && <CustomerIncomingCall key={"incoming-" + sessionId} session={sessionId} incoming={incoming} />}

      <aside className={styles.sidebar}>{overlay !== "order" && !directMode && order}</aside>

      <AssistantCatalog initialFilter={gallery?.filter} initialCodes={gallery?.filter || !gallery?.codes.length ? undefined : gallery.codes} open={overlay === "catalog"} close={closeOverlay} symbol={currencySymbol}
        resumeChat={initialCatalog && !gallery && timeline.length > 0}
        chatBusy={busy || !!incoming || calling}
        consult={gallery ? codes => {
          if (busy || active.current || incoming || calling) return;
          setOverlay(null);
          void send(gallerySelectionLabel(codes.length), true, undefined, codes);
        } : undefined}
        newReply={lastAgent !== lastReadAgent}
        finish={() => { setOrderError(""); setOverlay("order"); }} />

      {overlay==="customerTools"&&sessionId&&!label&&<CustomerTools key={sessionId} session={sessionId} initial={toolTab}
        close={closeOverlay} basket={()=>setOverlay("order")} ask={text=>{setOverlay(null);void send(text,true);}}
        photos={[...new Set(timeline.slice(-10).flatMap(m=>m.catalogPhoto?[catalogPhotoCode(m.catalogPhoto)]:[]).filter((v):v is string=>!!v))].slice(-5)}/>}
      {overlay === "menu" && <Modal title="Más opciones" variant="menu" close={closeOverlay}>
        {hasContact && personalBrowser && installation.needsAppleGuide && <button type="button" onClick={showInstallGuide} aria-haspopup="dialog">
          <Plus size={19} /> Añadir Chat Super al inicio
        </button>}
        {hasContact && <button type="button" onClick={showAlerts} aria-haspopup="dialog">
          {alerts.enabled ? <BellRing size={19} /> : <Bell size={19} />} Notificaciones
        </button>}
        <button type="button" onClick={openCatalog}><BookOpen size={19} /> Comprar por categoría</button>
        {!label&&<button type="button" disabled={busy} onClick={()=>{setOverlay(null);void send(webPrompts[2]);}}><Headset size={19}/> Hablar con un asesor</button>}
        <button type="button" onClick={() => {
          if (readingArchive) {
            setOverlay(null);
            void continueArchivedChat();
          } else showContact();
        }} disabled={savingOrRestoring}><UserRound size={19} /> Mis datos de contacto</button>
        <a href="https://www.tiktok.com/@super_importaciones" target="_blank" rel="noreferrer"><Music2 size={19} /> TikTok</a>
        <a href="https://www.facebook.com/importacionessuperoficial/?locale=es_LA" target="_blank" rel="noreferrer"><Globe2 size={19} /> Facebook</a>
        <a href="https://chat.whatsapp.com/DzC3uepgwGE5vrdMtDpPpF" target="_blank" rel="noreferrer"><MessageCircleMore size={19} /> WhatsApp</a>
        <Link href="/"><Store size={19} /> Ir a la tienda</Link>
      </Modal>}
      {overlay === "install" && installation.needsAppleGuide && <Modal title="Añade Chat Super" variant="sheet" close={closeOverlay}>
        <ChatInstallGuide close={closeOverlay} />
      </Modal>}
      {overlay === "alerts" && <Modal title="Notificaciones" variant="sheet" close={closeOverlay}>
        <ChatAlertSettings key={alerts.current?.binding ?? "new"} alerts={alerts} close={closeOverlay} />
      </Modal>}
      {overlay === "contact" && <Modal title="Mis datos de contacto" variant="sheet" close={closeOverlay} dismissible={!showWelcome || readingArchive}>
        <h2><UserRound size={22} /> {showWelcome && !readingArchive ? "Tus datos para iniciar el chat" : "Mis datos de contacto"}</h2>
        <form ref={contactForm} className={styles.contactForm} onSubmit={event => { event.preventDefault(); void saveContact(event.currentTarget); }}>
          <label>Nombre (obligatorio)
            <input name="name" autoComplete="name" required minLength={2} maxLength={100} placeholder="Tu nombre" defaultValue={profile?.name} />
          </label>
          <label>Celular o WhatsApp (obligatorio)
            <input name="phone" required type="tel" autoComplete="tel" maxLength={30} placeholder="Ej. 987 654 321" defaultValue={profile?.phone} />
          </label>
          <label>Distrito o provincia (opcional)
            <input name="location" autoComplete="address-level2" maxLength={100} placeholder="Ej. Los Olivos o Arequipa" defaultValue={profile?.location} />
          </label>
          {showWelcome && personalBrowser && !readingArchive &&
            (installation.needsAppleGuide ? <InstallChoice /> : <JoinAlerts />)}
          {contactError && <p role="alert">{contactError}</p>}
          <button type="submit" disabled={savingOrRestoring}>{loading ? "Guardando…" : showWelcome ? "Aceptar y entrar al chat" : "Actualizar mis datos"}</button>
          {!showWelcome && <button type="button" disabled={busy} onClick={closeOverlay}>Volver al chat</button>}
        </form>
      </Modal>}
      {overlay === "order" && <Modal title="Mi pedido" variant="sheet" close={closeOverlay}>{order}</Modal>}
      {editingShalom && <Modal title="Envío por Shalom" variant="deliveryEditor" close={returnToOrder}>
        <header className={styles.deliveryHeader}>
          <button type="button" aria-label="Volver al pedido" onClick={returnToOrder}><ArrowLeft size={22} /></button>
          <h2>Envío por Shalom</h2>
        </header>
        <div className={styles.deliveryBody}>
          {usingShalom && (directMode ? direct : items.length > 0) ? <>
            <ShalomCheckout district={district} agency={agency} setAgency={setAgency}
              setDistrict={value => { setDistrict(value); setAgency(""); setOrderError(""); }}
              recipient={province ? givenNames : recipient} setRecipient={province ? setGivenNames : setRecipient}
              surnames={surnames} setSurnames={setSurnames} dni={dni} setDni={setDni}
              phone={phone} setPhone={setPhone} amount={subtotal} />
            {agency && <button type="button" className={styles.reviewDelivery} disabled={!office} onClick={returnToOrder}>
              Revisar pedido <ChevronRight size={18} />
            </button>}
          </> : <p role="status">El pedido cambió. Vuelve al pedido para revisarlo.</p>}
        </div>
      </Modal>}
      {directMode && !editingShalom && <Modal title={deliveryOptions.find(option => option.mode === directMode)!.label} variant="sheet" close={closeOverlay}>
        {!direct ? <p role="status">El pedido cambió. Vuelve al chat para revisar el último mensaje.</p> :
          <section className={styles.order}>
            <h2>{directMode === "pickup" ? <Store size={21}/> : directMode === "shalom" ? <Package size={21}/> : <Motorbike size={21}/>} Pedido {direct.number}</h2>
            <fieldset disabled={sendingOrder} className={styles.fields}>
              {direct.items.map(item => <p key={item.code}>{item.quantity} × {item.name} · {money(item.lineCents / 100, currencySymbol)}</p>)}
              {deliveryFields}
              {checkout}
            </fieldset>
          </section>}
      </Modal>}
      {overlay === "prompts" && <Modal title="Consultas rápidas" variant="sheet" close={closeOverlay}>
        <h2>Consultas rápidas</h2>
        {promptButtons(quickPrompts)}
      </Modal>}
      {overlay && typeof overlay === "object" && <PhotoViewer photo={overlay} close={closeOverlay} />}
      {brandPosterOpen && <StoreProfilePhoto close={() => setBrandPosterOpen(false)} />}
    </main>
  );
}

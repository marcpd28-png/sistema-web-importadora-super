import { getPublicProductName } from "./product-name";
import { listVisualReferences, ownViews } from "./product-ad-references";
import { learningEnabled } from "./astra-learning";
import { words, type Evidence, type Policy } from "./astra-policy";
import { currentOptions, identities } from "./astra-catalog-retrieval";
import { primaryPhoto } from "./astra-product-delivery";
import { questions } from "./astra-photo-guide";
import { compatiblePhotoStorage, type Observation } from "./astra-visual-inquiry";
import { quoteMatch } from "./astra-product-quote";
import { validPhotoSku } from "./astra-local-photo";
import { isAdultAssistantProduct } from "./shop-assistant";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";

type Product=Pick<Card,"id"|"name"|"code">;

// A shared enclosure cannot distinguish resolution, capacity, colour or edition.
// Check hidden and unavailable siblings too. Availability is not identification.
export function ambiguousView(product:Product,inventory:Product[]){
  const title=(r:Product)=>words(getPublicProductName(r.name));
  const base=(s:string)=>s.replace(/\b(?:\d+(?:gb|tb|mp|k|w|mah)|pro|max|plus|ultra|mini|lite|negro|negra|blanco|blanca|azul|rojo|roja|verde|rosado|rosada|gris|silver|blue|black|white)\b/g,"").replace(/\s+/g," ").trim();
  const name=title(product),plain=base(name);
  const models=new Set(name.split(" ").filter(token=>/^[a-z]{1,10}\d[a-z0-9]{0,14}$/.test(token)));
  return inventory.some(r=>{
    if(r.id===product.id)return false;
    const other=title(r);
    return r.code.split(/[-_]/)[0]===product.code.split(/[-_]/)[0] || other===name ||
      (!!plain && plain===base(other)) || other.split(" ").some(token=>models.has(token));
  });
}

export async function viewsStillActive(card:Card,views:NonNullable<Evidence["approvedViews"]>,policy:Policy,rows?:Product[]){
  if(!policy.multipleViews || !learningEnabled(policy,true) || !primaryPhoto(card) ||
    !validPhotoSku(card.code) || isAdultAssistantProduct(card) || views.length!==2 ||
    new Set(views.map(r=>r.file)).size!==2)return false;
  const current=await listVisualReferences(true).catch(()=>[]);
  const same=current.filter(r=>views.some(v=>v.file===r.file && v.reviewedAt===r.reviewedAt));
  return ownViews(same,card).length===2 && !ambiguousView(card,rows??await identities());
}

export async function compareApprovedViews(obs:Observation|null,p:Policy,attachmentId:string,
  io={identities,currentOptions}){
  if(!p.multipleViews || !learningEnabled(p,true) || !attachmentId || !obs || obs.scene || obs.sku ||
    obs.model || obs.reel!==undefined || obs.category!=="other")return;
  const evidence:Evidence={medium:"image",writer:"Catálogo local",reason:"Comparación con fotos propias",history:0,products:[]};
  const clarify=(topic:"view"|"variant")=>({status:200 as const,text:questions[topic],
    evidence:{...evidence,photoGuide:{topic,attachmentId}}});
  if(!obs.comparison)return clarify("view");
  if(!obs.approvedViews)return;
  const rows=await io.identities();
  const ref=obs.comparison;
  const item=rows.find(r=>r.id===ref.id && r.code===ref.code && r.name===ref.name);
  if(!item || !compatiblePhotoStorage(obs,item.name))return clarify("view");
  if(ambiguousView(item,rows))return clarify("variant");
  const [card]=await io.currentOptions([item]);
  if(!card || !await viewsStillActive(card,obs.approvedViews,p,rows))return clarify("view");
  return quoteMatch(card,{...evidence,approvedViews:obs.approvedViews,
    reason:"Producto verificado con dos vistas aprobadas",mediaQuote:{code:card.code,attachmentId}},p);
}

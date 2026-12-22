import sharp from "sharp";
import {prisma} from "./prisma";
import {createVisualImageHash,rankVisualImageMatches,readVisualImageBytes} from "./product-visual-image-index";

export type SheetRow={id:string;code:string;imageVisualHash:string|null;localImageUrl:string|null};
type Rect={left:number;top:number;width:number;height:number};

export async function sheetIndex(){
  return prisma.product.findMany({where:{isVisible:true,imageVisualHash:{not:null}},
    select:{id:true,code:true,imageVisualHash:true,localImageUrl:true}});
}

function windows(width:number,height:number){
  const all:Rect[]=[{left:0,top:0,width,height}];
  if(height/width<1.65 || height/width>3.1)return all;
  // Centered catalog sheets surrounded by the browser, page header and price controls.
  for(const fraction of [1,.94,.88,.84]){
    const w=Math.round(width*fraction);
    for(const ratio of [1.57,1.46]){
      const h=Math.round(w*ratio);
      for(let y=0;y+h<=height;y+=Math.max(1,Math.round(w*.035)))
        all.push({left:Math.floor((width-w)/2),top:y,width:w,height:h});
    }
  }
  return all;
}

async function sample(bytes:Buffer,rect?:Rect){
  const image=sharp(bytes,{limitInputPixels:24000000});
  if(rect) image.extract(rect);
  return image.resize(24,36,{fit:"fill"}).flatten({background:"white"}).toColourspace("srgb").raw().toBuffer();
}

// Exclude most of the shared banner. A gray hash alone cannot tell variants apart.
function errorScore(a:Buffer,b:Buffer){
  let sum=0,variance=0,total=0,n=0;
  for(let i=24*3*8;i<24*3*33;i++){
    sum+=Math.abs(a[i]-b[i]);
    variance+=a[i]*a[i];
    total+=a[i];n++;
  }
  return variance/n-(total/n)**2<600 ? Infinity : sum/n;
}

export async function compareSheets(bytes:Buffer,rows:SheetRow[],read=readVisualImageBytes){
  const image=sharp(bytes,{limitInputPixels:24000000});
  const meta=await image.metadata();
  if(!meta.width||!meta.height||Math.min(meta.width,meta.height)<120|| (meta.pages??1)>1)return [];
  const {data,info}=await image.rotate().resize({width:240,height:600,fit:"inside",withoutEnlargement:true})
    .flatten({background:"white"}).png().toBuffer({resolveWithObject:true});
  const nearest=new Map<string,{row:SheetRow;distance:number;rect:Rect}>();
  for(const rect of windows(info.width,info.height)){
    const crop=await sharp(data).extract(rect).png().toBuffer();
    const hash=await createVisualImageHash(crop);
    for(const {record:row,distance} of rankVisualImageMatches(hash,rows,6)){
      if(distance<=12 && distance<(nearest.get(row.id)?.distance??Infinity))nearest.set(row.id,{row,distance,rect});
    }
  }
  const candidates=[...nearest.values()].sort((a,b)=>a.distance-b.distance);
  if(!candidates.length || candidates[0].distance>9 || (candidates[12]?.distance??Infinity)<=candidates[0].distance+2)return [];
  const scores=[];
  for(const {row,distance,rect} of candidates.slice(0,12)){
    if(!row.localImageUrl?.startsWith("/uploads/products/"))return [];
    const local=await read(row.localImageUrl);
    if(!local)return [];
    const target=await sample(local);
    let score=errorScore(await sample(data,rect),target);
    if(distance<=9 && rect.width<info.width && score<45){
      for(const dx of [-5,0,5]){
        const left=rect.left+dx,width=info.width-2*left;
        const height=Math.round(width*rect.height/rect.width);
        for(let dy=-8;dy<=8;dy+=2){
          const top=Math.round(rect.top+(rect.height-height)/2)+dy;
          if(left<0 || top<0 || top+height>info.height)continue;
          score=Math.min(score,errorScore(await sample(data,{left,top,width,height}),target));
        }
      }
    }
    scores.push({code:row.code,id:row.id,score,distance});
  }
  return scores.sort((a,b)=>a.score-b.score);
}

export function uniqueSheet(results:Awaited<ReturnType<typeof compareSheets>>){
  const [first,next]=results;
  if(!first || first.distance>9 || !(first.score<15) || (next && next.score-first.score<8))return;
  return first;
}

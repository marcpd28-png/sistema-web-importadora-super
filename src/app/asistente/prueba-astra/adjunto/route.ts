import {getMessageCenterSession} from "@/lib/auth";
import {audioKind, localTranscript} from "@/lib/astra-media-files";
import {canTestAstra} from "../chat";
import {identifyPrivate} from "../visual-memory";

let busy=false;
export async function POST(req:Request){
  const reject=(error:string,status=400)=>Response.json({error},{status});
  if(req.headers.get("origin")!=="https://tiendavirtualsuper.com"||!canTestAstra(await getMessageCenterSession()))return reject("Sesión no autorizada.",403);
  const size=Number(req.headers.get("content-length"));
  if(!size||size>16*1024*1024)return reject("Adjunta hasta 12 MB.",413);
  if(busy)return reject("Espera a que termine el análisis.",429);
  busy=true;
  try{
    const form=await req.formData(),file=form.get("file"),state=String(form.get("memo")||"{}");
    if(!(file instanceof File)||!file.size||file.size>12*1024*1024||state.length>4096)return reject("Archivo vacío o demasiado grande.");
    const bytes=Buffer.from(await file.arrayBuffer());
    const ok=(text:string)=>Response.json({text,ai:false});
    const photo=(b:Buffer)=>b.length>12&&(b.subarray(0,3).toString("hex")==="ffd8ff"||b.subarray(0,8).toString("hex")==="89504e470d0a1a0a"||b.toString("ascii",0,4)==="RIFF"&&b.toString("ascii",8,12)==="WEBP");
    if(photo(bytes))return Response.json(await identifyPrivate([bytes],JSON.parse(state)));
    if(file.type.startsWith("audio/")&&audioKind(bytes)){
      const transcript=await localTranscript(bytes).catch(()=>"");
      return ok(transcript?"🎙️ Escuché «"+transcript+"». Copia la consulta al chat para confirmarla.":"Recibí tu audio. No pude transcribirlo. Prueba con una nota de menos de 90 segundos.");
    }
    if(file.type.startsWith("video/")&&/^(webm|m4a)$/.test(audioKind(bytes)||"")){
      const frames:Buffer[]=[];
      for(const part of form.getAll("frame").slice(0,3))if(part instanceof File&&part.size<1200000){
        const data=Buffer.from(await part.arrayBuffer());if(photo(data))frames.push(data);
      }
      if(frames.length)return Response.json(await identifyPrivate(frames,JSON.parse(state)));
      return ok("Recibí el video. Para identificarlo, envíame una captura del producto.");
    }
    if(bytes.toString("ascii",0,5)==="%PDF-"||file.type==="text/plain"&&!bytes.includes(0))return ok("Archivo recibido en esta prueba. No se reenvió ni se guardó.");
    return reject("Usa JPG, PNG, WebP, MP4, MOV, WebM, audio, PDF o TXT.");
  }catch{return reject("No pude analizar el archivo. Prueba con otra foto o formato.");}finally{busy=false;}
}

import {audioKind,convertVoice,readBounded} from "./astra-media-files";

export function mp3Range(bytes:Buffer, request:Request, head=false){
  const headers=new Headers({"Cache-Control":"private, no-store","Content-Type":"audio/mpeg",
    "X-Content-Type-Options":"nosniff","Content-Disposition":"inline","Accept-Ranges":"bytes"});
  const range=request.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  const start=range && !range[1] ? Math.max(0,bytes.length-Number(range[2])) : Number(range?.[1]||0);
  const end=range?.[1] && range[2] ? Math.min(Number(range[2]),bytes.length-1) : bytes.length-1;
  if(start>end){
    headers.set("Content-Range","bytes */"+bytes.length);
    return new Response(null,{status:416,headers});
  }
  if(range)headers.set("Content-Range","bytes "+start+"-"+end+"/"+bytes.length);
  headers.set("Content-Length",String(end-start+1));
  return new Response(head?null:new Uint8Array(bytes.subarray(start,end+1)),{status:range?206:200,headers});
}

export async function playVoice(response:Response, request:Request, accessible:()=>Promise<boolean>,head=false){
  const bytes=await readBounded(response);
  const kind=audioKind(bytes);
  if(!kind)return new Response(null,{status:415});
  const mp3=kind==="mp3"?bytes:await convertVoice(bytes,kind);
  if(!await accessible())return new Response(null,{status:404});
  return mp3Range(mp3,request,head);
}

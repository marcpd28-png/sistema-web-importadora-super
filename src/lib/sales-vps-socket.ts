import { request } from "node:http";

export type BridgeState = {
  status: string; paused: boolean; busy: boolean; test: string; since: number;
  group: string; qr?: string; denied?: boolean; result?: string;
  last?: {state:string;modified:number};
};

export function salesBridge(message: Record<string,unknown>, timeout=4000) {
  return new Promise<BridgeState>((resolve,reject)=>{
    const body=JSON.stringify(message);
    const req=request({socketPath:"/run/super-ventas-wa/bridge.sock", path:"/", method:"POST",
      headers:{"Content-Length":Buffer.byteLength(body)}, signal:AbortSignal.timeout(timeout)},res=>{
      let text="";
      res.setEncoding("utf8");
      res.on("data",chunk=>{ text+=chunk; if(text.length>16384)res.destroy(Error("Oversized reply")); });
      res.on("error",reject);
      res.on("end",()=>{
        if(res.statusCode!==200) return reject(Error("Bridge unavailable"));
        try {resolve(JSON.parse(text));}catch {reject(Error("Invalid reply"));}
      });
    });
    req.on("error",reject);
    req.end(body);
  });
}

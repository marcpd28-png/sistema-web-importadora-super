import {salesCue,summarize,type SalesBrief} from "@/lib/sales-brief";

export function SalesBadge({brief,text}:{brief?:SalesBrief;text?:string}){
  const cue=salesCue(brief,text);
  return cue?<span className="sales-badge" data-rank={cue.rank}>{cue.label}</span>:null;
}
export function ChatBrief({brief,turns}:{brief?:SalesBrief;turns:{text:string;incoming:boolean}[]}){
  const {lines,title}=summarize(turns,brief);
  if(!lines.length)return null;
  return <details className="sales-summary">
    <summary><b>Resumen</b><span>{title==="Resumen"?"Ver detalles":title}</span></summary>
    <dl>{lines.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
  </details>
}

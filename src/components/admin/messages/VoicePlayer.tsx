"use client";
import {useRef,useState} from "react";
import {Headphones,RotateCcw} from "lucide-react";
import styles from "./VoicePlayer.module.css";

export function VoicePlayer({src}:{src:string}){
  const player=useRef<HTMLAudioElement>(null);
  const [speed,setSpeed]=useState(1);
  const [attempt,setAttempt]=useState(0);
  const [failed,setFailed]=useState(false);
  const compatible=src.startsWith("/api/admin/") && !attempt;
  const url=compatible ? src+(src.includes("?")?"&":"?")+"play=mp3" : src;
  return <div className={styles.voice}>
    <div className={styles.tools}>
      <Headphones size={15} aria-hidden/> Nota de voz
      <button type="button" aria-label={"Velocidad de reproducción "+speed+"x. Cambiar velocidad"} onClick={()=>{
        const next=speed===2?1:speed+0.5;
        if(player.current)player.current.playbackRate=next;
        setSpeed(next);
      }}>{speed}×</button>
    </div>
    <audio key={url+attempt} ref={player} aria-label="Escuchar nota de voz" controls preload="none" src={url}
      onLoadedMetadata={e=>{e.currentTarget.playbackRate=speed}}
      onPlay={e=>{document.querySelectorAll("audio").forEach(a=>{if(a!==e.currentTarget&&!a.paused)a.pause()})}}
      onError={()=>setFailed(true)}/>
    {failed && <div role="status">No se pudo reproducir.
      <button type="button" onClick={()=>{setFailed(false);setAttempt(a=>a+1)}}><RotateCcw size={13}/>{compatible?"Usar original":"Reintentar"}</button>
    </div>}
  </div>;
}

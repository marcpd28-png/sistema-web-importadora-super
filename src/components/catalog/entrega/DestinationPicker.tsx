"use client";
import { useId, useRef, useState } from "react";
import { ChevronRight, MapPin, Search, X } from "lucide-react";
import { destination, districts, searchDestinations, type Destination } from "../../../lib/delivery-quote";
// Geographical names only. Source: peru-ubigeo 0.1.3, see ubigeo.LICENSE.txt.
// City names that differ from their administrative district.
const cityNames: Record<string, string> = { "Rupa-Rupa": "Tingo María", Calleria: "Pucallpa", "José Crespo y Castillo": "Aucayacu" };
import regions from "./ubigeo.json";
import s from "./delivery.module.css";

const shalomDestinations = [...districts, ...regions
  .flatMap(([region, province, names]) =>
    names.split("|").map((name) => destination(name, province === region ? region : province + " · " + region,null,cityNames[name])),
  )]
  .sort((a, b) => a.name.localeCompare(b.name, "es"));
const provinceDestinations = shalomDestinations.filter(place => !districts.includes(place));
export function DestinationPicker({ local, provinceOnly, onPick }: { local: boolean; provinceOnly?: boolean; onPick: (item: Destination) => void }) {
  const [search, setSearch] = useState("");
  const [count, setCount] = useState(12);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const found = searchDestinations(local ? districts : provinceOnly ? provinceDestinations : shalomDestinations, search);
  function change(text: string) {
    setSearch(text);
    setCount(12);
  }
  return (
    <div>
      <label className={s.search}>
        <Search size={19} />
        <input
          ref={input}
          type="search"
          autoComplete="off"
          aria-label="Buscar destino"
          value={search}
          maxLength={80}
          onChange={(e) => change(e.target.value)}
          aria-controls={listId}
          onKeyDown={(e) => {
            if (e.key === "Enter" && found.length === 1) {
              e.preventDefault();
              onPick(found[0]);
            }
          }}
          placeholder={local ? "Busca tu distrito, por ejemplo SJL" : "Distrito, provincia o departamento"}
        />
        {search && (
          <button
            type="button"
            aria-label="Borrar búsqueda"
            onClick={() => {
              change("");
              input.current?.focus();
            }}
          >
            <X size={17} />
          </button>
        )}
      </label>
      <div className={s.found} role="status">
        {found.length} {found.length === 1 ? "distrito" : "distritos"} {local ? "· Lima y Callao" : "· Perú"}
      </div>
      <div id={listId} className={s.list} key={search}>
        {found.slice(0, count).map((item, index) => (
          <button type="button" key={item.area + item.name + index} onClick={() => onPick(item)}>
            <MapPin size={17} />
            <span>
              {!local && cityNames[item.name] ? cityNames[item.name] + " · " : ""}{item.name}
              <small>{item.name === item.area ? "Región " + item.area : item.area}</small>
            </span>
            {local && <b>{item.price === null ? "Por cotizar" : "S/ " + item.price / 100}</b>}
            <ChevronRight size={16} />
          </button>
        ))}
        {count < found.length && (
          <button type="button" className={s.more} onClick={() => setCount((n) => n + 24)}>
            Ver más distritos
          </button>
        )}
        {!found.length && (
          <p className={s.note}>
            {local
              ? "No encontramos ese distrito en Lima o Callao. Prueba otro nombre o consulta las agencias de Shalom."
              : "Prueba con otro nombre de distrito, provincia o departamento."}
          </p>
        )}
      </div>
    </div>
  );
}

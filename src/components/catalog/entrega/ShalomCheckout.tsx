"use client";

import { useState } from "react";
import { Building2, ChevronRight, MapPin, Search, Truck } from "lucide-react";
import { shalomFee, shalomTransferOffer, type Destination } from "@/lib/delivery-quote";
import { agencySearchKey, isMetroDistrict, shalomOffices } from "@/lib/shalom-directory";
import { webMoney } from "@/lib/web-order";
import { ShalomTransfer } from "./ShalomTransfer";
import { DestinationPicker } from "./DestinationPicker";
import s from "./delivery.module.css";

type Props = {
  district?: Destination;
  setDistrict: (value?: Destination) => void;
  agency: string;
  setAgency: (value: string) => void;
  recipient: string;
  setRecipient: (value: string) => void;
  phone: string;
  setPhone: (value: string) => void;
  amount: number;
};

export default function ShalomCheckout({
  district, setDistrict, agency, setAgency, recipient, setRecipient, phone, setPhone, amount,
}: Props) {
  const fee = shalomFee(amount);
  const [query,setQuery] = useState("");
  const place = district ? [...new Set([district.name, ...district.area.split(" · ")])].join(" · ") : "";
  const offices = district ? shalomOffices(district.name,district.area) : [];
  const selected = offices.find(row => row.name === agency);
  const filter = agencySearchKey(query);
  const results = offices.filter(row => row.key.includes(filter));
  const metro = district && isMetroDistrict(district.name, district.area);
  const region = district?.area.split(" · ").at(-1);
  return (
    <section className={s.inlineCheckout} aria-label="Entrega por Shalom">
      <div className={s.line}>
        <h3 className={s.shalomHeading}>{selected ? "¿Quién recogerá el pedido?" : district ? "Elige tu agencia" : "¿Dónde recogerás tu pedido?"}</h3>
        {district && <button type="button" onClick={() => {
          setQuery("");
          if (selected) setAgency("");
          else setDistrict();
        }}>{selected ? "Cambiar agencia" : "Cambiar destino"}</button>}
      </div>
      {!district ? <>
        <small>📦 {shalomTransferOffer} El flete se paga al recoger.</small>
        <DestinationPicker local={false} onPick={setDistrict} />
      </> : <div className={s.ship}>
        <div className={s.carrierRoute}><Truck size={18}/> Desde Lima a <b>{place}</b></div>
        {selected ? <div className={s.chosen}>
          <MapPin size={18} /><div><strong>{selected.name}</strong><small>{selected.address}</small></div>
        </div> : !offices.length ? <p role="status">Shalom no registra puntos de destino en {district.name}. Usa «Cambiar destino» para consultar otro distrito.</p> : <>
          <p>{metro ? "Agencias de " + district.name : "Agencias del departamento de " + region}. Verifica la dirección antes de elegir dónde recoger.</p>
          {offices.length > 5 && <label className={s.search}>
            <Search size={18}/><input aria-label="Filtrar agencias" type="search" value={query}
              onChange={e=>setQuery(e.target.value)} placeholder="Agencia, ciudad o dirección" maxLength={100}/>
          </label>}
          <div className={s.found} role="status">{results.length} {results.length === 1 ? "agencia" : "agencias"}</div>
          <div className={s.list} aria-label="Agencias de Shalom">
            {results.map(row=><button type="button" key={row.name} onClick={()=>setAgency(row.name)}>
              <MapPin size={17}/><span>{row.name}<small>{row.address}</small></span><ChevronRight size={16}/>
            </button>)}
            {!results.length && <button type="button" onClick={()=>setQuery("")}>Mostrar todas las agencias</button>}
          </div>
        </>}
      </div>}
      {selected && <>
        <label className={s.field}>Nombre y apellidos de quien recoge
          <input value={recipient} autoComplete="name" enterKeyHint="next" maxLength={180}
            onChange={event => setRecipient(event.target.value)} />
        </label>
        <label className={s.field}>Celular de quien recoge
          <input type="tel" inputMode="numeric" autoComplete="tel-national" enterKeyHint="done" value={phone} placeholder="9 dígitos"
            onChange={event => setPhone(event.target.value.replace(/\D/g, "").replace(/^519(\d{8})$/, "9$1"))} />
        </label>
        {(!/\p{L}/u.test(recipient) || recipient.trim().length < 2 || !/^9\d{8}$/.test(phone)) &&
          <small>Completa el nombre y un celular peruano de 9 dígitos que empiece por 9.</small>}
        <ShalomTransfer subtotal={amount} fee={fee} />
        <div className={s.paySplit} aria-label="Forma de pago">
          <div><span><Building2 size={18}/></span>
            <div><strong>Pago a Super</strong><small>Productos · {webMoney(amount,"S/")}</small></div>
            <b>{webMoney(amount + fee,"S/")}</b>
          </div>
          <div><span><Truck size={18}/></span>
            <div><strong>Al recoger en Shalom</strong><small>Pagas el flete según el tamaño y peso del paquete.</small></div>
          </div>
        </div>
      </>}
    </section>
  );
}

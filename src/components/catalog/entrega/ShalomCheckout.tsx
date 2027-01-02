"use client";

import { useState } from "react";
import { Building2, ChevronRight, MapPin, Search, Truck } from "lucide-react";
import { shalomFee, shalomTransferOffer, type Destination } from "@/lib/delivery-quote";
import { agencySearchKey, isMetroDistrict, shalomOffices } from "@/lib/shalom-directory";
import { shalomDelivery, webMoney } from "@/lib/web-order";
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
  amount?: number;
  surnames: string;
  setSurnames: (value:string) => void;
  dni: string;
  setDni: (value:string) => void;
  provinceOnly?: boolean;
};

export default function ShalomCheckout({
  district, setDistrict, agency, setAgency, recipient, setRecipient, phone, setPhone, amount,
  surnames, setSurnames, dni, setDni, provinceOnly,
}: Props) {
  const fee = shalomFee(amount ?? 0);
  const [query,setQuery] = useState("");
  const place = district ? [...new Set([district.name, ...district.area.split(" · ")])].join(" · ") : "";
  const offices = district ? shalomOffices(district.name,district.area) : [];
  const selected = offices.find(row => row.name === agency);
  const filter = agencySearchKey(query);
  const results = offices.filter(row => row.key.includes(filter));
  const metro = district && isMetroDistrict(district.name, district.area);
  const valid = district && selected && shalomDelivery.safeParse({
    district:district.name, area:district.area, agency, recipient, phone, ...(!metro && {surnames, dni}),
  }).success;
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
        <small>📦 {amount !== undefined && shalomTransferOffer} El flete se paga al recoger.</small>
        <DestinationPicker local={false} provinceOnly={provinceOnly} onPick={setDistrict} />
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
        {!metro && <small>Todos los datos son obligatorios. Escríbelos como figuran en el DNI de quien recoge.</small>}
        <label className={s.field}>{metro ? "Nombre y apellidos de quien recoge" : "Nombres"}
          <input required value={recipient} autoComplete={metro ? "name" : "given-name"} enterKeyHint="next" maxLength={metro ? 180 : 90}
            onChange={event => setRecipient(event.target.value)} />
        </label>
        {!metro && <>
          <label className={s.field}>Apellidos
            <input required value={surnames} autoComplete="family-name" enterKeyHint="next" maxLength={89}
              onChange={event => setSurnames(event.target.value)} />
          </label>
          <label className={s.field}>DNI de quien recoge
            <input required type="text" inputMode="numeric" autoComplete="off" enterKeyHint="next"
              pattern="[0-9]{8}" value={dni} placeholder="8 dígitos" aria-invalid={!!dni && !/^\d{8}$/.test(dni)}
              onChange={event => setDni(event.target.value.replace(/\s/g, ""))} />
          </label>
        </>}
        <label className={s.field}>Celular de quien recoge
          <input required type="tel" inputMode="numeric" autoComplete="tel-national" enterKeyHint="done" value={phone} placeholder="9 dígitos" pattern="9[0-9]{8}"
            onChange={event => setPhone(event.target.value.replace(/\D/g, "").replace(/^519(\d{8})$/, "9$1"))} />
        </label>
        {!valid && <small role="status">{!recipient.trim() || (!metro && !surnames.trim()) ? "Completa los nombres y apellidos." :
          !metro && !/^\d{8}$/.test(dni) ? "El DNI debe tener 8 dígitos." :
          !/^9\d{8}$/.test(phone) ? "Ingresa un celular de 9 dígitos que empiece por 9." :
          "Completa los nombres y apellidos con letras."}</small>}
        {amount !== undefined && <><ShalomTransfer subtotal={amount} fee={fee} />
        <div className={s.paySplit} aria-label="Forma de pago">
          <div><span><Building2 size={18}/></span>
            <div><strong>Pago a Super</strong><small>Productos · {webMoney(amount,"S/")}</small></div>
            <b>{webMoney(amount + fee,"S/")}</b>
          </div>
          <div><span><Truck size={18}/></span>
            <div><strong>Al recoger en Shalom</strong><small>Pagas el flete según el tamaño y peso del paquete.</small></div>
          </div>
        </div></>}
      </>}
    </section>
  );
}

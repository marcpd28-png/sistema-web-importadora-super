"use client";

import { ArrowUpRight, CalendarDays, MapPin, Store } from "lucide-react";
import { storePickup, type Destination } from "@/lib/delivery-quote";
import { webMoney } from "@/lib/web-order";
import { DestinationPicker } from "./DestinationPicker";
import s from "./delivery.module.css";

export function PickupLocation() {
  return (
    <section className={s.pickupCard} aria-label="Dirección de recojo">
      <Store size={21} aria-hidden />
      <div>
        <strong>Importaciones Super</strong>
        <p>{storePickup.address}</p>
        <a target="_blank" rel="noreferrer" href={storePickup.map}>
          Abrir en Google Maps <ArrowUpRight size={17} aria-hidden />
        </a>
      </div>
    </section>
  );
}

type Props = {
  place?: Destination;
  onPick: (value?: Destination) => void;
  address: string;
  setAddress: (value: string) => void;
  reference: string;
  setReference: (value: string) => void;
  recipient: string;
  setRecipient: (value: string) => void;
  phone: string;
  setPhone: (value: string) => void;
  subtotal: number;
};

export function DistrictCheckout({
  place, onPick, address, setAddress, reference, setReference, recipient, setRecipient, phone, setPhone, subtotal,
}: Props) {
  const price = place?.price ?? null;
  const money = (n: number) => webMoney(n, "S/");
  return (
    <section className={s.inlineCheckout} aria-label="Envío a Lima y Callao">
      <div className={s.line}>
        <strong>{place ? <><MapPin size={17} aria-hidden /> {place.name}</> : "¿En qué distrito lo recibes?"}</strong>
        {place && <button type="button" onClick={() => onPick()}>Cambiar distrito</button>}
      </div>
      {!place ? <>
        <small>Elige tu distrito para ver el costo antes de pagar.</small>
        <DestinationPicker local onPick={onPick} />
      </> : <>
        {price === null ? <div className={s.estimatePending} role="status">
          <b>Envío por cotizar</b>
          <p>Una asesora confirmará el costo para {place.name} en este chat. Espera el total antes de pagar.</p>
        </div> : <div className={s.fare} aria-live="polite">
          <div>Productos <span>{money(subtotal)}</span></div>
          <div>Envío a {place.name} <b>{money(price)}</b></div>
          <div>Total con envío <b>{money(subtotal + price)}</b></div>
        </div>}
        <p className={s.departure}><CalendarDays size={18} aria-hidden />
          {price === null ? "El pedido sale al día siguiente de confirmar el envío." :
            "Si confirmas hoy, tu pedido sale mañana. La hora de entrega se coordina contigo."}</p>
        <label className={s.field}>Dirección de entrega
          <input autoComplete="street-address" placeholder="Calle, número, interior o lote" maxLength={220} value={address}
            onChange={e => setAddress(e.target.value)} />
        </label>
        <label className={s.field}>Referencia (opcional)
          <input placeholder="Edificio, cruce o punto cercano" maxLength={140} value={reference}
            onChange={e => setReference(e.target.value)} />
        </label>
        <label className={s.field}>Persona que recibe
          <input autoComplete="name" placeholder="Nombre y apellidos" maxLength={180} value={recipient}
            onChange={e => setRecipient(e.target.value)} />
        </label>
        <label className={s.field}>Celular de contacto
          <input type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="9 dígitos" value={phone}
            onChange={e => setPhone(e.target.value.replace(/\D/g, "").replace(/^519(\d{8})$/, "9$1"))} />
        </label>
        <small role="status" className={s.fieldHint}>
          {address.trim().length < 5 || !/\p{L}/u.test(address) ? "Escribe la dirección completa para continuar." :
            recipient.trim().length < 2 || !/\p{L}/u.test(recipient) ? "Completa el nombre de quien recibe." :
            !/^9\d{8}$/.test(phone) ? "Ingresa un celular de 9 dígitos que empiece por 9." : ""}
        </small>
      </>}
    </section>
  );
}

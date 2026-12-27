import Link from "next/link";
import { ArrowLeft, BadgeCheck, ChevronLeft, ChevronRight, MessageCircle } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { soldReport, type SoldView } from "@/lib/managed-orders";
import { salesChat } from "@/lib/astra-sales-links";
import { formatCurrency } from "@/lib/utils";
import { ordersHref } from "./filters";
import { ManageButton } from "./manage-button";
import s from "./orders.module.css";

const money = (value:number) => formatCurrency(value, "S/");
const date = new Intl.DateTimeFormat("es-PE",{day:"numeric",month:"short",year:"numeric",hour:"numeric",
  minute:"2-digit",timeZone:"America/Lima"});
const monthLabel = new Intl.DateTimeFormat("es-PE",{month:"long",year:"numeric",timeZone:"America/Lima"});
const labels = {sold:"Gestionados",astra:"Ventas de ASTRA",unverified:"Gestionados sin verificar"};

export async function SoldPanel({view, month, page}: {view:SoldView; month?:string; page?:number}) {
  await requireAdmin();
  const {period,totals,automatic,rows,page:current,pages}=await soldReport(prisma,view,month,page);
  const href = (tab:SoldView, m=period.month, p=1, id?:string) =>
    ordersHref({status:"REVIEW",view:tab,month:m,page:p},id);
  const byBot = view==="astra";
  const pending = view==="unverified";
  const monthName = monthLabel.format(period.start);
  const reviewed = totals.astra.count - automatic.count;
  const selectedMonth = pending ? "sold" : view;
  return <section className={s.panel}>
    <header className={s.header}>
      <div>
        <span className={s.eyebrow}><BadgeCheck size={17}/> Órdenes y pagos</span>
        <h1>Vendido</h1>
        <p>Control de envíos y ventas de ASTRA en soles, con horario de Lima.</p>
      </div>
      <Link className={s.secondary} href={ordersHref({status:"REVIEW"})}><ArrowLeft size={16}/> Abonos por verificar</Link>
    </header>
    <form method="get" action="/admin/orders" className={s.period}>
      <input type="hidden" name="status" value="REVIEW"/>
      <input type="hidden" name="view" value={selectedMonth}/>
      <Link aria-label="Mes anterior" className={s.secondary} href={href(selectedMonth,period.previous)}><ChevronLeft size={18}/></Link>
      <input aria-label="Mes de ventas" key={period.month} type="month" name="month" required min="2000-01" max={period.current} defaultValue={period.month}/>
      {period.month < period.current && <Link aria-label="Mes siguiente" className={s.secondary} href={href(selectedMonth,period.next)}><ChevronRight size={18}/></Link>}
      <button type="submit">Ver mes</button>
    </form>
    <nav className={s.reports} aria-label="Resúmenes de ventas">
      {(["sold","astra","unverified"] as const).map(key=>
        <Link key={key} href={href(key)} aria-current={key===view?"page":undefined}>
          <span>{labels[key]}</span>
          <strong>{money(totals[key].amount)}</strong>
          <small>{totals[key].count} {totals[key].count===1?"pedido":"pedidos"} · {key==="unverified"?"Todos los meses":monthName}</small>
        </Link>)}
    </nav>
    <div className={s.reportInfo}>
      {byBot ? <>
        <p><strong>Venta automática</strong> · {automatic.count} · {money(automatic.amount)}</p>
        <p><strong>ASTRA con abono revisado</strong> · {reviewed} · {money(totals.astra.amount-automatic.amount)}</p>
        <p>Se usa la fecha de confirmación del pago. Se excluyen las ventas con atención comercial humana, compras directas, anulaciones y pruebas.</p>
      </> : pending ?
        <p>Envíos gestionados que aún requieren comprobar el abono. Abre «Revisar» para verificar el pago.</p> :
        <p>El mes corresponde al día en que se marcó «Gestionado». Este importe incluye pagos por verificar. Las ventas de ASTRA se cuentan por separado al confirmar el pago.</p>}
    </div>
    <div className={s.bar}><h2>{labels[view]}</h2><span>{pending?"Todos los meses":monthName}</span></div>
    {rows.length ? <table className={s.orders}>
      <thead><tr><th>Pedido</th><th>Cliente</th><th>Total del pedido</th><th>Pago</th><th>Acciones</th></tr></thead>
      <tbody>{rows.map(row=>{
        const sale=row.astraSale!;
        const number=row.orderNumber||row.id.slice(-8);
        const detail=href(view,period.month,current,row.id);
        const chat=salesChat(sale);
        const marker=row.reviews[0];
        const paid=!!sale.confirmedAt && row.status!=="PENDING";
        return <tr key={row.id}>
          <td className={s.number}><Link href={detail}>{number}</Link>
            <small>{byBot?"Pago":"Gestión"} · {date.format(byBot?sale.confirmedAt!:marker.createdAt)}</small></td>
          <td className={s.customer}><strong>{row.customerName}</strong><small>{chat.name}</small></td>
          <td className={s.amount}><strong>{money(Number(row.total))}</strong>
            <small>{byBot ? sale.attribution==="ASTRA_ONLY"?"Automática":"Abono revisado" : "Gestionado"}</small></td>
          <td className={s.evidence}>{paid?<span data-state="PAID">Confirmado</span>:<Link href={detail}>Por verificar</Link>}</td>
          <td className={s.actions}><div>
            <Link className={s.chat} href={chat.href}><MessageCircle size={16}/> Chat</Link>
            <Link className={s.open} href={detail}>{paid?"Ver pedido":"Revisar"}<ChevronRight size={16}/></Link>
            <ManageButton orderId={row.id} number={number} undoId={marker?.id} unpaid={!paid}/>
          </div></td>
        </tr>;
      })}</tbody>
    </table> : <div className={s.empty}>Sin pedidos para esta selección.</div>}
    {pages>1 && <nav className={s.pagination} aria-label="Páginas de ventas">
      {current>1 && <Link className={s.secondary} href={href(view,period.month,current-1)}>Anterior</Link>}
      <span>{current} de {pages}</span>
      {current<pages && <Link className={s.secondary} href={href(view,period.month,current+1)}>Siguiente</Link>}
    </nav>}
  </section>;
}

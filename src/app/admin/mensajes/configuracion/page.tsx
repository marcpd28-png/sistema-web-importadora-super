import { prisma } from "@/lib/prisma";
import Link from "next/link";
import { Bot, CheckCircle2, FlaskConical, Images, PauseCircle, Send, SlidersHorizontal } from "lucide-react";
import { instagramStockAction, toggleBotAction, toggleBotTestEnvironmentAction, updateProductRecommendationSettingsAction } from "./actions";
import { connectedInstagram, instagramControl } from "@/lib/instagram-stock";
import { currentPolicy } from "@/lib/astra-policy-store";
import { channelNames, type AstraChannel } from "@/lib/astra-policy";
import { draftServices } from "@/lib/whatsapp-draft";
import { whatsAppUsage } from "@/lib/ycloud-usage";
import { selected } from "@/lib/astra-options";
import { behavior } from "@/lib/astra-training";
import { requireMessagingOwner } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function ConfiguracionPage() {
  await requireMessagingOwner();
  const settings = await prisma.storeSettings.findUnique({ where: { id: 1 } }) || {
    botMasterSwitch: false,
    botTestEnvironmentEnabled: false,
    botProductCardLimit: 5,
    botMoreOptionsEnabled: true,
    botCatalogActionEnabled: true,
  };

  return (
    <div className="messaging-settings-page">
      <div className="messaging-settings-page-heading">
        <div>
          <p className="messaging-settings-eyebrow">Centro de mensajes</p>
          <h1>Configuración de mensajería</h1>
          <p>Controla las respuestas automáticas de Superbot y revisa los canales disponibles.</p>
        </div>
        <span className={`messaging-settings-state ${settings.botMasterSwitch ? "is-active" : "is-paused"}`}>
          {settings.botMasterSwitch ? <CheckCircle2 size={15} /> : <PauseCircle size={15} />}
          {settings.botMasterSwitch ? "Motor activo" : "Motor en pausa"}
        </span>
      </div>

      <div className="messaging-settings-stack">
        <StockChannels />
        <section className="messaging-settings-card">
          <div className="messaging-settings-toggle-row">
            <span className="messaging-settings-card-icon" aria-hidden="true"><Bot size={19} /></span>
            <div className="messaging-settings-toggle-copy">
              <h2>Motor de atención</h2>
              <Link className="messaging-settings-inline-link" href="/admin/mensajes/astra">Reglas de Astra</Link>
              <p>{settings.botMasterSwitch
                ? "Motor general habilitado. Ajusta los borradores de cada canal en Reglas de Astra."
                : "Los mensajes seguirán llegando a la bandeja sin sugerencias."}</p>
            </div>
            <form action={toggleBotAction}>
              <button
                className={`messaging-settings-switch ${settings.botMasterSwitch ? "is-on" : ""}`}
                type="submit"
                role="switch"
                aria-checked={settings.botMasterSwitch}
                aria-label={settings.botMasterSwitch ? "Pausar Super Bot" : "Activar Super Bot"}
              >
                <span aria-hidden="true" />
              </button>
            </form>
          </div>
        </section>

        <section className="messaging-settings-card">
          <div className="messaging-settings-toggle-row">
            <span className="messaging-settings-card-icon is-messaging" aria-hidden="true"><FlaskConical size={19} /></span>
            <div className="messaging-settings-toggle-copy">
              <h2>Entorno de pruebas</h2>
              <p>{settings.botTestEnvironmentEnabled
                ? "El simulador aislado está habilitado para los propietarios. No activa Messenger, Meta ni respuestas automáticas a clientes."
                : "El simulador está bloqueado. Habilítalo solo durante una validación interna."}</p>
              <Link className="messaging-settings-inline-link" href="/admin/mensajes/simulador">Abrir simulador</Link>
            </div>
            <form action={toggleBotTestEnvironmentAction}>
              <button
                className={`messaging-settings-switch ${settings.botTestEnvironmentEnabled ? "is-on" : ""}`}
                type="submit"
                role="switch"
                aria-checked={settings.botTestEnvironmentEnabled}
                aria-label={settings.botTestEnvironmentEnabled ? "Deshabilitar entorno de pruebas" : "Habilitar entorno de pruebas"}
              >
                <span aria-hidden="true" />
              </button>
            </form>
          </div>
        </section>

        <section className="messaging-settings-card messaging-recommendation-card">
          <div className="messaging-settings-card-heading">
            <span className="messaging-settings-card-icon is-messaging" aria-hidden="true"><Images size={19} /></span>
            <div>
              <h2>Tarjetas del sistema anterior</h2>
              <p>Estos ajustes pertenecen al flujo de tarjetas. Las fotos y los productos de los borradores se configuran en Reglas de Astra.</p>
            </div>
          </div>

          <div className="messaging-recommendation-preview" aria-label="Vista previa del flujo de recomendaciones">
            <span>Consulta del cliente</span>
            <strong>“Busco parlantes JBL”</strong>
            <div><i /> <i /> <i /> <i /> <i /></div>
            <small>Tarjetas verificadas · luego: más opciones o catálogo</small>
          </div>

          <form action={updateProductRecommendationSettingsAction} className="messaging-recommendation-form">
            <div className="messaging-settings-field">
              <label htmlFor="bot-product-card-limit"><SlidersHorizontal size={15} /> Productos por respuesta</label>
              <select defaultValue={settings.botProductCardLimit} id="bot-product-card-limit" name="botProductCardLimit">
                {[1, 2, 3, 4, 5].map((count) => <option key={count} value={count}>{count} {count === 1 ? "producto" : "productos"}</option>)}
              </select>
              <p>Messenger podrá mostrar hasta cinco tarjetas relevantes por respuesta.</p>
            </div>

            <label className="messaging-recommendation-check">
              <input defaultChecked={settings.botMoreOptionsEnabled} name="botMoreOptionsEnabled" type="checkbox" />
              <span><strong>Mostrar “Ver más opciones”</strong><small>Entrega el siguiente grupo sin repetir tarjetas ya enviadas.</small></span>
            </label>
            <label className="messaging-recommendation-check">
              <input defaultChecked={settings.botCatalogActionEnabled} name="botCatalogActionEnabled" type="checkbox" />
              <span><strong>Mostrar “Solicitar catálogo”</strong><small>Genera el PDF de la búsqueda actual, por ejemplo “catálogo de parlantes JBL”.</small></span>
            </label>

            <div className="messaging-settings-card-footer">
              <span className="messaging-settings-result"><Send size={14} /> Sin efecto sobre las fotos de los borradores.</span>
              <button className="btn btn-primary messaging-settings-save" type="submit">Guardar recomendaciones</button>
            </div>
          </form>
        </section>

      </div>
    </div>
  );
}

async function StockChannels() {
  const channels: AstraChannel[] = ["WEB","MESSENGER","WHATSAPP"];
  const [enabled, policies, controls, usage, accounts, active] = await Promise.all([
    draftServices.enabled(), Promise.all(channels.map(currentPolicy)),
    prisma.astraDeliveryChannel.findMany(), whatsAppUsage().catch(()=>null),
    connectedInstagram().catch(()=>null), instagramControl(),
  ]);
  const on=(key:string)=>controls.some(row=>row.channel===key && row.enabledFrom && +row.enabledFrom<=Date.now());
  const connected=accounts?.find(a=>a.id===active?.inboxId);
  return <section className="messaging-settings-card">
    <div className="messaging-settings-card-heading">
      <span className="messaging-settings-card-icon"><Images size={19}/></span>
      <div><h2>Fotos y precios de alternativas</h2>
        <p>Superbot indica qué modelo se agotó y muestra hasta dos opciones similares disponibles.</p></div>
    </div>
    {channels.map((channel,i)=>{
      const p=policies[i].config;
      const photos=p.images && p.matchPhoto;
      const reason=!enabled || !p.enabled ? "Motor en pausa" : !photos ? "Fotos desactivadas" :
        !p.interpretNames || p.catalog==="advisor" || behavior(p).clarification==="review" ? "Revisión manual" :
        channel!=="WEB" && (selected(p,"stock") || behavior(p).alternatives==="ask") ? "Pregunta antes de ofrecer" :
        channel==="WHATSAPP" && usage?.botPaused ? "Cupo mensual agotado" :
        channel==="WHATSAPP" && (!usage?.sendingConfigured || usage.billing) ? "Revisar YCloud" :
        !on(channel) || (channel!=="WEB" && !on(channel+"_VENTAS")) ? "Envío en pausa" : "";
      return <div className="messaging-settings-toggle-row" key={channel}>
        <div className="messaging-settings-toggle-copy"><strong>{channelNames[channel]}</strong>
          <p>{photos?"Fotos habilitadas":"Fotos desactivadas"} · Precio unitario del catálogo</p></div>
        <span className={"messaging-settings-state "+(reason?"is-paused":"is-active")}>{reason||"Habilitado"}</span>
      </div>;
    })}
    <div className="messaging-settings-toggle-row">
      <div className="messaging-settings-toggle-copy"><strong>Instagram Direct</strong>
        <p>{!accounts ? "No se pudo consultar ChatbotX." : connected ? connected.name :
          !accounts.length ? "Vincula la cuenta profesional en ChatbotX." : "Elige una cuenta para responder consultas nuevas por mensaje directo."}</p>
        <a className="messaging-settings-inline-link" href="https://chatbot.tiendavirtualsuper.com/" target="_blank" rel="noreferrer">Abrir ChatbotX</a>
      </div>
      <span className={"messaging-settings-state "+(connected && enabled?"is-active":"is-paused")}>
        {connected && enabled?"Habilitado":!accounts?"Sin verificar":!accounts.length?"Sin vincular":"En pausa"}
      </span>
    </div>
    {(active ? [{id:active.inboxId,name:connected?.name||"Instagram"}] : accounts??[]).map(account=>
      <form action={instagramStockAction} key={account.id}>
        <input type="hidden" name="inbox" value={account.id}/>
        <button type="submit" name="mode" value={active?"pause":"enable"} className="messaging-settings-inline-link">
          {active?"Pausar alternativas":"Activar fotos y precios"} · {account.name}
        </button>
      </form>)}
  </section>;
}

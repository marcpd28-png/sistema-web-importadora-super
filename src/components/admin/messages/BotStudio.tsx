"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "./BotDialog";
import { messageChannelLabel } from "@/lib/message-channel-label";
import Link from "next/link";
import {
  Check,
  ChevronRight,
  MessageSquarePlus,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Tags,
  Trash2,
  Zap,
} from "lucide-react";
import {
  applies,
  channels,
  fields,
  matches,
  modes,
  segmentChannels,
  segmentLabel,
  supportsRule,
  type SegmentChannel,
  type Target,
  type Channel,
  type Rule,
  type Segment,
} from "@/lib/bot-studio/logic";
import css from "./BotStudio.module.css";
import { categories, type Suggestion } from "@/lib/bot-studio/suggestions";

type Seed = { channel: string; question?: string; reply?: string; correctionId?: string; image?: boolean; suggestionId?: string };
type List = { segments: Segment[]; rules: Rule[]; assigned: string[] };
type SuggestionQueue = { pending: number; suggestions: Suggestion[] };
type Member = Target & { source: string; name?: string };
type Draft = Omit<Rule, "id" | "enabled"> & { id?: string };
const root = "/admin/mensajes/automatizaciones";
const empty: List = { segments: [], rules: [], assigned: [] };
const channelName = (k: string) => k === "all" ? channels.all : messageChannelLabel(k);
const modeName = (k: string) => modes[k as keyof typeof modes];
function split(value: string) {
  return Array.from(
    new Set(
      value
        .split(/\n/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}
async function api<T>(body?: object, query = ""): Promise<T> {
  const response = await fetch(
    "/api/admin/bot-studio" + query,
    body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : { cache: "no-store" },
  );
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "No se pudo completar la acción.");
  return result;
}
function ChannelSelect({
  value,
  onChange,
  locked = false,
}: {
  value: string;
  onChange: (v: string) => void;
  locked?: boolean;
}) {
  return (
    <label>
      Canal
      <select value={value} disabled={locked} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(channels).map(([key, label]) => (
          <option value={key} key={key}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}
function RuleEditor({
  seed,
  rule,
  close,
  refresh,
}: {
  seed?: Seed;
  rule?: Rule;
  close: () => void;
  refresh?: () => void;
}) {
  const [list, setList] = useState<List>(empty);
  const [value, setValue] = useState<Draft>({
    id: rule?.id,
    name: rule?.name ?? "",
    channel: rule?.channel ?? seed?.channel ?? "messenger",
    keywords: rule?.keywords ?? [],
    mode: rule?.mode ?? "exact",
    priority: rule?.priority ?? 50,
    text: rule?.text ?? seed?.reply?.slice(0, 900) ?? "",
    allowImage: rule?.allowImage ?? !!seed?.image,
    segmentId: rule?.segmentId ?? null,
    productCode: rule?.productCode ?? null,
    revision: rule?.revision ?? 0,
    correctionId: rule?.correctionId ?? seed?.correctionId ?? null,
  });
  const [words, setWords] = useState(
    rule?.keywords.join("\n") ?? seed?.question?.replace(/\s+/g, " ").slice(0, 160) ?? "",
  );
  const [sample, setSample] = useState(seed?.question ?? rule?.keywords[0] ?? "");
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<List>()
      .then(setList)
      .catch((e) => setError(e.message));
  }, []);
  const attached = list.rules.find(
    (r) => r.correctionId && r.correctionId === value.correctionId && r.id !== value.id,
  );
  const edit = (patch: Partial<Draft>) => {
    setValue((v) => ({ ...v, ...patch }));
    setResult("");
    setError("");
  };
  async function submit(test: boolean) {
    const data = {
      ...value,
      keywords: value.mode === "welcome" ? [] : split(words),
      productCode: value.productCode?.trim() || null,
    };
    setError("");
    setResult("");
    setBusy(true);
    try {
      if (test) {
        const dry = await api<{ example: string | null }>({
          action: "simulate",
          rule: { ...data, name: data.name.trim() || "Prueba" },
        });
        if (
          !applies(
            data,
            {
              message: sample,
              channel: (value.channel === "all" ? "messenger" : value.channel) as Channel,
              conversationId: "test",
              isFirstContact: true,
            },
            new Set(value.segmentId ? [value.segmentId] : []),
          )
        )
          setResult("Esta frase no activa la respuesta.");
        else setResult(dry.example ?? "No se enviaría. Comprueba el código, el precio y el stock.");
      } else {
        await api({ action: "save", rule: data, suggestionId: seed?.suggestionId });
        setSaved(true);
        refresh?.();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={seed?.suggestionId ? "Revisar propuesta" : seed ? "Corregir respuesta" : rule ? "Editar respuesta" : "Nueva respuesta automática"}
      onClose={close}
    >
      {saved ? (
        <section className={css.form}>
          <strong>
            <Check size={18} /> Borrador guardado
          </strong>
          <p>La respuesta está desactivada. Puedes probarla y activarla en Automatizaciones.</p>
          <div className={css.row}>
            {seed && (
              <Link className={css.primary} href={root}>
                Ver automatizaciones
              </Link>
            )}
            <button onClick={close}>Cerrar</button>
          </div>
        </section>
      ) : attached ? (
        <section className={css.form}>
          <p>Ya tienes una respuesta vinculada a este caso. Busca «{attached.name}» para revisarla.</p>
          <Link href={root}>Ver mis respuestas</Link>
        </section>
      ) : (
        <form
          className={css.form}
          onSubmit={(e) => {
            e.preventDefault();
            void submit(false);
          }}
        >
          {seed && (
            <div className={css.info}>
              <b>{seed.suggestionId ? "Pregunta propuesta por la asesora" : "Consulta del cliente"}</b>
              <p>{seed.question || "Imagen o mensaje sin texto"}</p>
              <small>
                Usa solo la frase que debe activar la regla. Quita datos personales y evita guardar precios
                fijos.
              </small>
            </div>
          )}
          <div className={css.grid}>
            <label>
              Nombre de la respuesta
              <input
                required
                maxLength={90}
                value={value.name}
                placeholder="Precio de LOOI"
                onChange={(e) => edit({ name: e.target.value })}
              />
            </label>
            <ChannelSelect
              value={value.channel}
              locked={!!value.correctionId || !!seed?.suggestionId}
              onChange={(channel) => edit({ channel, segmentId: null })}
            />
          </div>
          <div className={css.grid}>
            <label>
              Activar cuando
              <select value={value.mode} onChange={(e) => edit({ mode: e.target.value })}>
                {Object.entries(modes).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Clientes
              <select
                value={value.segmentId ?? ""}
                onChange={(e) => edit({ segmentId: e.target.value || null })}
              >
                <option value="">Todos los clientes</option>
                {list.segments
                  .filter((s) => supportsRule(s.channels, value.channel))
                  .map((s) => (
                    <option value={s.id} key={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          {value.mode !== "welcome" && (
            <label>
              Palabras o frases · una por línea
              <textarea
                required
                rows={3}
                value={words}
                onChange={(e) => {
                  setWords(e.target.value);
                  setResult("");
                }}
                placeholder={"precio del robot looi\nprecio looi"}
              />
              <small>Cualquiera puede activar la respuesta. Se ignoran tildes y mayúsculas.</small>
            </label>
          )}
          <label>
            Tu respuesta · {value.text.length}/900
            <textarea
              rows={5}
              required
              maxLength={900}
              value={value.text}
              placeholder="Escribe cómo quieres que conteste el bot"
              onChange={(e) => edit({ text: e.target.value })}
            />
          </label>
          <div className={css.grid}>
            <label>
              Código del catálogo (opcional)
              <input
                maxLength={64}
                value={value.productCode ?? ""}
                placeholder="N2452"
                onChange={(e) => edit({ productCode: e.target.value })}
              />
            </label>
            <label>
              Prioridad · 100 gana a 1
              <input
                type="number"
                min={0}
                max={100}
                required
                value={value.priority}
                onChange={(e) => edit({ priority: Number(e.target.value) })}
              />
            </label>
          </div>
          <section>
            <div className={css.row}>
              {fields.map((f) => (
                <button
                  className={css.tag}
                  key={f}
                  type="button"
                  onClick={() => edit({ text: value.text + "{{" + f + "}}" })}
                >
                  + {f}
                </button>
              ))}
            </div>
            <small>
              Los campos usan el catálogo vigente. Si no hay stock o no se alcanza el mínimo mayorista, la regla
              cede el turno al bot.
            </small>
          </section>
          <label className={css.check}>
            <input
              type="checkbox"
              checked={value.allowImage}
              onChange={(e) => edit({ allowImage: e.target.checked })}
            />
            Aplicar también al texto que acompaña un adjunto
          </label>
          <section className={css.info}>
            {value.mode !== "welcome" && (
              <label>
                Probar con un mensaje
                <input
                  value={sample}
                  maxLength={1000}
                  placeholder="Escribe como lo haría el cliente"
                  onChange={(e) => {
                    setSample(e.target.value);
                    setResult("");
                  }}
                />
              </label>
            )}
            <small>Prueba de esta regla para el canal y segmento elegidos. No envía mensajes.</small>
            <button type="button" onClick={() => void submit(true)} disabled={busy}>
              <Sparkles size={15} /> Probar respuesta
            </button>
            {result && (
              <p role="status" className={css.pre}>
                {result}
              </p>
            )}
          </section>
          {error && (
            <p className={css.error} role="alert">
              {error}
            </p>
          )}
          <footer>
            <button type="button" onClick={close}>
              Cancelar
            </button>
            <button className={css.primary} disabled={busy}>
              Guardar borrador
            </button>
          </footer>
        </form>
      )}
    </Dialog>
  );
}

export function TeachButton({ seed, label = "Corregir" }: { seed: Seed; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={css.teach} onClick={() => setOpen(true)}>
        <Pencil size={12} />
        {label}
      </button>
      {open && <RuleEditor seed={seed} close={() => setOpen(false)} />}
    </>
  );
}
function SegmentEditor({
  segment,
  close,
  refresh,
  origin,
}: {
  segment?: Segment;
  close: () => void;
  refresh: () => void;
  origin?: SegmentChannel;
}) {
  const [name, setName] = useState(segment?.name ?? "");
  const [description, setDescription] = useState(segment?.description ?? "");
  const [selected, setSelected] = useState<SegmentChannel[]>(() =>
    segmentChannels.filter(c => !segment || segment.channels.includes(c)));
  const [testChannel, setTestChannel] = useState<SegmentChannel>(origin ?? selected[0] ?? "whatsapp");
  const [sample, setSample] = useState("");
  const [automatic, setAutomatic] = useState(segment?.automatic ?? false);
  const [words, setWords] = useState(segment?.keywords.join("\n") ?? "");
  const keywords = split(words.replaceAll(",", "\n"));
  const complete = selected.length === segmentChannels.length;
  const hit = keywords.find(word => matches(sample, [word], "contains"));
  const preview = !selected.includes(testChannel)
    ? "Canal fuera del segmento. Este chat no se añadiría."
    : !automatic ? "Asignación manual desde la bandeja de " + messageChannelLabel(testChannel) + "."
    : !keywords.length ? "Añade al menos una palabra o frase."
    : !sample.trim() ? "Escribe un mensaje para comprobar si el chat entraría en el segmento."
    : hit ? "Se añadiría el chat por la frase «" + hit + "»."
    : "Sin coincidencias. Solo podrías añadir este chat manualmente.";
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    try {
      setBusy(true);
      await api({
        action: "segment",
        segment: {
          id: segment?.id,
          revision: segment?.revision ?? 0,
          name,
          description,
          automatic,
          channels: selected,
          keywords,
        },
      });
      refresh();
      close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title={segment ? "Editar segmento" : "Nuevo segmento"} onClose={close}>
      <form
        className={css.form}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label>
          Nombre
          <input required maxLength={90} value={name} placeholder="Mayoristas" onChange={e => setName(e.target.value)} />
        </label>
        <div role="group" aria-label="Canales de origen">
          <div className={css.toolbar}>
            <strong>Canales de origen</strong>
            <label className={css.check}>
              <input type="checkbox" checked={complete}
                ref={el => { if (el) el.indeterminate = selected.length > 0 && !complete; }}
                onChange={e => setSelected(e.target.checked ? [...segmentChannels] : [])} />
              Todos los canales
            </label>
          </div>
          <div className={css.channelGrid}>
            {segmentChannels.map(c => (
              <label key={c} className={css.check}>
                <input type="checkbox" checked={selected.includes(c)}
                  onChange={() => setSelected(current => current.includes(c)
                    ? current.filter(item => item !== c) : [...current, c])} />
                {messageChannelLabel(c)}
              </label>
            ))}
          </div>
          {!selected.length && <p role="alert" className={css.error}>Selecciona al menos un canal.</p>}
        </div>
        <label>
          Descripción
          <textarea
            rows={2}
            value={description}
            maxLength={350}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Clientes interesados en compras por volumen"
          />
        </label>
        <label className={css.check}>
          <input type="checkbox" checked={automatic} onChange={(e) => setAutomatic(e.target.checked)} />
          Añadir clientes automáticamente por palabras clave
        </label>
        {automatic && (
          <label>
            Palabras o frases separadas por comas o saltos de línea
            <textarea
              rows={2}
              required
              value={words}
              onChange={(e) => setWords(e.target.value)}
              placeholder={"por mayor\npor caja\nprecio mayorista"}
            />
          </label>
        )}
        <div className={css.segmentTest}>
          <strong>Prueba sin envíos</strong>
          <div className={css.testFields}>
            <label>
              Canal de prueba
              <select value={testChannel} onChange={e => setTestChannel(e.target.value as SegmentChannel)}>
                {segmentChannels.map(c => <option key={c} value={c}>{messageChannelLabel(c)}</option>)}
              </select>
            </label>
            <label>
              Mensaje del cliente
              <input disabled={!automatic} value={sample} maxLength={1200} placeholder="¿Venden por mayor?"
                onChange={e => setSample(e.target.value)} />
            </label>
          </div>
          <output aria-live="polite" className={automatic && selected.includes(testChannel) && hit ? css.match : undefined}>
            {preview}
          </output>
        </div>
        <small>
          {automatic && "Solo se revisan mensajes nuevos. También puedes añadir o retirar chats manualmente. "}
          Guardar el segmento no envía mensajes.
        </small>
        {error && (
          <p className={css.error} role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" onClick={close}>
            Cancelar
          </button>
          <button className={css.primary} disabled={busy || !selected.length || (automatic && !keywords.length)}>
            Guardar segmento
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

function Assignment({ target, close }: { target: Target; close: () => void }) {
  const [list, setList] = useState<List | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [create, setCreate] = useState(false);
  const refresh = useCallback(
    () =>
      api<List>(
        undefined,
        "?" + new URLSearchParams({ channel: target.channel, conversationId: target.conversationId }),
      )
        .then(setList)
        .catch((e) => setError(e.message)),
    [target.channel, target.conversationId],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);
  async function assign(segmentId: string, assigned: boolean) {
    setBusy(true);
    setError("");
    try {
      await api({ action: "assign", customer: target, segmentId, assigned });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const groups = list?.segments;
  return (
    <Dialog title="Segmentos del cliente" onClose={close}>
      <section className={css.form}>
        <p>{messageChannelLabel(target.channel)} · Cada cambio se guarda al marcar o desmarcar un segmento.</p>
        {!groups?.length && <p>{list ? "Todavía no hay segmentos para este canal." : "Cargando…"}</p>}
        {groups?.map((g) => (
          <label key={g.id} className={css.check}>
            <input
              type="checkbox"
              disabled={busy}
              checked={list!.assigned.includes(g.id)}
              onChange={(e) => void assign(g.id, e.target.checked)}
            />
            {g.name}
          </label>
        ))}
        {error && (
          <p className={css.error} role="alert">
            {error}
          </p>
        )}
        <footer>
          <button onClick={() => setCreate(true)}>
            <Plus size={15} />
            Nuevo segmento
          </button>
          <button className={css.primary} onClick={close}>
            Listo
          </button>
        </footer>
        {create && <SegmentEditor origin={target.channel} close={() => setCreate(false)} refresh={refresh} />}
      </section>
    </Dialog>
  );
}
export function TagButton({ target }: { target: Target }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label="Segmentos del cliente"
        title="Segmentos del cliente"
        className={css.icon}
        onClick={() => setOpen(true)}
      >
        <Tags size={17} />
      </button>
      {open && <Assignment target={target} close={() => setOpen(false)} />}
    </>
  );
}
function Members({ group, close, refresh }: { group: Segment; close: () => void; refresh: () => void }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ members: Member[] }>(undefined, "?members=" + group.id)
      .then((r) => setMembers(r.members))
      .catch((e) => setError(e.message));
  }, [group.id]);
  async function remove(m: Member) {
    if (!confirm("¿Retirar este cliente del segmento?")) return;
    try {
      await api({
        action: "assign",
        assigned: false,
        customer: { channel: m.channel, conversationId: m.conversationId },
        segmentId: group.id,
      });
      setMembers((v) => v?.filter((entry) => entry !== m) ?? null);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Dialog title={group.name} onClose={close}>
      <section className={css.form}>
        {error && (
          <p className={css.error} role="alert">
            {error}
          </p>
        )}
        {!members?.length && (
          <p>
            {members
              ? "Este segmento todavía no tiene clientes. Usa el icono de etiquetas en el chat para añadirlos."
              : "Cargando…"}
          </p>
        )}
        {members?.map((m) => (
          <div key={m.channel + m.conversationId} className={css.row}>
            <strong>
              {channelName(m.channel)} ·{" "}
              {m.name || m.conversationId}
            </strong>
            <small>{m.source === "manual" ? "Manual" : "Por palabra"}</small>
            <button onClick={() => void remove(m)}>Retirar</button>
          </div>
        ))}
      </section>
    </Dialog>
  );
}

export function BotStudio() {
  const [list, setList] = useState<List | null>(null);
  const [tab, setTab] = useState<"rules" | "segments" | "suggestions">("rules");
  const [queue, setQueue] = useState<SuggestionQueue | null>(null);
  const queueVersion = useRef(0);
  const [review, setReview] = useState<Suggestion | null>(null);
  const [queueError, setQueueError] = useState("");
  const loadSuggestions = useCallback(() => {
    const version = ++queueVersion.current;
    return api<SuggestionQueue>(undefined, "?suggestions=1")
      .then(result => {
        if (queueVersion.current !== version) return;
        setQueue(result);
        setQueueError("");
      })
      .catch(e => { if (queueVersion.current === version) setQueueError(e.message); });
  }, []);
  const [rule, setRule] = useState<Rule | "new" | null>(null);
  const [group, setGroup] = useState<Segment | "new" | null>(null);
  const [members, setMembers] = useState<Segment | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(
    () =>
      api<List>()
        .then(setList)
        .catch((e) => setError(e.message)),
    [],
  );
  useEffect(() => {
    void refresh();
    void loadSuggestions();
  }, [refresh, loadSuggestions]);
  async function rejectSuggestion(id: string) {
    if (!confirm("¿Descartar esta propuesta sin crear una respuesta?")) return;
    setBusy(true);
    try {
      await api({ action: "rejectSuggestion", id });
      await loadSuggestions();
    } catch (e) { setQueueError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function change(entry: Rule | Segment, action: "switch" | "removeRule" | "removeSegment") {
    const question =
      action === "switch" && "enabled" in entry
        ? entry.enabled
          ? "¿Pausar esta respuesta?"
          : "¿Activar «" + entry.name + "» para futuros mensajes en " + channelName(entry.channel) + "?"
        : "¿Eliminar «" + entry.name + "»?";
    if (!confirm(question)) return;
    setBusy(true);
    setError("");
    try {
      await api({
        action,
        id: entry.id,
        revision: entry.revision,
        ...(action === "switch" && "enabled" in entry ? { enabled: !entry.enabled } : {}),
      });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
      await refresh();
    } finally {
      setBusy(false);
    }
  }
  const groups = tab === "segments";
  const data = list ?? empty;
  const filter = (item: Segment | Rule) =>
    [item.name, ...item.keywords, ...("text" in item
      ? [channelName(item.channel), item.text]
      : [segmentLabel(item.channels), ...item.channels.map(messageChannelLabel), item.description])]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase());
  const rules = data.rules.filter(filter),
    segments = data.segments.filter(filter);
  return (
    <div className={css.page}>
      <div className={css.wrap}>
        <header className={css.heading}>
          <div>
            <span className={css.eyebrow}>CENTRO DE MENSAJES</span>
            <h1>Automatizaciones</h1>
            <p>Personaliza las respuestas del bot y organiza a tus clientes por intereses.</p>
          </div>
          <button className={css.primary} onClick={() => (groups ? setGroup("new") : setRule("new"))}>
            <Plus size={17} />
            {groups ? "Nuevo segmento" : "Nueva respuesta"}
          </button>
        </header>
        <div className={css.tabs}>
          <button
            aria-pressed={tab === "rules"}
            onClick={() => {
              setTab("rules");
              setSearch("");
            }}
          >
            <Zap size={16} />
            Respuestas automáticas · {data.rules.length}
          </button>
          <button
            aria-pressed={groups}
            onClick={() => {
              setTab("segments");
              setSearch("");
            }}
          >
            <Tags size={16} />
            Segmentos · {data.segments.length}
          </button>
          <button aria-pressed={tab === "suggestions"} onClick={() => {
            setTab("suggestions");
            void loadSuggestions();
          }}>
            <MessageSquarePlus size={16} />
            Propuestas de asesoras{queue ? " · " + queue.pending : ""}
          </button>
          <Link href="/admin/mensajes/correcciones">
            Correcciones <ChevronRight size={15} />
          </Link>
        </div>
        {tab === "suggestions" ? <>
          <section className={css.toolbar}>
            <p>Revisa las propuestas más antiguas primero. Guardar un borrador deja la respuesta desactivada.</p>
            <button onClick={() => void loadSuggestions()} disabled={busy}>Actualizar</button>
          </section>
          {queueError && <p className={css.error} role="alert">{queueError}</p>}
          {!queue && !queueError && <p role="status">Cargando propuestas…</p>}
          {queue?.pending === 0 && <section className={css.blank}>
            <Check size={24} />
            <h2>Sin propuestas pendientes</h2>
            <p>Las asesoras pueden sugerir mejoras desde una respuesta del chat.</p>
          </section>}
          {queue?.suggestions.map(s => (
            <article key={s.id} className={css.card}>
              <div>
                <div className={css.row}>
                  <span className={css.badge}>{categories[s.category]}</span>
                  <small>{channelName(s.channel)} · {s.advisor?.name ?? "Asesora"} · {new Date(s.createdAt).toLocaleDateString("es-PE", {timeZone: "America/Lima"})}</small>
                </div>
                <h2>{s.question}</h2>
                <p className={css.pre}>{s.reply}</p>
              </div>
              <div className={css.row}>
                <button className={css.primary} disabled={busy} onClick={() => setReview(s)}>Revisar y probar</button>
                <button disabled={busy} onClick={() => void rejectSuggestion(s.id)}>Descartar</button>
              </div>
            </article>
          ))}
          {queue && queue.pending > queue.suggestions.length && <p>Se muestran las primeras {queue.suggestions.length} de {queue.pending}. Al resolverlas aparecerán las siguientes.</p>}
        </> : <>
        <section className={css.toolbar}>
          <div className={css.search}>
            <Search size={16} />
            <input
              aria-label="Buscar"
              placeholder="Buscar por nombre, canal o palabra"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <small>
            {groups
              ? "Un cliente puede estar en varios segmentos."
              : data.rules.filter((r) => r.enabled).length +
                " activas · Se usa una sola respuesta por mensaje."}
          </small>
        </section>
        {error && (
          <p role="alert" className={css.error}>
            {error}
          </p>
        )}
        {!list && !error && <p role="status">Cargando…</p>}
        {list && !(groups ? segments : rules).length && (
          <section className={css.blank}>
            {groups ? <Tags size={26} /> : <MessageSquarePlus size={28} />}
            <h2>
              {search ? "Sin resultados" : groups ? "Crea tu primer segmento" : "Crea tu primera respuesta"}
            </h2>
            <p>
              {search
                ? "Prueba otra palabra."
                : groups
                  ? "Por ejemplo, agrupa a quienes pregunten por precios mayoristas y usa una respuesta exclusiva para ellos."
                  : "Elige una frase, escribe tu respuesta y pruébala antes de activarla. También puedes pulsar Corregir en una conversación."}
            </p>
            {!search && (
              <button onClick={() => (groups ? setGroup("new") : setRule("new"))}>
                <Plus size={16} />
                {groups ? "Crear segmento" : "Crear respuesta"}
              </button>
            )}
          </section>
        )}
        {groups
          ? segments.map((s) => (
              <article className={css.card} key={s.id}>
                <div>
                  <div className={css.row}>
                    <h2>{s.name}</h2>
                    <span className={css.badge}>{s.automatic ? "Automático" : "Manual"}</span>
                  </div>
                  <small>
                    {segmentLabel(s.channels)} · {s._count.rules} respuestas vinculadas
                  </small>
                  <p>{s.description}</p>
                  {s.automatic && <p>{s.keywords.join(" · ")}</p>}
                </div>
                <div className={css.row}>
                  <button onClick={() => setMembers(s)}>{s._count.members} {s._count.members === 1 ? "chat" : "chats"}</button>
                  <button onClick={() => setGroup(s)}>Editar</button>
                  <button
                    disabled={busy || !!s._count.members || !!s._count.rules}
                    title="Eliminar segmento vacío"
                    aria-label="Eliminar segmento vacío"
                    onClick={() => void change(s, "removeSegment")}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </article>
            ))
          : rules.map((r) => (
              <article className={css.card} key={r.id}>
                <div>
                  <div className={css.row}>
                    <h2>{r.name}</h2>
                    <span className={r.enabled ? css.enabled : css.badge}>
                      {r.enabled ? "Activa" : "Desactivada"}
                    </span>
                  </div>
                  <small>
                    {channelName(r.channel)} ·{" "}
                    {data.segments.find((g) => g.id === r.segmentId)?.name || "Todos los clientes"} · Prioridad{" "}
                    {r.priority}
                  </small>
                  <p>
                    <b>{modeName(r.mode)}</b> {r.keywords.join(" · ")}
                  </p>
                  <p className={css.pre}>{r.text}</p>
                  {r.productCode && <small>Catálogo · {r.productCode}</small>}
                  {r.enabled && <small> Pausa para editar.</small>}
                </div>
                <div className={css.row}>
                  <button
                    disabled={busy}
                    className={!r.enabled ? css.primary : undefined}
                    onClick={() => void change(r, "switch")}
                  >
                    {r.enabled ? "Pausar" : "Activar"}
                  </button>
                  <button disabled={busy || r.enabled} onClick={() => setRule(r)}>
                    Editar y probar
                  </button>
                  <button
                    disabled={busy || r.enabled}
                    title="Eliminar respuesta"
                    aria-label="Eliminar respuesta"
                    onClick={() => void change(r, "removeRule")}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </article>
            ))}
        {!groups && (
          <p className={css.help}>
            Las respuestas activas se aplican a mensajes nuevos cuando el bot está encendido. Gana la mayor
            prioridad. En empate se prefiere el segmento y el canal más específicos. Las solicitudes de asesor
            siguen su propio flujo.
          </p>
        )}
        </>}
      </div>
      {review && <RuleEditor seed={{ channel: review.channel, question: review.question, reply: review.reply, suggestionId: review.id }}
        close={() => setReview(null)} refresh={() => {
          void loadSuggestions();
          void refresh();
          setSearch("");
          setTab("rules");
        }} />}
      {rule && (
        <RuleEditor rule={rule === "new" ? undefined : rule} close={() => setRule(null)} refresh={refresh} />
      )}
      {group && (
        <SegmentEditor
          segment={group === "new" ? undefined : group}
          close={() => setGroup(null)}
          refresh={refresh}
        />
      )}
      {members && <Members group={members} close={() => setMembers(null)} refresh={refresh} />}
    </div>
  );
}

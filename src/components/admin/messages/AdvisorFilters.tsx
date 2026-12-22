import { useRef } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import type { ConversationFilters } from "./ConversationList";
import styles from "./AdvisorFilters.module.css";

type Advanced = Pick<ConversationFilters, "phone" | "q" | "dateFrom" | "dateTo">;

export function AdvisorFilters({ filters, count, onChange }: {
  filters: Advanced;
  count: number;
  onChange: (filters: Advanced) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);

  function apply(next: Advanced) {
    onChange(next);
    dialog.current?.close();
  }

  return (
    <>
      <button type="button" aria-haspopup="dialog"
        className={`messages-filter-btn messages-extra-filters ${count ? "active" : ""}`}
        onClick={() => {
          form.current?.reset();
          dialog.current?.showModal();
        }}>
        <SlidersHorizontal aria-hidden="true" size={14} />
        Filtros{count ? ` (${count})` : ""}
      </button>
      <dialog className={styles.dialog} ref={dialog} aria-label="Filtros avanzados">
        <form ref={form} onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          const read = (name: keyof Advanced) => String(values.get(name) ?? "").trim();
          apply({ phone: read("phone"), q: read("q"), dateFrom: read("dateFrom"), dateTo: read("dateTo") });
        }}>
          <header>
            <strong>Filtros avanzados</strong>
            <button type="button" className="icon-btn" aria-label="Cerrar filtros" onClick={() => dialog.current?.close()}>
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <label>Número de teléfono<input name="phone" type="tel" defaultValue={filters.phone} /></label>
          <label>Palabra clave<input name="q" type="search" defaultValue={filters.q} /></label>
          <label>Fecha desde<input name="dateFrom" type="date" defaultValue={filters.dateFrom} /></label>
          <label>Fecha hasta<input name="dateTo" type="date" defaultValue={filters.dateTo} /></label>
          <footer>
            <button type="button" className="btn btn-outline" onClick={() => apply({ phone: "", q: "", dateFrom: "", dateTo: "" })}>Limpiar</button>
            <button type="submit" className="btn btn-primary">Aplicar filtros</button>
          </footer>
        </form>
      </dialog>
    </>
  );
}

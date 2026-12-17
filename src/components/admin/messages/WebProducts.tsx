import type { ChatMessage } from "@/types/messages";
import styles from "./web-products.module.css";

export function WebProducts({ metadata }: Pick<ChatMessage, "metadata">) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata) || !Array.isArray(metadata.webProducts)) return null;
  return (
    <section className={styles.cards} aria-label="Productos que se mostraron al cliente">
      {metadata.webProducts.map((item, index) => {
        if (!item || typeof item !== "object" || Array.isArray(item) ||
            typeof item.code !== "string" || typeof item.name !== "string") return null;
        return (
          <article key={index}>
            {typeof item.imageUrl === "string" && /^\/uploads\/products\/[\w.-]+$/.test(item.imageUrl) &&
              /* eslint-disable-next-line @next/next/no-img-element */
              <img loading="lazy" src={item.imageUrl} alt="" width={88} height={88} />}
            <strong>{index + 1}. {item.code}</strong>
            <span>{item.name}</span>
            {typeof item.unitPrice === "string" && !!item.unitPrice && <b>{item.unitPrice} por unidad</b>}
            {typeof item.wholesalePrice === "string" && !!item.wholesalePrice && typeof item.wholesaleMinQty === "number" && item.wholesaleMinQty > 0 &&
              <span>Desde {item.wholesaleMinQty} unid. · {item.wholesalePrice} c/u</span>}
          </article>
        );
      })}
    </section>
  );
}

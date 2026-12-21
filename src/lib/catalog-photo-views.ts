// Only these two ERP posters have a reviewed product viewport. Original
// mirrors are kept intact. Use versioned URLs so an old poster cached in a
// browser cannot be mistaken for the product preview.
export const photoViews = [
  {
    code: "N88",
    source: "erp-n88-ac5a04f80643.webp",
    alias: "superbot-n88-ac5a04f80643-v1.jpg",
    digest: "7a288de6688a05b0c302017e46475f9bf36acb65d01889f2dae3efdaa9ac7f66",
    viewport: { left: 20, top: 530, width: 940, height: 908 },
    title: "Game Stick M8 Lite",
    detail: "Consola y dos mandos inalámbricos",
  },
  {
    code: "N452",
    source: "erp-n452-feab16262f34.webp",
    alias: "superbot-n452-feab16262f34-v1.jpg",
    digest: "321bfca3ffdb35d43c390827f98f6d97b577d9519a7cf175de09694c1639563d",
    viewport: { left: 0, top: 302, width: 661, height: 689 },
    title: "Aro de luz RGB de 36 cm + trípode",
    detail: "Celular y cámara solo ilustrativos",
  },
] as const;
export function photoView(file: string) {
  return photoViews.find((p) => p.source === file || p.alias === file);
}
export function photoViewUrl(url: string) {
  const view = photoViews.find((p) => url === "/uploads/products/" + p.source);
  if (!view) return url;
  const key = Array.from(new TextEncoder().encode(view.code), (b) => b.toString(16).padStart(2, "0")).join("");
  return "/api/catalogo/fotos/" + key + "/" + view.alias;
}
export function isPhotoViewUrl(url: string) {
  return photoViews.some((v) => url === photoViewUrl("/uploads/products/" + v.source));
}

export function getPublicProductName(name: string) {
  if (/^\s*\(N88\)\s+PLA CONSOLA\s+20000 JUEGOS MODELO \(M8\) COLOR VERDE LITE GAMEPAD \(M8\) 150030\s*$/i.test(name))
    return "Consola Game Stick M8 Lite con 20 000 juegos y 2 mandos";
  if (/^\s*\(N452\)\s+TRIPODE \+ ARO DE LUZ DE 36CM RGB - MJ36 \(COD;MJ36\)\s*$/i.test(name))
    return "Aro de luz RGB de 36 cm con trípode MJ36";
  const cleaned = name
    .replace(/_x000d_/gi, " ")
    .replace(/^\s*\([^)]*\)\s*/, "")
    .replace(/\bcod\.\s*(?=\(|$)/gi, "")
    .replace(/\(([^)]+)\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

  return cleaned || name.trim();
}

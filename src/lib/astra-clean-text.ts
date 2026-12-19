export function cleanText(text: string) {
  return text.trim().slice(0, 600)
    .replace(/https?:\/\/\S+/gi, "[enlace]")
    .replace(/\S+@\S+\.\S+/g, "[correo]")
    .replace(/\+?\d(?:[ .()-]*\d){7,}/g, "[número]");
}

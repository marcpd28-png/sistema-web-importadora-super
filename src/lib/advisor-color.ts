const advisorHues = new Map([
  ["kimberlin", 234],
  ["candy", 332],
  ["dayana", 38],
  ["geydy", 173],
]);

export function advisorHue(name: string) {
  const normalized = name.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const hue = advisorHues.get(normalized.split(/\s+/, 1)[0]);
  if (hue !== undefined) return hue;

  // Otros nombres conservan su color aunque cambie el orden de los chats.
  let hash = 0;
  for (const char of normalized) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

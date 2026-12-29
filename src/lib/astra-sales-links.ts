export type Source = { channel: string; conversationId: string };
export function salesChat({ channel, conversationId: id }: Source, advisor = false) {
  const root = advisor ? "/asesor/mensajes/" : "/admin/mensajes/";
  const value = encodeURIComponent(id);
  if (channel === "MESSENGER")
    return { name: "Messenger", label: "Messenger · " + id, href: root + "messenger?chat=" + value };
  if (channel === "WHATSAPP")
    return {
      name: "WhatsApp",
      label: "WhatsApp · " + id.slice(-8).toUpperCase(),
      href: root + "whatsapp?chat=" + value,
    };
  const label = "WEB-" + id.slice(4, 14).toUpperCase();
  return { name: "Web", label, href: root + "web?chat=" + value };
}
export function proofLink(p: Source & { messageId: string; attachmentId: string }) {
  return p.channel === "MESSENGER"
    ? "/api/admin/social/messenger/attachments/" +
        [p.conversationId, p.messageId, p.attachmentId].map(encodeURIComponent).join("/")
    : "/api/admin/messages/" + encodeURIComponent(p.messageId) + "/media";
}

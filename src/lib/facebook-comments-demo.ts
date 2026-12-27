export type FacebookDemoPost = {
  id: string;
  title: string;
  text: string;
  category: "projector" | "audio" | "lighting";
  headline: string;
  caption: string;
};

export type FacebookDemoComment = {
  id: string;
  author: string;
  initials: string;
  color: string;
  text: string;
  time: string;
  postId: string;
  reply?: string;
};

// Fictional content for the local preview. Never imported from customer conversations.
export const facebookDemoPosts: FacebookDemoPost[] = [
  { id: "projector", title: "Proyector para tu cine en casa", category: "projector", headline: "Tu sala.\nTu propio cine.", caption: "TECNOLOGÍA PARA DISFRUTAR", text: "Una nueva forma de disfrutar tus películas y series favoritas. Conoce nuestros proyectores y consulta las opciones disponibles. 📽️\n\nEscríbenos en los comentarios. Te ayudamos a elegir." },
  { id: "audio", title: "Parlantes para cada ocasión", category: "audio", headline: "Que suene\nel buen momento.", caption: "DALE VOLUMEN A TU DÍA", text: "Música para acompañar tus mejores momentos. Consulta nuestros modelos de parlantes y opciones de compra al por mayor. 🎶" },
  { id: "lighting", title: "Ilumina tus espacios", category: "lighting", headline: "Pequeños detalles.\nGrandes espacios.", caption: "IDEAS PARA TU HOGAR", text: "Dale un nuevo ambiente a tu hogar con nuestra línea de iluminación. 💡 Déjanos tu consulta y te orientamos." },
];

export const facebookDemoComments: FacebookDemoComment[] = [
  { id: "demo-1", author: "María Torres", initials: "MT", color: "peach", text: "Hola, ¿cuál es el precio del proyector? ¿Hacen envíos a Arequipa?", time: "10:42", postId: "projector" },
  { id: "demo-2", author: "Carlos Mendoza", initials: "CM", color: "blue", text: "¿Se puede conectar al celular? Me interesa para ver películas.", time: "10:35", postId: "projector" },
  { id: "demo-3", author: "Lucía Ramírez", initials: "LR", color: "purple", text: "Buenos días, ¿tienen precio por mayor de los parlantes?", time: "10:28", postId: "audio" },
  { id: "demo-4", author: "Jorge Castillo", initials: "JC", color: "green", text: "¿Dónde puedo ver los modelos de iluminación disponibles?", time: "10:16", postId: "lighting" },
  { id: "demo-5", author: "Ana Salazar", initials: "AS", color: "rose", text: "¿Qué incluye el proyector y cómo se instala?", time: "09:54", postId: "projector" },
  { id: "demo-6", author: "Diego Flores", initials: "DF", color: "blue", text: "¿Me pueden ayudar a elegir un parlante?", time: "09:40", postId: "audio", reply: "¡Hola, Diego! Claro. Cuéntanos para qué espacio lo necesitas y te ayudamos a encontrar una opción." },
  { id: "demo-7", author: "Valeria Rojas", initials: "VR", color: "purple", text: "¿Qué tipos de luz tienen?", time: "09:22", postId: "lighting", reply: "¡Hola, Valeria! Cuéntanos qué ambiente quieres iluminar para orientarte con los modelos." },
];

export type DemoReply = { id: string; text: string; createdAt: string };
export type FacebookDemoState = {
  replies: Record<string, DemoReply[]>;
  resolved: Record<string, boolean>;
  drafts: Record<string, string>;
};
export const initialFacebookDemoState: FacebookDemoState = { replies: {}, resolved: {}, drafts: {} };
const ids = new Set(facebookDemoComments.map(comment => comment.id));

export function parseFacebookDemoState(value: string | null): FacebookDemoState {
  if (!value) return initialFacebookDemoState;
  try {
    const input = JSON.parse(value);
    if (!input || typeof input !== "object" || Array.isArray(input)) return initialFacebookDemoState;
    const result: FacebookDemoState = { replies: {}, resolved: {}, drafts: {} };
    for (const id of ids) {
      if (typeof input.resolved?.[id] === "boolean") result.resolved[id] = input.resolved[id];
      if (typeof input.drafts?.[id] === "string") result.drafts[id] = input.drafts[id].slice(0, 2000);
      if (Array.isArray(input.replies?.[id])) result.replies[id] = input.replies[id].filter((reply: DemoReply) =>
        reply && typeof reply.id === "string" && typeof reply.text === "string" && reply.text.trim() &&
        typeof reply.createdAt === "string" && Number.isFinite(Date.parse(reply.createdAt)),
      ).slice(-100).map((reply: DemoReply) => ({ id: reply.id.slice(0, 100), text: reply.text.slice(0, 2000), createdAt: reply.createdAt }));
    }
    return result;
  } catch { return initialFacebookDemoState; }
}

export function isDemoResolved(comment: FacebookDemoComment, state: FacebookDemoState) {
  return state.resolved[comment.id] ?? Boolean(comment.reply);
}

export function addFacebookDemoReply(state: FacebookDemoState, commentId: string, reply: DemoReply): FacebookDemoState {
  if (!ids.has(commentId) || !reply.text.trim() || reply.text.trim().length > 2000) return state;
  if (state.replies[commentId]?.some(item => item.id === reply.id)) return state;
  return { ...state,
    replies: { ...state.replies, [commentId]: [...(state.replies[commentId] ?? []), { ...reply, text: reply.text.trim() }].slice(-100) },
    resolved: { ...state.resolved, [commentId]: true },
    drafts: { ...state.drafts, [commentId]: "" },
  };
}

export function filterFacebookDemoComments(state: FacebookDemoState, filter: "all" | "pending" | "resolved", search: string, postId: string) {
  const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const query = normalize(search.trim());
  return facebookDemoComments.filter(comment => {
    const resolved = isDemoResolved(comment, state);
    const post = facebookDemoPosts.find(post => post.id === comment.postId)!;
    return (filter === "all" || (filter === "resolved" ? resolved : !resolved)) &&
      (postId === "all" || comment.postId === postId) && normalize(`${comment.author} ${comment.text} ${post.title}`).includes(query);
  });
}

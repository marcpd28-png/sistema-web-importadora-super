// Read-only Graph API audit, 4 Dec 2026. This is a dated observation, not a live health check.
export const facebookCommentsPermissionAudit = {
  checkedAt: "2026-12-04T20:41:32.639Z",
  pageName: "Importaciones super",
  tokenValid: true,
  permissions: [
    { name: "pages_read_engagement", label: "Leer publicaciones de la página", granted: true },
    { name: "pages_read_user_content", label: "Leer comentarios de usuarios", granted: false },
    { name: "pages_manage_engagement", label: "Publicar respuestas como página", granted: false },
    { name: "pages_manage_metadata", label: "Administrar suscripciones", granted: true },
    { name: "pages_show_list", label: "Acceder a la página vinculada", granted: true },
  ],
  pageFeedSubscribed: true,
  appFeedSubscribed: false,
  commentsReadable: false,
} as const;

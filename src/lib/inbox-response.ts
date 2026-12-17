export async function readInboxResponse(response: Response) {
  if (response.redirected || response.status === 401 || response.status === 403) {
    throw Object.assign(new Error("Tu sesión no permite acceder a esta bandeja. Vuelve a iniciar sesión."), { status: 403 });
  }
  if (!response.headers.get("content-type")?.includes("application/json")) throw new Error(response.status >= 500 ? "Messenger tardó demasiado en responder. Vuelve a actualizar la bandeja." : "La bandeja recibió una respuesta no válida. Actualiza la página.");
  try { return await response.json(); }
  catch { throw new Error("La bandeja recibió una respuesta incompleta. Vuelve a actualizarla."); }
}

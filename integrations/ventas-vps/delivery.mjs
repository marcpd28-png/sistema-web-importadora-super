export const groupName = "💲*Ventas* tienda virtual 🦁";
const normalized = value => value?.normalize("NFC").replaceAll("\uFE0F", "").trim();

export function destination(groups, pin) {
  const matches = Object.values(groups).filter(g => normalized(g.subject) === groupName &&
    /^[0-9-]+@g\.us$/.test(g.id) && !g.isCommunity && !g.isCommunityAnnounce);
  if (matches.length !== 1 || (pin && matches[0].id !== pin)) return null;
  return matches[0].id;
}

// Only a positive server ack for our message counts. Never retry an ambiguous send.
export async function accepted(socket, jid, message, id, timeout = 55000) {
  let finish;
  const ack = new Promise(resolve => { finish = resolve; });
  function check(node) {
    if (node.attrs?.id === id && node.attrs.class === "message")
      finish(!node.attrs.error && !node.content?.some?.(part => part.tag === "error"));
  }
  socket.ws.on("CB:ack,class:message", check);
  let timer;
  try {
    const sent = async () => {
      const result = await socket.sendMessage(jid, message, {messageId:id});
      return result?.key?.id === id && result.key.remoteJid === jid && await ack;
    };
    return await Promise.race([sent(), new Promise(resolve => { timer=setTimeout(()=>resolve(false),timeout); })]);
  } finally {
    clearTimeout(timer);
    socket.ws.off("CB:ack,class:message",check);
  }
}

export function journal(db) {
  db.exec("PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS dispatch (id TEXT PRIMARY KEY, state TEXT, modified INTEGER)");
  const read = id => db.prepare("SELECT state FROM dispatch WHERE id=?").get(id)?.state;
  const update = (id,state) => db.prepare("UPDATE dispatch SET state=?,modified=? WHERE id=?").run(state,Date.now(),id);
  async function deliver(id, files, send) {
    if (files.length !== 2 || !files[0].document || !files[1].document && !files[1].image) throw Error("incomplete");
    const inserted = db.prepare("INSERT OR IGNORE INTO dispatch VALUES(?,?,?)").run(id,"sending_pdf",Date.now());
    if (!inserted.changes) return read(id);
    try {
      if (!await send(files[0])) return read(id);
      update(id,"sending_proof");
      if (await send(files[1])) update(id,"sent");
    } catch { /* status records the uncertain step, including a crash between acknowledgements */ }
    return read(id);
  }
  return {read,deliver};
}

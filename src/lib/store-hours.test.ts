import assert from "node:assert/strict";
import test from "node:test";
import { POST } from "../app/api/shop-assistant/route";
import { rockyInformationReply } from "./rocky-engine";

test("la bienvenida, la ubicación y el horario incluyen los dos tramos de atención", () => {
  for (const reply of [
    rockyInformationReply("Hola", true),
    rockyInformationReply("¿Dónde están?"),
    rockyInformationReply("¿Cuál es su horario?"),
    rockyInformationReply("¿A qué hora cierran los sábados?"),
  ]) {
    assert.match(reply, /lunes a sábado de 8:00 a\. m\. a 7:00 p\. m\. y los domingos de 8:00 a\. m\. a 8:00 p\. m\./i);
    assert.doesNotMatch(reply, /p\. m\.\./);
  }
});

test("el asistente aclara el domingo aunque el mensaje anterior omita ese día", async () => {
  const recentMessages = [{ role: "assistant", text: "Nuestro horario es de lunes a sábado, de 8:00 a. m. a 7:00 p. m." }];
  for (const message of ["Se abre los domingo también a qué hora", "¿Atienden los domingos?", "¿Y el domingo?"]) {
    const response = await POST(new Request("http://localhost/api/shop-assistant", {
      method: "POST", body: JSON.stringify({ message, recentMessages }),
    }));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).text, "Los domingos atendemos de 8:00 a. m. a 8:00 p. m. De lunes a sábado atendemos de 8:00 a. m. a 7:00 p. m.");
  }
  assert.match(rockyInformationReply("¿Hacen envíos los domingos?"), /Shalom/);
});

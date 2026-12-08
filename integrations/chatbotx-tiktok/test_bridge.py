import importlib.util
import os
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch


SPEC = importlib.util.spec_from_file_location("tiktok_bridge", os.path.join(os.path.dirname(__file__), "bridge.py"))
bridge_module = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
sys.modules[SPEC.name] = bridge_module
SPEC.loader.exec_module(bridge_module)


class ImageTransportTests(unittest.TestCase):
    def test_private_image_is_read_with_a_byte_limit(self):
        response = MagicMock()
        response.status = 200
        response.headers = {"Content-Type": "image/jpeg"}
        response.read.return_value = b"12345"
        with patch.object(bridge_module.urllib.request, "build_opener") as opener:
            opener.return_value.open.return_value.__enter__.return_value = response
            with self.assertRaises(bridge_module.BridgeError):
                bridge_module.UrllibTransport().request("GET", "http://filesystem:9000/test", max_bytes=4)
            response.read.assert_called_once_with(5)
            response.read.return_value = b"1234"
            result = bridge_module.UrllibTransport().request("GET", "http://filesystem:9000/test", max_bytes=4)
            self.assertEqual(result.body, b"1234")


class FakeChatbot:
    def __init__(self):
        self.messages = [
            {"id": "m1", "sourceId": "source-1", "contactInboxId": "contact-1", "senderType": "contact", "messageType": "incoming", "text": "Hola", "createdAt": "2026-11-05T12:00:00Z", "attachments": []},
            {"id": "m2", "sourceId": "source-2", "contactInboxId": "contact-1", "senderType": "contact", "messageType": "incoming", "text": "Busco cargadores", "createdAt": "2026-11-05T12:00:01Z", "attachments": []},
        ]
        self.sent = []
        self.uploaded = []
        self.handoffs = []
        self.resumptions = []
        self.bot_enabled = True
        self.channel = bridge_module.CHANNEL
        self.list_message_calls = 0
        self.image_data_url = None

    def list_conversations(self):
        incoming = [message.get("createdAt") for message in self.messages if message.get("senderType") == "contact" and message.get("messageType") == "incoming"]
        marker = max((value for value in incoming if isinstance(value, str)), default=None)
        return [{"id": "123", "botEnabled": self.bot_enabled, "contactInboxes": [{"id": "contact-1", "inboxId": "inbox-1", "channel": self.channel, "lastIncomingMessageAt": marker}]}]

    def list_messages(self, _conversation_id):
        self.list_message_calls += 1
        return list(self.messages)

    def send_text(self, conversation_id, inbox_id, text, key):
        self.sent.append(("text", conversation_id, inbox_id, text, key))

    def send_media(self, conversation_id, inbox_id, media_id, key):
        self.sent.append(("media", conversation_id, inbox_id, media_id, key))

    def upload_public_file(self, url, _name, _mime):
        self.uploaded.append(url)
        return "media-" + url.rsplit("/", 1)[-1]

    def disable_bot(self, conversation_id, key):
        self.handoffs.append((conversation_id, key))
        self.bot_enabled = False

    def enable_bot(self, conversation_id, key):
        self.resumptions.append((conversation_id, key))
        self.bot_enabled = True

    def download_image_attachment(self, attachment):
        return self.image_data_url if attachment.get("id") == "image-1" else None


class FakeSuperBot:
    def __init__(self, reply):
        self.reply_value = reply
        self.calls = []
        self.responses = []

    def reply(self, payload):
        self.calls.append(payload)
        if self.responses:
            return self.responses.pop(0)
        return 200, {}, {"reply": self.reply_value}


class RecordingTransport:
    def __init__(self):
        self.urls = []

    def request(self, _method, url, _headers=None, _body=None, _timeout=30):
        self.urls.append(url)
        return bridge_module.HttpResponse(200, {}, b'{"data": [], "nextCursor": null}')


class BridgeTests(unittest.TestCase):
    def setUp(self):
        # 2026-11-05T12:00:01Z, immediately after the fixture's last turn.
        self.clock = [1793880001.0]
        self.temp = tempfile.TemporaryDirectory()
        self.chatbot = FakeChatbot()
        self.superbot = FakeSuperBot({"text": "Estas son las opciones", "products": []})
        self.config = bridge_module.Config(True, os.path.join(self.temp.name, "bridge.db"), "https://chatbot.test/api", "token", "https://store.test/reply", "key", "x" * 32, silence_seconds=3)
        self.bridge = bridge_module.Bridge(self.config, self.chatbot, self.superbot, now=lambda: self.clock[0])

    def tearDown(self):
        self.bridge.close()
        self.temp.cleanup()

    def test_history_orders_all_pages_before_limiting_and_excludes_other_turns(self):
        base = self.chatbot.messages[0]
        count = bridge_module.MAX_HISTORY + 4
        def turn(i, text, **extra):
            return {**base, "id": str(i), "sourceId": "src-" + str(i), "text": text,
                    "createdAt": f"2026-11-05T12:00:{i // 2:02d}Z", **extra}
        self.chatbot.messages = [turn(i, str(i)) for i in reversed(range(count))]
        self.chatbot.messages.extend([
            turn(count, "¿Deseas que te envíe el catálogo completo en PDF?", senderType="api"),
            turn(count + 1, "Sí por favor"), turn(count + 2, "futuro"),
            turn(count, "otra bandeja", contactInboxId="otra"), turn(count, "eliminado", deletedAt="hoy"),
        ])
        before = bridge_module._message_time(self.chatbot.messages[count + 1]["createdAt"], 0)
        history = self.bridge._history("123", "contact-1", {"src-" + str(count + 1)}, before=before)
        self.assertEqual(len(history), bridge_module.MAX_HISTORY)
        self.assertEqual([m["text"] for m in history[:-1]], [str(i) for i in range(count - bridge_module.MAX_HISTORY + 1, count)])
        self.assertEqual(history[-1], {"role": "assistant", "text": "¿Deseas que te envíe el catálogo completo en PDF?"})

    def test_active_conversation_feed_excludes_paused_human_handoffs(self):
        transport = RecordingTransport()
        api = bridge_module.ChatbotXApi("https://chatbot.test/api", "token", transport=transport)

        self.assertEqual(api.list_conversations(), [])
        self.assertIn("channel=tiktok", transport.urls[0])
        self.assertIn("botEnabled=true", transport.urls[0])

    def test_batches_customer_messages_once_and_preserves_first_contact(self):
        self.bridge.poll_once()
        self.assertEqual(self.superbot.calls, [])
        self.clock[0] += 4
        self.bridge.process_due()
        self.assertEqual(len(self.superbot.calls), 1)
        payload = self.superbot.calls[0]
        self.assertEqual(payload["channel"], "tiktok")
        self.assertEqual(payload["message"], "Hola\nBusco cargadores")
        self.assertTrue(payload["isFirstContact"])
        self.assertEqual([row[0] for row in self.chatbot.sent], ["text"])
        self.bridge.process_due()
        self.assertEqual(len(self.superbot.calls), 1, "la entrega repetida no debe llamar al modelo")

    def test_typing_lease_defers_model_call_then_expires(self):
        self.bridge.poll_once()
        self.bridge.set_typing("123", True, 8)
        self.clock[0] += 4
        self.bridge.process_due()
        self.assertEqual(self.superbot.calls, [])
        self.clock[0] += 8
        self.bridge.process_due()
        self.assertEqual(len(self.superbot.calls), 1)

    def test_visual_reply_preserves_verified_catalog_text_after_photos(self):
        self.superbot.reply_value = {
            "text": "Texto de catálogo que no debe repetirse debajo de fotos.",
            "products": [
                {"code": "A1", "telegramImageUrl": "/api/telegram/product-image/A1"},
                {"code": "A2", "telegramImageUrl": "/api/telegram/product-image/A2"},
            ],
        }
        self.bridge.poll_once()
        self.clock[0] += 4
        self.bridge.process_due()
        self.assertEqual([row[0] for row in self.chatbot.sent], ["media", "media", "text"])
        self.assertEqual(self.chatbot.sent[-1][3], "Texto de catálogo que no debe repetirse debajo de fotos.")
        self.assertEqual(self.chatbot.uploaded, [
            "https://tiendavirtualsuper.com/api/telegram/product-image/A1",
            "https://tiendavirtualsuper.com/api/telegram/product-image/A2",
        ])

    def test_first_contact_prelude_is_sent_before_product_media(self):
        self.superbot.reply_value = {
            "prelude": "👋 Bienvenido a IMPORTACIONES SUPER.\n\n📚 Catálogos actualizados.",
            "text": "Estas son las opciones disponibles.",
            "products": [{"code": "A1", "telegramImageUrl": "/api/telegram/product-image/A1"}],
        }
        self.bridge.poll_once()
        self.clock[0] += 4
        self.bridge.process_due()

        self.assertEqual([row[0] for row in self.chatbot.sent], ["text", "media", "text"])
        self.assertEqual(self.chatbot.sent[0][3], "👋 Bienvenido a IMPORTACIONES SUPER.\n\n📚 Catálogos actualizados.")
        self.assertEqual(self.chatbot.sent[-1][3], "Estas son las opciones disponibles.")

    def test_context_reset_omits_the_previous_transcript(self):
        cutoff = bridge_module._message_time(self.chatbot.messages[-1]["createdAt"], 0) + 1
        self.bridge.db.execute(
            "INSERT INTO bridge_state(key,value) VALUES (?,?)",
            ("context_reset_after:123", str(cutoff)),
        )
        self.bridge.db.commit()

        self.assertEqual(self.bridge._history("123", "contact-1", set()), [])

    def test_catalog_welcome_sends_verified_video_before_clear_store_text(self):
        video_url = "https://tiendavirtualsuper.com/uploads/communications/recorrido-tienda-virtual-importaciones-super-messenger-v2.mp4"
        self.superbot.reply_value = {
            "text": "👋 ¡Hola! Bienvenido.\n\n🎬 Te comparto un video corto.\n\n🛍️ Tienda virtual:\n👉 https://tiendavirtualsuper.com/",
            "products": [],
            "videos": [{
                "deliveryKey": "catalog-walkthrough",
                "filename": "recorrido-tienda-virtual-importaciones-super-messenger-v2.mp4",
                "mimeType": "video/mp4",
                "sizeBytes": 4_000_000,
                "url": video_url,
            }],
            "quickActions": [{"label": "🛍️ Ver tienda virtual", "href": "https://tiendavirtualsuper.com/"}],
        }
        self.bridge.poll_once()
        self.clock[0] += 4
        self.bridge.process_due()
        self.assertEqual([row[0] for row in self.chatbot.sent], ["media", "text"])
        self.assertEqual(self.chatbot.uploaded, [video_url])
        self.assertIn("🎬 Te comparto un video corto.", self.chatbot.sent[-1][3])
        self.assertIn("🛍️ Tienda virtual:", self.chatbot.sent[-1][3])

    def test_newer_turn_waits_for_silence_and_is_not_lost_with_the_older_turn(self):
        self.chatbot.messages = [
            {"id": "old", "sourceId": "old", "contactInboxId": "contact-1", "senderType": "contact", "messageType": "incoming", "text": "Primero", "createdAt": self.clock[0] - 4, "attachments": []},
            {"id": "new", "sourceId": "new", "contactInboxId": "contact-1", "senderType": "contact", "messageType": "incoming", "text": "Luego", "createdAt": self.clock[0] - 1, "attachments": []},
        ]
        self.bridge.poll_once()
        self.assertEqual(self.superbot.calls, [], "un turno reciente debe retrasar todo el grupo")
        self.clock[0] += 3
        self.bridge.process_due()
        self.assertEqual(len(self.superbot.calls), 1)
        self.assertEqual(self.superbot.calls[0]["message"], "Primero\nLuego")
        states = self.bridge.db.execute("SELECT message_id,state FROM inbound_events ORDER BY created").fetchall()
        self.assertEqual(states, [("old", "delivered"), ("new", "delivered")])

    def test_retry_respects_retry_after_and_reuses_the_same_event_id(self):
        self.superbot.responses = [
            (503, {"Retry-After": "10"}, {"error": "temporal"}),
            (200, {}, {"reply": {"text": "Listo", "products": []}}),
        ]
        self.bridge.poll_once()
        self.clock[0] += 4
        self.bridge.process_due()
        self.assertEqual(len(self.superbot.calls), 1)
        first_event = self.superbot.calls[0]["eventId"]
        self.clock[0] += 9
        self.bridge.process_due()
        self.assertEqual(len(self.superbot.calls), 1, "no se debe ignorar Retry-After")
        self.clock[0] += 1
        self.bridge.process_due()
        self.assertEqual(len(self.superbot.calls), 2)
        self.assertEqual(self.superbot.calls[1]["eventId"], first_event)

    def test_durable_handoff_pauses_queued_work_but_typing_leases_do_not(self):
        self.bridge.poll_once()
        self.chatbot.bot_enabled = False
        self.bridge.poll_once()
        self.clock[0] += 10
        self.bridge.process_due()
        self.assertEqual(self.superbot.calls, [])
        states = self.bridge.db.execute("SELECT DISTINCT state FROM inbound_events").fetchall()
        self.assertEqual(states, [("paused",)])

    def test_customer_returning_after_a_day_reactivates_the_bot_and_keeps_history(self):
        self.bridge.poll_once()
        self.clock[0] += 4
        self.bridge.process_due()
        self.chatbot.bot_enabled = False
        self.chatbot.messages.append({
            "id": "tomorrow", "sourceId": "tomorrow", "contactInboxId": "contact-1", "senderType": "contact",
            "messageType": "incoming", "text": "Hola", "createdAt": "2026-11-06T12:00:02Z", "attachments": [],
        })
        self.clock[0] += bridge_module.REACTIVATE_AFTER_IDLE_SECONDS + 1
        self.bridge.poll_once()
        self.clock[0] += 4
        self.bridge.process_due()
        self.assertEqual(len(self.chatbot.resumptions), 1)
        self.assertEqual(self.superbot.calls[-1]["message"], "Hola")
        self.assertIn("Busco cargadores", [item["text"] for item in self.superbot.calls[-1]["recentMessages"]])

    def test_unresolved_reply_acknowledges_then_pauses_the_provider(self):
        self.superbot.reply_value = {
            "text": "",
            "products": [],
            "meta": {"requiresAdvisor": True},
        }
        self.bridge.poll_once()
        self.clock[0] += 4
        self.bridge.process_due()

        self.assertEqual([row[0] for row in self.chatbot.sent], ["text"])
        self.assertIn("Un asesor continuará", self.chatbot.sent[0][3])
        self.assertEqual(len(self.chatbot.handoffs), 1)
        self.assertFalse(self.chatbot.bot_enabled)
        self.assertEqual(self.bridge.db.execute("SELECT state FROM batches").fetchone()[0], "paused")

    def test_acknowledged_handoff_sends_the_store_message_before_pausing(self):
        self.superbot.reply_value = {
            "text": "👤 Recibí tu consulta. Un asesor continuará la atención contigo en breve.",
            "products": [],
            "meta": {"handoffAfterReply": True},
        }
        self.bridge.poll_once()
        self.clock[0] += 4
        self.bridge.process_due()

        self.assertEqual([row[0] for row in self.chatbot.sent], ["text"])
        self.assertIn("Recibí tu consulta", self.chatbot.sent[0][3])
        self.assertEqual(len(self.chatbot.handoffs), 1)
        self.assertEqual(self.bridge.db.execute("SELECT state FROM batches").fetchone()[0], "paused")

    def test_upstream_failures_get_a_visible_adviser_acknowledgement_after_bounded_retries(self):
        self.superbot.responses = [
            (503, {"Retry-After": "1"}, {"error": "temporal"}),
            (503, {"Retry-After": "1"}, {"error": "temporal"}),
            (503, {"Retry-After": "1"}, {"error": "temporal"}),
        ]
        self.bridge.poll_once()
        self.clock[0] += 4
        self.bridge.process_due()
        self.clock[0] += 1
        self.bridge.process_due()
        self.clock[0] += 1
        self.bridge.process_due()

        self.assertEqual(len(self.superbot.calls), 3)
        self.assertEqual([row[0] for row in self.chatbot.sent], ["text"])
        self.assertIn("Recibimos tu mensaje", self.chatbot.sent[0][3])
        self.assertEqual(len(self.chatbot.handoffs), 1)
        self.assertEqual(self.bridge.db.execute("SELECT state FROM batches").fetchone()[0], "paused")

    def test_invalid_catalog_bundle_never_delivers_only_the_small_parts(self):
        self.superbot.reply_value = {
            "text": "Aquí está tu catálogo.",
            "products": [],
            "documents": [
                {"url": "https://tiendavirtualsuper.com/uploads/catalogs/parte-1.pdf", "sizeBytes": 1024},
                {"url": "https://tiendavirtualsuper.com/uploads/catalogs/parte-2.pdf", "sizeBytes": bridge_module.MAX_MEDIA_BYTES + 1},
            ],
        }
        self.bridge.poll_once()
        self.clock[0] += 4
        self.bridge.process_due()
        self.assertEqual([row[0] for row in self.chatbot.sent], ["text"])
        self.assertIn("límite de archivo de TikTok", self.chatbot.sent[-1][3])

    def test_store_quick_action_is_rendered_as_a_clickable_link(self):
        self.superbot.reply_value = {
            "text": "Puedes revisar el catálogo completo y actualizado en nuestra tienda virtual.",
            "products": [],
            "quickActions": [
                {"label": "Ver tienda virtual", "href": "https://tiendavirtualsuper.com/", "accent": True},
            ],
        }
        self.bridge.poll_once()
        self.clock[0] += 4
        self.bridge.process_due()
        self.assertEqual([row[0] for row in self.chatbot.sent], ["text"])
        self.assertEqual(
            self.chatbot.sent[-1][3],
            "Puedes revisar el catálogo completo y actualizado en nuestra tienda virtual.\n"
            "Ver tienda virtual: https://tiendavirtualsuper.com/",
        )

    def test_disabled_bridge_observes_without_enqueuing_or_sending(self):
        config = bridge_module.Config(False, os.path.join(self.temp.name, "disabled.db"), "https://chatbot.test/api", "token", "", "", "x" * 32, silence_seconds=3)
        disabled = bridge_module.Bridge(config, self.chatbot, self.superbot, now=lambda: self.clock[0])
        try:
            # poll_once deliberately requires no credentials while disabled.
            disabled.poll_once()
            self.clock[0] += 10
            disabled.process_due()
            self.assertEqual(self.superbot.calls, [])
        finally:
            disabled.close()

    def test_enabling_after_standby_only_queues_new_customer_turns(self):
        path = os.path.join(self.temp.name, "activation-guard.db")
        standby_config = bridge_module.Config(False, path, "https://chatbot.test/api", "token", "", "", "x" * 32, silence_seconds=3)
        standby = bridge_module.Bridge(standby_config, self.chatbot, self.superbot, now=lambda: self.clock[0])
        try:
            standby.poll_once()
        finally:
            standby.close()

        live_config = bridge_module.Config(True, path, "https://chatbot.test/api", "token", "https://store.test/reply", "key", "x" * 32, silence_seconds=3)
        live = bridge_module.Bridge(live_config, self.chatbot, self.superbot, now=lambda: self.clock[0])
        try:
            self.chatbot.messages.append({
                "id": "m3", "sourceId": "source-3", "contactInboxId": "contact-1", "senderType": "contact", "messageType": "incoming",
                "text": "Mensaje nuevo", "createdAt": "2026-11-05T12:00:02Z", "attachments": [],
            })
            live.poll_once()
            states = dict(live.db.execute("SELECT message_id,state FROM inbound_events").fetchall())
            self.assertEqual(states["source-1"], "observed")
            self.assertEqual(states["source-2"], "observed")
            self.assertEqual(states["source-3"], "queued")
        finally:
            live.close()

    def test_messenger_instance_uses_its_own_event_scope(self):
        original_channel = bridge_module.CHANNEL
        bridge_module.CHANNEL = "messenger"
        self.chatbot.channel = "messenger"
        try:
            self.bridge.poll_once()
            self.clock[0] += 4
            self.bridge.process_due()
            self.assertEqual(self.superbot.calls[0]["channel"], "messenger")
            self.assertTrue(self.superbot.calls[0]["eventId"].startswith("messenger:123:"))
            self.assertEqual([row[0] for row in self.chatbot.sent], ["text"])
        finally:
            bridge_module.CHANNEL = original_channel

    def test_attachment_only_message_preserves_empty_customer_text(self):
        self.chatbot.messages = [{
            "id": "image-only", "sourceId": "image-only", "contactInboxId": "contact-1",
            "senderType": "contact", "messageType": "incoming", "text": "",
            "createdAt": "2026-11-05T12:00:00Z", "attachments": [{"id": "attachment-1"}],
        }]
        self.bridge.poll_once()
        self.clock[0] += 4
        self.bridge.process_due()
        payload = self.superbot.calls[0]
        self.assertEqual(payload["message"], "")
        self.assertTrue(payload["hasAttachments"])
        self.assertEqual(payload["attachmentCount"], 1)

    def test_private_customer_image_reaches_super_bot_without_being_persisted(self):
        self.chatbot.messages = [{
            "id": "image-message", "sourceId": "image-message", "contactInboxId": "contact-1",
            "senderType": "contact", "messageType": "incoming", "text": "",
            "createdAt": "2026-11-05T12:00:00Z", "attachments": [{"id": "image-1"}],
        }]
        self.chatbot.image_data_url = "data:image/jpeg;base64,/9j/"
        self.bridge.poll_once()
        self.clock[0] += 4
        self.bridge.process_due()
        payload = self.superbot.calls[0]
        self.assertEqual(payload["imageDataUrl"], self.chatbot.image_data_url)
        serialized = self.bridge.db.execute("SELECT payload FROM batches").fetchone()[0]
        self.assertNotIn(self.chatbot.image_data_url, serialized)
        self.assertIn("image-message", serialized)

    def test_unchanged_conversation_does_not_reload_its_message_history(self):
        self.bridge.poll_once()
        self.assertEqual(self.chatbot.list_message_calls, 1)
        self.bridge.poll_once()
        self.assertEqual(self.chatbot.list_message_calls, 1)

        self.chatbot.messages.append({
            "id": "m3", "sourceId": "source-3", "contactInboxId": "contact-1",
            "senderType": "contact", "messageType": "incoming", "text": "Uno más",
            "createdAt": "2026-11-05T12:00:05Z", "attachments": [],
        })
        self.bridge.poll_once()
        self.assertEqual(self.chatbot.list_message_calls, 2)

    def test_one_time_first_contact_override_preserves_history_and_marks_only_the_next_turn(self):
        self.bridge.poll_once()
        self.clock[0] += 4
        self.bridge.process_due()
        self.bridge.db.execute("INSERT INTO bridge_state(key,value) VALUES (?,?)", ("force_first_contact:123", "true"))
        self.bridge.db.commit()
        self.chatbot.messages.append({
            "id": "fresh", "sourceId": "fresh", "contactInboxId": "contact-1",
            "senderType": "contact", "messageType": "incoming", "text": "Catálogo",
            "createdAt": "2026-11-05T12:00:05Z", "attachments": [],
        })
        self.bridge.poll_once()
        self.assertEqual(self.bridge.db.execute("SELECT first_contact FROM inbound_events WHERE message_id='fresh'").fetchone()[0], 1)
        self.assertIsNone(self.bridge.db.execute("SELECT 1 FROM bridge_state WHERE key='force_first_contact:123'").fetchone())


if __name__ == "__main__":
    unittest.main()

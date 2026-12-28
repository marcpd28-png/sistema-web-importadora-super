BEGIN;

UPDATE "ChatMessage" m
SET status = 'deleted'
FROM "ShopAssistantLog" contact
WHERE contact.intent = 'web-contact' AND m.id = 'shop:' || contact.id || ':0'
  AND m.direction = 'INBOUND' AND m."senderType" = 'CUSTOMER'
  AND m.content = 'Compartí mis datos de contacto.'
  AND m.status IS DISTINCT FROM 'deleted'
  AND EXISTS (
    SELECT 1 FROM "ShopAssistantLog" transfer
    WHERE transfer."sessionId" = contact."sessionId" AND starts_with(transfer.id, 'messenger-')
  );

UPDATE "Conversation" c
SET "unreadCount" = 0
WHERE c.channel = 'WEB' AND c."unreadCount" > 0
  AND EXISTS (
    SELECT 1 FROM "ChatMessage" m
    JOIN "ShopAssistantLog" contact ON m.id = 'shop:' || contact.id || ':0'
    WHERE m."conversationId" = c.id AND contact.intent = 'web-contact'
      AND m.content = 'Compartí mis datos de contacto.' AND m.status = 'deleted'
      AND EXISTS (
        SELECT 1 FROM "ShopAssistantLog" transfer
        WHERE transfer."sessionId" = contact."sessionId" AND starts_with(transfer.id, 'messenger-')
      )
  )
  AND NOT EXISTS (
    SELECT 1 FROM "ChatMessage" m
    WHERE m."conversationId" = c.id AND m.direction = 'INBOUND'
      AND m."senderType" = 'CUSTOMER' AND m.status IS DISTINCT FROM 'deleted'
  );

COMMIT;

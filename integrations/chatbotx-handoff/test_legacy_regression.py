"""Existing transport coverage adapted to the active version's card text behavior."""
import os
os.environ['CHATBOTX_BRIDGE_CHANNEL']='tiktok'
import unittest
import legacy_fixtures as fixtures

def get_conversation(self,cid):
    return {'id':cid,'botEnabled':self.bot_enabled,'contactInboxes':[{'id':'contact-1','inboxId':'inbox-1','channel':'tiktok'}]}
fixtures.FakeChatbot.get_conversation=get_conversation

class RegressionTests(fixtures.BridgeTests):
    def test_visual_reply_sends_photos_then_a_single_short_closing_question(self):
        # Active Messenger code deliberately preserves verified text below images.
        self.superbot.reply_value={'text':'Texto verificado del producto.','products':[
            {'code':'A1','telegramImageUrl':'/api/telegram/product-image/A1'},
            {'code':'A2','telegramImageUrl':'/api/telegram/product-image/A2'}]}
        self.bridge.poll_once();self.clock[0]+=4;self.bridge.process_due()
        self.assertEqual([x[0] for x in self.chatbot.sent],['media','media','text'])
        self.assertEqual(self.chatbot.sent[-1][3],'Texto verificado del producto.')

if __name__=='__main__':unittest.main(verbosity=2)

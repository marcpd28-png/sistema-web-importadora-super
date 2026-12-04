import os
os.environ['CHATBOTX_BRIDGE_CHANNEL'] = 'messenger'
import unittest
from dataclasses import replace
import legacy_fixtures as fixtures
b = fixtures.bridge_module

class FakeChatbot(fixtures.FakeChatbot):
    def __init__(self):
        super().__init__()
        self.assigned_user = None
        self.assigned_team = None
        self.admin_reply = None
        self.archived = None
        self.assignments = []
        self.disable_calls = 0
        self.read_failure = False
        self.assign_failures = 0
        self.assign_applied_then_timeout = False
        self.pause_on_upload = False
        self.pause_after_send = False

    def get_conversation(self, _id):
        if self.read_failure:
            raise b.BridgeError('unavailable', 503, True)
        return {'id':'123','botEnabled':self.bot_enabled,'assignedUserId':self.assigned_user,
                'assignedInboxTeamId':self.assigned_team,'adminRepliedAt':self.admin_reply,
                'messages':([{'senderType':'user','messageType':'outgoing','createdAt':self.admin_reply}] if self.admin_reply else []),'additionalAttributes':{'superAutomationRevision':getattr(self,'revision',0)},'archivedAt':self.archived,'contactInboxes':[{'id':'contact-1','inboxId':'inbox-1','channel':b.CHANNEL}]}

    def list_conversations(self):
        return [self.get_conversation('123')] if self.bot_enabled else []

    def disable_bot(self, _id, _key):
        self.disable_calls += 1
        self.bot_enabled = False

    def assign_conversation(self, _id, target, key):
        if not target.startswith(('u_', 't_')) or not target[2:].isdigit():
            raise b.BridgeError('missing target',422)
        if self.assign_failures:
            self.assign_failures -= 1
            raise b.BridgeError('unavailable',503,True)
        self.assignments.append((target,key))
        if target.startswith('u_'): self.assigned_user=target[2:]
        else: self.assigned_team=target[2:]
        if self.assign_applied_then_timeout:
            self.assign_applied_then_timeout=False
            raise b.BridgeError('timeout after acceptance',503,True)

    def send_text(self,*args):
        super().send_text(*args)
        if self.pause_after_send:self.bot_enabled=False

    def upload_public_file(self,*args):
        value=super().upload_public_file(*args)
        if self.pause_on_upload:self.bot_enabled=False
        return value

class HandoffTests(unittest.TestCase):
    def setUp(self):
        self.fixture=fixtures.BridgeTests()
        self.fixture.setUp()
        self.fixture.bridge.close()
        self.clock=self.fixture.clock
        self.config=replace(self.fixture.config,handoff_assigned_id='t_100')
        self.chatbot=FakeChatbot()
        self.superbot=self.fixture.superbot
        self.bridge=b.Bridge(self.config,self.chatbot,self.superbot,now=lambda:self.clock[0])
    def tearDown(self):
        self.bridge.close()
        self.fixture.temp.cleanup()
    def enqueue(self):
        self.bridge.poll_once()
        self.clock[0]+=4
    def state(self):
        return self.bridge.db.execute('SELECT state FROM batches').fetchone()[0]
    def handoff_state(self):
        return self.bridge.db.execute('SELECT state FROM handoffs').fetchone()[0]
    def request_handoff(self):
        self.superbot.responses=[(200,{}, {'reply':{'text':'Revisión por asesor','products':[], 'meta':{'handoffAfterReply':True}}})]
        self.enqueue();self.bridge.process_due()

    def test_normal_reply_once(self):
        self.enqueue();self.bridge.process_due();self.bridge.process_due()
        self.assertEqual(len(self.chatbot.sent),1)
        self.assertEqual(len(self.superbot.calls),1)

    def test_pause_resume_revision_cancels_old_answer(self):
        original=self.superbot.reply
        def reply(payload):
            self.chatbot.revision=2
            return original(payload)
        self.superbot.reply=reply
        self.enqueue();self.bridge.process_due()
        self.assertEqual(self.chatbot.sent,[])
        self.assertEqual(self.state(),'paused')

    def test_api_reply_timestamp_is_not_mistaken_for_human_reply(self):
        original=self.chatbot.get_conversation
        def get(cid):
            value=original(cid);value['adminRepliedAt']=self.clock[0];value['messages']=[];return value
        self.chatbot.get_conversation=get
        self.enqueue();self.bridge.process_due()
        self.assertEqual(len(self.chatbot.sent),1)
    def test_paused_chat_filtered_out_cannot_send(self):
        self.enqueue();self.chatbot.bot_enabled=False
        self.bridge.poll_once()
        self.assertEqual(self.chatbot.sent,[])
        self.assertEqual(self.superbot.calls,[])
        self.assertEqual(self.state(),'paused')
    def test_pause_during_generation(self):
        original=self.superbot.reply
        def reply(payload):
            self.chatbot.bot_enabled=False
            return original(payload)
        self.superbot.reply=reply
        self.enqueue();self.bridge.process_due()
        self.assertEqual(self.chatbot.sent,[])
        self.assertEqual(self.state(),'paused')
    def test_assignment_during_generation(self):
        original=self.superbot.reply
        def reply(payload):
            self.chatbot.assigned_user='77'
            return original(payload)
        self.superbot.reply=reply
        self.enqueue();self.bridge.process_due()
        self.assertEqual(self.chatbot.sent,[])
    def test_human_reply_during_generation(self):
        original=self.superbot.reply
        def reply(payload):
            self.chatbot.admin_reply=self.clock[0]
            return original(payload)
        self.superbot.reply=reply
        self.enqueue();self.bridge.process_due()
        self.assertEqual(self.chatbot.sent,[])
    def test_pause_during_upload(self):
        self.superbot.reply_value={'text':'Opciones','products':[{'code':'A','telegramImageUrl':'/api/telegram/product-image/A'}]}
        self.chatbot.pause_on_upload=True
        self.enqueue();self.bridge.process_due()
        self.assertEqual(self.chatbot.sent,[])
    def test_pause_after_prelude_stops_remaining_parts(self):
        self.superbot.reply_value={'prelude':'Hola','text':'Opciones','products':[]}
        self.chatbot.pause_after_send=True
        self.enqueue();self.bridge.process_due()
        self.assertEqual(len(self.chatbot.sent),1)
        self.assertEqual(self.state(),'paused')
    def test_unknown_remote_state_never_sends(self):
        self.enqueue();self.chatbot.read_failure=True
        for _ in range(4):self.bridge.process_due();self.clock[0]+=20
        self.assertEqual(self.chatbot.sent,[])
        self.assertEqual(self.superbot.calls,[])
    def test_typing_does_not_create_handoff(self):
        self.enqueue();self.bridge.set_typing('123',True,8)
        for _ in range(3):self.bridge.process_due();self.clock[0]+=1
        self.assertEqual(self.chatbot.sent,[])
        self.assertEqual(self.chatbot.assignments,[])
        self.clock[0]+=10;self.bridge.process_due()
        self.assertEqual(len(self.chatbot.sent),1)
    def test_handoff_pauses_and_assigns_team(self):
        self.request_handoff()
        self.assertFalse(self.chatbot.bot_enabled)
        self.assertEqual(self.chatbot.assigned_team,'100')
        self.assertEqual(self.handoff_state(),'done')
        self.assertEqual(self.state(),'paused')
    def test_handoff_assigns_user(self):
        self.bridge.config=replace(self.config,handoff_assigned_id='u_88')
        self.request_handoff()
        self.assertEqual(self.chatbot.assigned_user,'88')
    def test_existing_assignee_is_preserved(self):
        self.enqueue()
        self.bridge.process_due()
        batch=self.bridge.db.execute('SELECT id FROM batches').fetchone()[0]
        self.chatbot.assigned_user='99'
        self.bridge._handoff_to_advisor(batch,'123')
        self.assertEqual(self.chatbot.assigned_user,'99')
        self.assertEqual(self.chatbot.assignments,[])
    def test_assignment_retry_survives_restart(self):
        self.chatbot.assign_failures=1
        self.request_handoff()
        self.assertEqual(self.handoff_state(),'pending')
        self.bridge.close()
        self.bridge=b.Bridge(self.config,self.chatbot,self.superbot,now=lambda:self.clock[0])
        self.clock[0]+=16;self.bridge.process_due()
        self.assertEqual(self.handoff_state(),'done')
        self.assertEqual(len(self.chatbot.sent),1)
    def test_timeout_after_assignment_does_not_reassign(self):
        self.chatbot.assign_applied_then_timeout=True
        self.request_handoff();self.clock[0]+=16;self.bridge.process_due()
        self.assertEqual(self.handoff_state(),'done')
        self.assertEqual(len(self.chatbot.assignments),1)
    def test_missing_team_blocks_visibly_without_resuming(self):
        self.bridge.config=replace(self.config,handoff_assigned_id='')
        self.request_handoff()
        self.assertEqual(self.handoff_state(),'blocked')
        self.assertFalse(self.bridge.health()[0])
        self.assertFalse(self.chatbot.bot_enabled)
    def test_no_automatic_resumption_after_one_day(self):
        self.enqueue();self.chatbot.bot_enabled=False
        self.clock[0]+=90000
        self.chatbot.messages.append({**self.chatbot.messages[-1],'id':'m3','sourceId':'source3','createdAt':self.clock[0]})
        self.bridge.observe(self.chatbot.get_conversation('123'),queue=True)
        self.bridge.process_due()
        self.assertFalse(self.chatbot.bot_enabled)
        self.assertEqual(self.chatbot.sent,[])
    def test_disabled_bridge_does_not_process_pending_handoff(self):
        self.chatbot.assign_failures=1;self.request_handoff()
        self.bridge.config=replace(self.config,enabled=False)
        self.clock[0]+=20;self.bridge.process_due()
        self.assertEqual(self.handoff_state(),'pending')
    def test_repeated_assignment_failure_is_bounded(self):
        self.chatbot.assign_failures=20;self.request_handoff()
        for _ in range(6):self.clock[0]+=400;self.bridge.process_due()
        self.assertEqual(self.handoff_state(),'blocked')
        attempts=self.bridge.db.execute('SELECT attempts FROM handoffs').fetchone()[0]
        self.assertEqual(attempts,5)

    def test_archived_conversation_cannot_send(self):
        self.enqueue();self.chatbot.archived='2026-12-04T12:00:00Z'
        self.bridge.process_due()
        self.assertEqual(self.chatbot.sent,[])

    def test_transient_state_failure_recovers_without_duplicate(self):
        self.enqueue();self.chatbot.read_failure=True;self.bridge.process_due()
        self.chatbot.read_failure=False;self.clock[0]+=16
        self.bridge.process_due();self.bridge.process_due()
        self.assertEqual(len(self.chatbot.sent),1)

    def test_wrong_inbox_cannot_send(self):
        self.enqueue()
        original=self.chatbot.get_conversation
        def moved(cid):
            result=original(cid);result['contactInboxes'][0]['inboxId']='different';return result
        self.chatbot.get_conversation=moved
        self.bridge.process_due()
        self.assertEqual(self.chatbot.sent,[])

    def test_disable_failure_does_not_assign_before_pause(self):
        original=self.chatbot.disable_bot
        def fail(*args):raise b.BridgeError('unavailable',503,True)
        self.chatbot.disable_bot=fail
        self.request_handoff()
        self.assertEqual(self.chatbot.assignments,[])
        self.assertEqual(self.handoff_state(),'pending')
        self.chatbot.disable_bot=original;self.clock[0]+=16;self.bridge.process_due()
        self.assertEqual(self.handoff_state(),'done')

    def test_assignment_success_response_requires_readback(self):
        self.chatbot.assign_conversation=lambda *_:None
        self.request_handoff()
        self.assertEqual(self.handoff_state(),'pending')
        self.assertFalse(self.chatbot.bot_enabled)

    def test_temporary_assignment_failure_does_not_repeat_ack(self):
        self.chatbot.assign_failures=2;self.request_handoff()
        self.clock[0]+=16;self.bridge.process_due()
        self.clock[0]+=31;self.bridge.process_due()
        self.assertEqual(self.handoff_state(),'done')
        self.assertEqual(len(self.chatbot.sent),1)

    def test_failed_model_hands_off_after_bounded_retries(self):
        self.superbot.responses=[(503,{}, {})]*3
        self.enqueue()
        for _ in range(3):self.bridge.process_due();self.clock[0]+=6
        self.assertEqual(self.handoff_state(),'done')
        self.assertEqual(self.chatbot.assigned_team,'100')
        self.assertEqual(len(self.chatbot.sent),1)
        self.assertNotIn('en breve',self.chatbot.sent[0][3])

    def test_operator_recovery_keeps_bot_paused(self):
        self.bridge.config=replace(self.config,handoff_assigned_id='')
        self.request_handoff()
        batch=self.bridge.db.execute('SELECT batch_id FROM handoffs').fetchone()[0]
        self.assertTrue(self.bridge.retry_blocked_handoff(batch,'t_101'))
        self.bridge.process_due()
        self.assertEqual(self.handoff_state(),'done')
        self.assertFalse(self.chatbot.bot_enabled)
        self.assertEqual(self.chatbot.assigned_team,'101')
        self.assertEqual(len(self.chatbot.sent),1)

class ApiTests(unittest.TestCase):
    def test_message_payload_carries_guard_token(self):
        import json
        calls=[]
        class Transport:
            def request(self,method,url,headers,body):
                calls.append(json.loads(body))
                return type('Response',(),{'status':200,'headers':{},'body':b'{"success":true}'})()
        api=b.ChatbotXApi('https://chatbot.test/api','fake',Transport())
        api.set_automation_revision('123',0)
        api.send_text('123','1','Prueba aislada','batch:text')
        api.send_media('123','1','2','batch:image:1')
        self.assertEqual(calls[0]['clientId'][:20],'95041204000000000000')
        self.assertEqual(calls[1]['clientId'][:20],'95041204000000000000')
        self.assertNotEqual(calls[0]['clientId'],calls[1]['clientId'])

    def test_delivery_token_carries_revision_and_is_stable(self):
        api=b.ChatbotXApi('https://chatbot.test/api','fake')
        with self.assertRaises(b.BridgeError):api._delivery_token('123','key')
        api.set_automation_revision('123',7)
        first=api._delivery_token('123','key')
        self.assertEqual(first,api._delivery_token('123','key'))
        self.assertTrue(first.isdigit());self.assertEqual(len(first),40)
        self.assertEqual(int(first[8:20]),7)
        self.assertNotEqual(first,api._delivery_token('123','another'))

    def test_missing_atomic_control_never_uses_racy_rest_assignment(self):
        api=b.ChatbotXApi('https://chatbot.test/api','fake')
        with self.assertRaises(b.BridgeError) as error:api.assign_conversation('123','t_100','key')
        self.assertEqual(error.exception.status,422)

    def test_assignment_contract(self):
        calls=[]
        class Control:
            def assign(self,cid,target): calls.append((cid,target));return {'preserved':False}
        api=b.ChatbotXApi('https://chatbot.test/api','fake',atomic_control=Control())
        api.assign_conversation('123','t_100','stable-key')
        self.assertEqual(calls,[('123','t_100')])
        with self.assertRaises(b.BridgeError):api.assign_conversation('123','someone@example.test','key')
        self.assertEqual(len(calls),1)

    def test_malformed_conversation_is_not_treated_as_enabled(self):
        class Transport:
            def request(self,*_):return type('Response',(),{'status':200,'headers':{},'body':b'{"data":{"id":"123"}}'})()
        with self.assertRaises(b.BridgeError):b.ChatbotXApi('https://chatbot.test/api','fake',Transport()).get_conversation('123')

if __name__=='__main__':unittest.main(verbosity=2)

import unittest
from unittest.mock import patch
from sync import participant_name, sql_literal, update_name, lookup

class NamesTest(unittest.TestCase):
    def payload(self, participants):
        return {"data": [{"participants": {"data": participants}}]}

    def test_matches_customer_not_page_or_other_person(self):
        payload = self.payload([{"id":"page","name":"Store"},{"id":"other","name":"Other"},{"id":"customer","name":"  Ana   Perez "}])
        self.assertEqual(participant_name(payload,"customer","page"),"Ana Perez")
        self.assertIsNone(participant_name(payload,"missing","page"))
        self.assertIsNone(participant_name(payload,"page","page"))

    def test_refuses_ambiguous_or_placeholder_names(self):
        self.assertIsNone(participant_name(self.payload([{"id":"a","name":"Ana"},{"id":"a","name":"Maria"}]),"a","page"))
        self.assertIsNone(participant_name(self.payload([{"id":"a","name":"Facebook User"}]),"a","page"))
        self.assertIsNone(participant_name({"data":[]},"a","page"))

    def test_preserves_name_and_quotes_sql(self):
        self.assertEqual(sql_literal("O'Connor"),"'O''Connor'")
        self.assertEqual(participant_name(self.payload([{"id":"a","name":"José O'Connor"}]),"a","page"),"José O'Connor")

    def test_timeout_does_not_write_a_name(self):
        candidate={"sourceId":"customer"}
        integration={"pageId":"page","auth":{"version":"v25.0","tokens":{"accessToken":"test"}}}
        with patch("sync.urllib.request.urlopen",side_effect=TimeoutError):
            self.assertEqual(lookup(candidate,integration),(None,"failed"))

    def test_concurrent_adviser_edit_is_not_counted_as_updated(self):
        candidate={"id":"1","workspaceId":"2","contactInboxId":"3","inboxId":"4","sourceId":"5"}
        with patch("sync.sql",return_value=0) as execute:
            self.assertEqual(update_name(candidate,"O'Connor"),0)
        query=execute.call_args.args[0]
        self.assertIn("coalesce(trim(c.\"firstName\"),'')=''",query)
        self.assertIn("coalesce(trim(c.\"lastName\"),'')=''",query)
        self.assertIn('ci."sourceId"=v.source',query)
        self.assertIn('ci."inboxId"::text=v.inbox',query)
        self.assertIn('c."workspaceId"::text=v.workspace',query)

if __name__ == "__main__":
    unittest.main()

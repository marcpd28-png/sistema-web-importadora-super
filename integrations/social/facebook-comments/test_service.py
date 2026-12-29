import unittest
from unittest.mock import Mock

from service import Provider


class StatusTests(unittest.TestCase):
    def setUp(self):
        self.provider = Provider({"workspaceId": "1", "pageId": "2", "integrationId": "3"})
        self.provider.context = Mock(return_value={
            "name": "Página de prueba", "auth": {"clientId": "4", "tokens": {"accessToken": "fixture"}}
        })
        self.debug = {"is_valid": True, "scopes": [
            "pages_read_engagement", "pages_read_user_content", "pages_manage_engagement",
            "pages_manage_metadata", "pages_show_list",
        ]}
        self.responses = {
            "debug_token": {"data": self.debug},
            "4/subscriptions": {"data": [{"object": "page", "active": True, "fields": [{"name": "feed"}]}]},
            "2/subscribed_apps": {"data": [{"id": "4", "subscribed_fields": ["messages", "feed"]}]},
        }
        self.provider.graph = Mock(side_effect=lambda _, path, *a, **kw: self.responses[path])

    def test_both_subscriptions_and_grants(self):
        self.assertTrue(self.provider.status()["ready"])

    def test_other_page_grant_cannot_enable_replies(self):
        self.debug["granular_scopes"] = [{"scope": "pages_manage_engagement", "target_ids": ["7"]}]
        result = self.provider.status()
        self.assertEqual(result["missingPermissions"], ["pages_manage_engagement"])
        self.assertFalse(result["ready"])

    def test_invalid_token_still_returns_reconnection(self):
        self.debug["is_valid"] = False
        self.responses.pop("2/subscribed_apps")
        result = self.provider.status()
        self.assertFalse(result["ready"])
        self.assertFalse(result["tokenValid"])
        self.assertIn("/settings/channels/messenger", result["reconnectUrl"])

    def test_app_and_page_feed_are_independent(self):
        self.responses["4/subscriptions"]["data"][0]["active"] = False
        result = self.provider.status()
        self.assertFalse(result["appFeedSubscribed"])
        self.assertTrue(result["pageFeedSubscribed"])
        self.assertFalse(result["ready"])

    def test_missing_metadata_does_not_require_inaccessible_endpoint(self):
        self.debug["scopes"].remove("pages_manage_metadata")
        self.responses.pop("2/subscribed_apps")
        result = self.provider.status()
        self.assertIn("pages_manage_metadata", result["missingPermissions"])
        self.assertFalse(result["ready"])

    def test_current_incomplete_connection(self):
        self.debug["scopes"].remove("pages_read_user_content")
        self.debug["scopes"].remove("pages_manage_engagement")
        result = self.provider.status()
        self.assertEqual(result["missingPermissions"], ["pages_read_user_content", "pages_manage_engagement"])
        self.assertTrue(result["pageFeedSubscribed"] and result["appFeedSubscribed"])
        self.assertFalse(result["ready"])
    def test_listing_scopes_search_and_counts_before_pagination(self):
        rows = [{"id": str(i)} for i in range(26)]
        self.provider.sql = Mock(return_value={"data": rows, "counts": {"all": 43, "pending": 30, "resolved": 13}})
        result = self.provider.listing({"status": "pending", "postId": "2_345", "search": "50% d'oro"})
        self.assertEqual(len(result["data"]), 25)
        self.assertEqual(result["counts"]["all"], 43)
        self.assertEqual(result["nextPage"], 2)
        query = self.provider.sql.call_args.args[0]
        self.assertIn("""c."sourceId"='2_345'""", query)
        self.assertIn("m.text ILIKE '%50\\% d''oro%'", query)
        self.assertIn('m."deletedAt" IS NULL', query)
        self.assertIn("m.type='comment'", query)

    def test_listing_rejects_invalid_post_before_sql(self):
        from service import CommentError
        self.provider.sql = Mock()
        with self.assertRaises(CommentError):
            self.provider.listing({"postId": "invalid"})
        self.provider.sql.assert_not_called()

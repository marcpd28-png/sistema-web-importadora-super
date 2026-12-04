import unittest
import urllib.parse
from bridge import ChatbotXApi, HttpResponse, MAX_VISION_IMAGE_BYTES

SIGNATURE = urllib.parse.urlencode({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': 'fake/20261204/us-east-1/s3/aws4_request',
    'X-Amz-Date': '20261204T120000Z', 'X-Amz-Expires': '900', 'X-Amz-SignedHeaders': 'host', 'X-Amz-Signature': 'a' * 64,
})

class Transport:
    def __init__(self):
        self.calls = []
        self.response = HttpResponse(200, {'content-type': 'image/jpeg'}, b'\xff\xd8\xff' + b'fixture')
    def request(self, *args, **kwargs):
        self.calls.append((args, kwargs))
        return self.response

class ImageContractTests(unittest.TestCase):
    def setUp(self):
        self.transport = Transport()
        self.api = ChatbotXApi('https://chatbot.test/api', 'private-fake-token', self.transport)
        self.image = {'mimeType': 'image/jpeg', 'size': 1024, 'url': 'http://filesystem:9000/chatbotx/public/ws/test/photo.jpg?' + SIGNATURE}

    def test_signed_photo_reaches_vision_without_conflicting_authorization(self):
        self.assertTrue(self.api.download_image_attachment(self.image).startswith('data:image/jpeg;base64,'))
        args, kwargs = self.transport.calls[0]
        self.assertEqual(args[1], self.image['url'])
        self.assertNotIn('Authorization', args[2])
        self.assertEqual(kwargs['max_bytes'], MAX_VISION_IMAGE_BYTES)

    def test_unknown_host_query_duplicate_key_and_traversal_are_rejected(self):
        for url in [self.image['url'].replace('filesystem:', 'attacker.test:'), self.image['url'].replace(':9000/', ':22/'), self.image['url'] + '&redirect=https://attacker.test', self.image['url'] + '&X-Amz-Expires=900', self.image['url'].replace('/test/', '/%2e%2e/')]:
            with self.subTest(url=url): self.assertIsNone(self.api.download_image_attachment({**self.image, 'url': url}))
        self.assertFalse(self.transport.calls)

    def test_error_html_or_oversized_content_is_never_sent_to_vision(self):
        for response in [HttpResponse(403, {'Content-Type': 'image/jpeg'}, b'\xff\xd8\xff'), HttpResponse(200, {'Content-Type': 'text/html'}, b'<html>'), HttpResponse(200, {'Content-Type': 'image/jpeg'}, b'\xff\xd8' + b'x' * MAX_VISION_IMAGE_BYTES)]:
            self.transport.response = response
            self.assertIsNone(self.api.download_image_attachment(self.image))

    def test_old_unsigned_storage_url_remains_compatible(self):
        self.image['url'] = self.image['url'].split('?')[0]
        self.assertIsNotNone(self.api.download_image_attachment(self.image))
        self.assertEqual(self.transport.calls[0][0][2]['Authorization'], 'Bearer private-fake-token')

if __name__ == '__main__': unittest.main()

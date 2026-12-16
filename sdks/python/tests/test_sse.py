import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from deployer_runtime import (  # noqa: E402
    RuntimeClient,
    SseParser,
    parse_sse,
)

from support import FakeRuntimeServer  # noqa: E402


class TestSse(unittest.TestCase):
    def test_parser_handles_crlf_multiline_data_comments_and_chunk_splits(self) -> None:
        stream = (
            ": keepalive\r\n\r\n"
            "retry: 1500\r\n"
            "event: message\r\nid: e1\r\ndata: {\"a\":\r\ndata: 1}\r\n\r\n"
            "event: message\nid: e2\ndata: second\n\n"
            ": another comment\n\n"
        )
        parser = SseParser()
        events = []
        # Feed one byte at a time so line endings and data split arbitrarily.
        for byte in stream.encode("utf-8"):
            events.extend(parser.feed(bytes([byte])))
        events.extend(parser.end())
        self.assertGreaterEqual(parser.comments, 2)
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0].event, "message")
        self.assertEqual(events[0].id, "e1")
        self.assertEqual(events[0].json, {"a": 1})
        self.assertEqual(events[1].id, "e2")
        self.assertEqual(events[1].data, "second")
        self.assertEqual(parser.last_event_id, "e2")
        self.assertEqual(events[1].retry, 1500)

    def test_parse_sse_helper(self) -> None:
        events = parse_sse("event: close\n\n")
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0].event, "close")
        self.assertEqual(events[0].data, "")

    def test_stream_sse_over_unix_socket(self) -> None:
        directory = tempfile.mkdtemp(prefix="deployer-py-sse-")
        server = FakeRuntimeServer(directory).start()
        self.addCleanup(server.stop)
        self.addCleanup(lambda: __import__("shutil").rmtree(directory, ignore_errors=True))
        client = RuntimeClient(
            socket_path=server.socket_path,
            token="test-token",
            timeout=5.0,
            auto_negotiate=False,
        )
        events = list(client.stream_sse("/api/v1/conformance/sse/basic"))
        self.assertEqual([event.event for event in events], ["message", "message", "close"])
        self.assertEqual(events[0].id, "cur_1")
        self.assertEqual(events[0].json["text"], "hello world")
        self.assertEqual(events[1].id, "cur_2")
        self.assertEqual(events[1].json["level"], "warn")


if __name__ == "__main__":
    unittest.main()

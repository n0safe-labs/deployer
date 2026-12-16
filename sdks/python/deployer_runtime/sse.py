"""Server-Sent Events parser and streaming helper (standard library only)."""
from __future__ import annotations

import json
from typing import Any, Iterator, List, Optional


class SseEvent(object):
    def __init__(
        self,
        event: str,
        data: str,
        event_id: Optional[str] = None,
        retry: Optional[int] = None,
    ) -> None:
        self.event = event
        self.data = data
        self.id = event_id
        self.retry = retry

    @property
    def json(self) -> Any:
        try:
            return json.loads(self.data)
        except ValueError:
            return self.data

    def __repr__(self) -> str:
        return "SseEvent(event=%r, id=%r, data=%r)" % (
            self.event,
            self.id,
            self.data,
        )


class SseParser(object):
    """Incremental spec-following SSE parser.

    Handles CR/LF/CRLF, comments (heartbeats), multi-line ``data``, ``event``,
    ``id`` and ``retry`` fields across arbitrary chunk boundaries.
    """

    def __init__(self) -> None:
        self._buffer = ""
        self._event: Optional[str] = None
        self._has_event = False
        self._data_lines: List[str] = []
        self._id: Optional[str] = None
        self._retry: Optional[int] = None
        self.comments = 0
        self.last_event_id: Optional[str] = None

    def feed(self, chunk: Any) -> List[SseEvent]:
        text = chunk.decode("utf-8") if isinstance(chunk, bytes) else str(chunk)
        if text == "":
            return []
        if not self._buffer and text.startswith("\ufeff"):
            text = text[1:]
        self._buffer += text
        events: List[SseEvent] = []
        while True:
            newline = self._buffer.find("\n")
            cr = self._buffer.find("\r")
            if cr != -1 and (newline == -1 or cr < newline):
                if cr == len(self._buffer) - 1:
                    # Wait to see whether the next chunk starts with LF.
                    break
                line = self._buffer[:cr]
                ending = 2 if self._buffer[cr + 1] == "\n" else 1
                self._buffer = self._buffer[cr + ending :]
            elif newline != -1:
                line = self._buffer[:newline]
                self._buffer = self._buffer[newline + 1 :]
            else:
                break
            event = self._process_line(line)
            if event is not None:
                events.append(event)
        return events

    def _process_line(self, line: str) -> Optional[SseEvent]:
        if line == "":
            return self._dispatch()
        if line.startswith(":"):
            self.comments += 1
            return None
        colon = line.find(":")
        field = line if colon == -1 else line[:colon]
        value = "" if colon == -1 else line[colon + 1 :]
        if value.startswith(" "):
            value = value[1:]
        if field == "event":
            self._event = value or None
            self._has_event = value != ""
        elif field == "data":
            self._data_lines.append(value)
        elif field == "id":
            if "\x00" not in value:
                self._id = value
                self.last_event_id = value
        elif field == "retry":
            if value.isdigit():
                self._retry = int(value)
        return None

    def _dispatch(self) -> Optional[SseEvent]:
        if not self._data_lines and not self._has_event:
            self._id = None
            return None
        data = "\n".join(self._data_lines)
        event = SseEvent(self._event or "message", data, self._id, self._retry)
        self._event = None
        self._has_event = False
        self._data_lines = []
        self._id = None
        return event

    def end(self) -> List[SseEvent]:
        events: List[SseEvent] = []
        if self._buffer:
            line = self._buffer
            if line.endswith("\r"):
                line = line[:-1]
            self._buffer = ""
            event = self._process_line(line)
            if event is not None:
                events.append(event)
        final = self._dispatch()
        if final is not None:
            events.append(final)
        return events


def parse_sse(text: str) -> List[SseEvent]:
    parser = SseParser()
    events = parser.feed(text)
    events.extend(parser.end())
    return events


def iter_response_sse(response: Any) -> Iterator[SseEvent]:
    """Yield events incrementally from an ``http.client.HTTPResponse``."""
    parser = SseParser()
    while True:
        line = response.readline()
        if not line:
            break
        for event in parser.feed(line):
            yield event
    for event in parser.end():
        yield event

package runtimesdk

import "testing"

func TestSSEParserChunkBoundariesAndFields(t *testing.T) {
	stream := ": keepalive\r\n\r\n" +
		"retry: 1500\r\n" +
		"event: message\r\nid: e1\r\ndata: {\"a\":\r\ndata: 1}\r\n\r\n" +
		"event: message\nid: e2\ndata: second\n\n" +
		": another comment\n\n"
	parser := NewSSEParser()
	events := make([]Event, 0)
	for index := 0; index < len(stream); index++ {
		events = append(events, parser.Feed([]byte{stream[index]})...)
	}
	events = append(events, parser.End()...)
	if parser.Comments() != 2 {
		t.Fatalf("expected 2 comments, got %d", parser.Comments())
	}
	if len(events) != 2 {
		t.Fatalf("expected 2 events, got %d: %#v", len(events), events)
	}
	if events[0].Event != "message" || events[0].ID != "e1" {
		t.Fatalf("unexpected first event: %#v", events[0])
	}
	payload, ok := events[0].JSON().(map[string]any)
	if !ok || payload["a"] != float64(1) {
		t.Fatalf("unexpected JSON data: %#v", events[0].JSON())
	}
	if !events[0].HasRetry || events[0].Retry != 1500 {
		t.Fatalf("expected retry 1500, got %#v", events[0])
	}
	if events[1].ID != "e2" || events[1].Data != "second" {
		t.Fatalf("unexpected second event: %#v", events[1])
	}
	if parser.LastEventID() != "e2" {
		t.Fatalf("expected last event id e2, got %q", parser.LastEventID())
	}
}

func TestParseSSEComplete(t *testing.T) {
	events := ParseSSE("event: close\n\n")
	if len(events) != 1 || events[0].Event != "close" || events[0].Data != "" {
		t.Fatalf("unexpected close event: %#v", events)
	}
}

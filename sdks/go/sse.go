package runtimesdk

import (
	"encoding/json"
	"strings"
)

// Event is one server-sent event.
type Event struct {
	Event    string
	ID       string
	Data     string
	Retry    int
	HasRetry bool
}

// JSON decodes the event data as JSON when possible; non-JSON is returned as a
// string.
func (e Event) JSON() any {
	var parsed any
	if err := json.Unmarshal([]byte(e.Data), &parsed); err == nil {
		return parsed
	}
	return e.Data
}

// SSEParser is an incremental spec-following SSE parser, independent of the
// transport. It handles arbitrary chunk boundaries, CR/LF/CRLF, comments,
// multi-line data, event/id and retry fields.
type SSEParser struct {
	buffer        string
	event         string
	hasEvent      bool
	dataLines     []string
	id            string
	hasID         bool
	retry         int
	hasRetry      bool
	comments      int
	lastEventID   string
	hasLastEvent  bool
	started       bool
}

// NewSSEParser returns an empty parser.
func NewSSEParser() *SSEParser {
	return &SSEParser{}
}

// Comments returns the number of comment lines (heartbeats) seen so far.
func (p *SSEParser) Comments() int { return p.comments }

// LastEventID returns the last event id observed.
func (p *SSEParser) LastEventID() string { return p.lastEventID }

// Feed consumes a chunk and returns every complete event it produced.
func (p *SSEParser) Feed(chunk []byte) []Event {
	if len(chunk) == 0 {
		return nil
	}
	text := string(chunk)
	if !p.started {
		p.started = true
		text = strings.TrimPrefix(text, "\ufeff")
	}
	p.buffer += text
	events := make([]Event, 0)
	for {
		newline := strings.IndexByte(p.buffer, '\n')
		cr := strings.IndexByte(p.buffer, '\r')
		var line string
		if cr != -1 && (newline == -1 || cr < newline) {
			if cr == len(p.buffer)-1 {
				// Wait for the next chunk to disambiguate CR vs CRLF.
				break
			}
			line = p.buffer[:cr]
			skip := 1
			if p.buffer[cr+1] == '\n' {
				skip = 2
			}
			p.buffer = p.buffer[cr+skip:]
		} else if newline != -1 {
			line = p.buffer[:newline]
			p.buffer = p.buffer[newline+1:]
		} else {
			break
		}
		if event, ok := p.processLine(line); ok {
			events = append(events, event)
		}
	}
	return events
}

// End flushes a trailing unterminated line and event.
func (p *SSEParser) End() []Event {
	events := make([]Event, 0)
	if p.buffer != "" {
		line := strings.TrimSuffix(p.buffer, "\r")
		p.buffer = ""
		if event, ok := p.processLine(line); ok {
			events = append(events, event)
		}
	}
	if event, ok := p.dispatch(); ok {
		events = append(events, event)
	}
	return events
}

func (p *SSEParser) processLine(line string) (Event, bool) {
	if line == "" {
		return p.dispatch()
	}
	if strings.HasPrefix(line, ":") {
		p.comments++
		return Event{}, false
	}
	colon := strings.IndexByte(line, ':')
	field := line
	value := ""
	if colon != -1 {
		field = line[:colon]
		value = line[colon+1:]
	}
	if strings.HasPrefix(value, " ") {
		value = value[1:]
	}
	switch field {
	case "event":
		p.event = value
		p.hasEvent = value != ""
	case "data":
		p.dataLines = append(p.dataLines, value)
	case "id":
		if !strings.ContainsRune(value, '\x00') {
			p.id = value
			p.hasID = true
			p.lastEventID = value
			p.hasLastEvent = true
		}
	case "retry":
		if isDigits(value) {
			valueInt := 0
			for _, char := range value {
				valueInt = valueInt*10 + int(char-'0')
			}
			p.retry = valueInt
			p.hasRetry = true
		}
	}
	return Event{}, false
}

func isDigits(value string) bool {
	if value == "" {
		return false
	}
	for _, char := range value {
		if char < '0' || char > '9' {
			return false
		}
	}
	return true
}

func (p *SSEParser) dispatch() (Event, bool) {
	if len(p.dataLines) == 0 && !p.hasEvent {
		p.id = ""
		p.hasID = false
		return Event{}, false
	}
	name := p.event
	if name == "" {
		name = "message"
	}
	event := Event{
		Event:    name,
		Data:     strings.Join(p.dataLines, "\n"),
		Retry:    p.retry,
		HasRetry: p.hasRetry,
	}
	if p.hasID {
		event.ID = p.id
	}
	p.event = ""
	p.hasEvent = false
	p.dataLines = nil
	p.id = ""
	p.hasID = false
	p.retry = 0
	p.hasRetry = false
	return event, true
}

// ParseSSE parses a complete SSE payload.
func ParseSSE(text string) []Event {
	parser := NewSSEParser()
	events := parser.Feed([]byte(text))
	events = append(events, parser.End()...)
	return events
}

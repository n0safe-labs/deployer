# Epic body template (CLI)

The `###` headings are exactly the field labels of `.github/ISSUE_TEMPLATE/epic.yml`. An epic is a bundle behind one
RFD; it ships nothing itself, and its progress line is computed from its sub-issues.

### Goal

The outcome in one sentence, in the user's words. Not a module list.

### Who hurts today

Who feels the gap, and what they do instead right now. The workaround is the requirement.

### In scope

What this epic will change, by surface and by module.

### Explicitly out of scope

What a reviewer may not ask for. Non-empty.

### Epic-level acceptance criteria

1. The end state, numbered, each answerable from a merged PR and its evidence.

### RFD path

`docs/architecture-design/RFD-<slug>.md` — merged before any ticket in this epic is dispatched.

### Ticket plan

One line per ticket, in dependency order:

- `<area>: <shippable unit>` — surface `ux|dx|backend|infra|reorg`
- ...

### Owner

The human who accepts the RFD, applies `spec-ready`, and clears `needs-you`.

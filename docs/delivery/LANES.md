# Lanes — the bot infers how much process a request needs

Not every request is a feature. Before writing anything, the bot picks **one lane** from the request itself and says which
lane in one line ("that is a `chore` ticket: no RFD"). The lane is recorded as a label so the automations never ask "was
this a feature or a typo fix?" — they read the label.

## The five lanes

| lane | label | when | needs an RFD | needs a ticket | who does it | gates |
| --- | --- | --- | --- | --- | --- | --- |
| **feature / bug / refactor** | `ticket` + `spec-ready` (owner) | new behaviour, a defect with a reproduction, a module move | yes | yes | worker + review + verify | gates by surface + proof |
| **docs-only** | `ticket`, `dx` | a sentence is wrong, a page is missing, a command changed but no code does | no: `RFD path` is `none: docs` | yes, nine headings | worker, review, verify | `dx` gate only |
| **chore** | `ticket`, `dx` | dependency bump, config, CI or script tweak, cleanup with no behaviour change | no: `RFD path` is `none: chore` | yes, nine headings | worker, review, verify | `dx` gate only |
| **question** | none | "how does X work", "why is this failing" | no | no | answer in chat | none |
| **trivial** | `trivial` (PR) | typo, one-line fix the owner asked for explicitly, a rename inside one file | no | no | the bot does it directly on a branch and opens a PR the owner merges | review is the owner's read |

## Inference, in order

The bot asks these questions about the request and stops at the first match:

1. Is it a question? → **question**. Answer, create nothing.
2. Does it change how anything behaves, what a user sees, or where a module lives? → **feature/bug/refactor**. Interview,
   RFD, epic/tickets.
3. Did the owner ask for one specific small edit (a typo, a constant, a wording)? → **trivial**. Branch, commit, PR, done.
4. Does every changed file fall under `docs/`, `*.md` or a docs config? → **docs-only**.
5. Otherwise → **chore**.

When the answer is ambiguous between feature and chore, it is a **feature**: a chore is something that can be described in
two sentences with no design decision, and if it needs a design decision it is an RFD. When the owner disagrees with the
inferred lane, the owner says so once and the bot re-lanes — no argument.

## How the lanes reach the automations

| without an RFD | with an RFD |
| --- | --- |
| intake gate (`issue triage` / `spec dispatch` Gate 1) accepts `RFD path` = `none: <lane>` and `RFD version` = `n/a` for `chore` and `docs` tickets | path must exist on `rewrite-v3`, status `accepted` or `accepted-with-changes`, version line must match the header |
| the worker spec says "no RFD; the ticket is the whole spec" | the worker reads the RFD before the ticket |
| the verifier skips the RFD-version check and still requires evidence per acceptance line | full verifier, RFD-version check included |

Trivial runs are the exception: no ticket, no worker, the bot edits `trivial/*` branch directly, opens a PR labelled
`trivial` and stops. The merge gate still applies if the owner asked for it.

## Why lanes instead of one pipeline

A typo fix that needs an RFD is a typo fix that does not get fixed. A dependency bump that skips review is a broken main.
The lane is the smallest piece of process the request can carry without losing the evidence that makes `verified` mean
something: no RFD for docs and chores, RFD for anything with a design decision, no ticket for a question, a direct PR for
a trivial edit the owner named.

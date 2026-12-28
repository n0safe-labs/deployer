# Knowledge base protocol

One tree, one review process, one owner per fact. There is no wiki, no vector store, no Notion page, and no second copy
of a document.

## Where a fact lives

| the fact | the home |
| --- | --- |
| why we chose something, and what we rejected | `docs/architecture-design/RFD-<slug>.md` (section `Decisions`) |
| what the code does today | the code, plus the nearest `AGENTS.md` |
| the rule that must not be broken | the root or scoped `AGENTS.md` |
| how the delivery loop works | `docs/delivery/WORKFLOW.md`, `BOT.md`, `KNOWLEDGE.md` |
| a decision that changes a service boundary | an RFD, merged before the code moves |
| chat history, memory, agent state | nowhere durable. If it matters, it becomes an RFD line or an issue |

`docs/architecture-design/README.md` is the index. A new RFD adds its row there in the same PR, otherwise it is not in
the knowledge base — it is a file nobody will find.

## Who writes

- **Humans and the bot** write through a PR. Labels `rfd` / `docs`.
- **Workers** write only inside the RFD they implement, and only by proposing changes to a *new* RFD revision; they never
  edit an accepted one, and never touch `docs/delivery/`.
- **The verifier** writes evidence into its comment, not into a doc. A verified ticket changes no prose.

## What every worker reads before writing code

1. root `AGENTS.md`, then the nearest `AGENTS.md` to each file it will touch;
2. its ticket, and the RFD path + version quoted in it;
3. `docs/architecture-design/README.md` when the ticket cites a decision it does not explain.

Nothing else. A worker that needs a fact not in that set stops and says which fact is missing — that is the signal to
extend the RFD, not to invent a convention.

## Staleness

A ticket pins its RFD as `<path> @ <date>/<status>`. If the RFD changes after the ticket was filed, the ticket is stale:
the drift audit reports it, and a human either refreshes the ticket (new acceptance lines, still one ticket) or closes it.
Workers never chase a changed spec silently; that is how a merged PR stops matching its ticket.

## Size

If a doc needs a table of contents to be read, it is two docs. If a section is never cited by an RFD or a ticket, it
belongs in a commit message, not in the tree.

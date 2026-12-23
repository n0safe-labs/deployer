# Deployer docs

The published documentation lives in [`apps/doc/content/docs/index.mdx`](../apps/doc/content/docs/index.mdx).
This folder holds the deep-dive design notes, runbooks and dated audits that the
published pages summarise.

| Area                    | Start here                                                          |
| ----------------------- | ------------------------------------------------------------------- |
| Governance              | [`docs-governance.md`](./docs-governance.md)                        |
| Source-linked catalogue | [`feature-catalogue.md`](./feature-catalogue.md) (generated)        |
| Architecture            | [`architecture/README.md`](./architecture/README.md)                |
| Runbooks                | [`runbooks/`](./runbooks/)                                          |
| Multi-worktree PR wave  | [`multi-worktree-pr-wave.md`](./runbooks/multi-worktree-pr-wave.md) |
| QA / audits             | [`qa/`](./qa/)                                                      |
| Feature status          | [`feature-status/`](./feature-status/)                              |
| Model-defined API       | [`model-defined-api/`](./model-defined-api/)                        |
| Swarm orchestration     | [`swarm-orchestration/`](./swarm-orchestration/)                    |
| Mesh                    | [`mesh/`](./mesh/)                                                  |

Historical migration and cutover notes are kept for the decision record; when a
page describes a path that no longer exists, the current tree and the nearest
`AGENTS.md` win. Superseded docs and old prompts are listed under
[`archive/docs/`](../archive/docs/README.md); see
[`docs-governance.md`](./docs-governance.md) for how the generated catalogue
and docs-same-change gate work.

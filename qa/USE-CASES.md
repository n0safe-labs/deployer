# Use cases — dashboard QA

The 150 business use cases run against `http://web.deployer.localhost`, verified **by hand in the
real browser** — an agent performs each workflow the way an operator would, reads the outcome, and
reloads for anything that claims persistence. `qa/run.mjs` is a regression harness, not the source
of truth for this map: a script that clicks a control cannot tell whether the workflow is real.

Statuses:

- **WORKS** — the business outcome is real and observable.
- **PARTIAL** — the screen shows it, but it is sample data, browser-local, or not enforced by the API
  (the cell says which).
- **BROKEN** — the workflow cannot be completed or errors.
- **BLOCKED** — a prerequisite the environment cannot supply (second identity, mailbox, DNS provider,
  external service).
- **not tested** — nobody has walked it yet.

Hand-verification reports live in [`hand/`](./hand). All 150 rows were walked in the browser on
2026-11-28 by eight agents, each in its own tab:

| verdict | rows |
|---|---|
| works | 72 |
| partial | 44 |
| blocked | 26 |
| broken | 8 |

The evidence for every row is in the section report; the table carries only the verdict and the
short reason.

`Automated` cases are also implemented in [`cases.mjs`](./cases.mjs) and the domain suites under
[`cases/`](./cases); they guard against regressions but do not decide the status above.

## Auth and session (8)

| ID | Use case | Status |
|---|---|---|
| AUTH-01 | Sign in with email and password | partial — API signs in, page never hydrates |
| AUTH-02 | Reject a wrong password without leaking the account | works |
| AUTH-03 | Sign out ends the session everywhere | blocked — one device |
| AUTH-04 | Session survives a hard reload | works |
| AUTH-05 | Invite a user and accept the invitation | works |
| AUTH-06 | Passkey sign-in | blocked — no focused authenticator |
| AUTH-07 | Two-factor challenge and backup code | blocked — admin password unavailable |
| AUTH-08 | The same browser session answers `/api/api/auth/get-session` | works |

## Board (6)

| ID | Use case | Status |
|---|---|---|
| BOARD-01 | Board loads live release activity | works |
| BOARD-02 | Rolling out / just left lists open a release | works |
| BOARD-03 | "Needs you" opens the inbox | works |
| BOARD-04 | Resource bars show live readings | works |
| BOARD-05 | Node filter narrows the board | broken — no node filter |
| BOARD-06 | Empty state when no release ran | works |

## Groups (25)

| ID | Use case | Status |
|---|---|---|
| GROUP-01 | Create a project from the groups page | works |
| GROUP-02 | Project appears as a Live group in the tree | works |
| GROUP-03 | Create a plain group at the root | works |
| GROUP-04 | Create a product-preset group | works |
| GROUP-05 | Create a team-preset group | works |
| GROUP-06 | Create a group inside another group | works |
| GROUP-07 | Reject a duplicate sibling name | works |
| GROUP-08 | Reject an invalid slug | works |
| GROUP-09 | Rename a group | works |
| GROUP-10 | Move a group under another parent | works |
| GROUP-11 | Delete an empty group | works |
| GROUP-12 | Refuse to delete a group with services | works |
| GROUP-13 | Open Settings overview | works |
| GROUP-14 | Set ownership tier on a group | works |
| GROUP-15 | Enforce a setting so children cannot loosen it | works |
| GROUP-16 | A child inherits an enforced setting | works |
| GROUP-17 | Declare a production environment | works |
| GROUP-18 | Declare staging with a lower tier | works |
| GROUP-19 | Delete an environment still used by a service | works |
| GROUP-20 | Add a verified domain | blocked — zone read never answers |
| GROUP-21 | DNS provider becomes available after a domain | works |
| GROUP-22 | Group Access tab lists grants | partial — grants are browser-local |
| GROUP-23 | Group Previews tab shows preview services | blocked — no preview pipeline |
| GROUP-24 | Group Network tab shows routes | works |
| GROUP-25 | Tree search finds a service by path | works |

## Services — create (15)

| ID | Use case | Status |
|---|---|---|
| CREATE-01 | Create an application service in a project | works |
| CREATE-02 | Open the new service page by id | works |
| CREATE-03 | Quick-create a PostgreSQL database | works |
| CREATE-04 | Quick-create Redis | works |
| CREATE-05 | Create from a template | partial — template catalogue is mock |
| CREATE-06 | Create a stack (web + database + cache) | partial — only the first component is an API row |
| CREATE-07 | Create a service from an image | works |
| CREATE-08 | Create a service from a git repository | works |
| CREATE-09 | Paste a compose file and get a proposal | works |
| CREATE-10 | Choose a subset of compose services | works |
| CREATE-11 | Import compose from a repository | partial — only the first component is stored |
| CREATE-12 | Create as draft when a prerequisite is missing | partial — draft lives in the browser |
| CREATE-13 | Finish a draft after adding the prerequisite | blocked — draft page bounces to sign-in |
| CREATE-14 | Reject a duplicate service name in a group | works |
| CREATE-15 | Create a service in a preview-only group | partial — no preview-only group exists |

## Services — update and operate (25)

| ID | Use case | Status |
|---|---|---|
| UPDATE-01 | Rename a service | works |
| UPDATE-02 | Edit description, port and health path | works |
| UPDATE-03 | Pause a service | works |
| UPDATE-04 | Resume a paused service | works |
| UPDATE-05 | Move a service to another group | works |
| UPDATE-06 | Open the deploy sheet with the service preselected | partial — preselection needs a warm tree |
| UPDATE-07 | Start a release and land on its page | broken — environment id rejected (fixed in the console after this walk) |
| UPDATE-08 | Reject a release blocked by an unreviewed compose change | blocked — needs a repository compose change |
| UPDATE-09 | Change the build builder and save | partial — builder resets to Dockerfile |
| UPDATE-10 | Add a dynamic build argument and save | partial — build arguments reset |
| UPDATE-11 | Change the start command | partial — start command resets |
| UPDATE-12 | Change replicas and placement | partial — replicas and placement reset |
| UPDATE-13 | Add a published port | works |
| UPDATE-14 | Add a service variable | partial — variables reset |
| UPDATE-15 | Add a secret variable and confirm it is masked | partial — secret row resets |
| UPDATE-16 | Import variables from a .env file | partial — .env import resets |
| UPDATE-17 | Add a health check | partial — path persists, results are sample |
| UPDATE-18 | Add a domain/address | blocked — domain never verifies without a TXT record |
| UPDATE-19 | Remove an address | blocked — nothing to remove |
| UPDATE-20 | Set a release approval rule | broken — approval toggle is not written |
| UPDATE-21 | Set a deployment window | blocked — no window control on an existing service |
| UPDATE-22 | Add a deploy hook and rotate it | partial — deploy hook resets |
| UPDATE-23 | Delete a service and its releases | works |
| UPDATE-24 | Refuse delete while another service depends on it | broken — the delete guard does not see a bound consumer |
| UPDATE-25 | Service page survives one data source failing | blocked — no fault injection |

## Releases (20)

| ID | Use case | Status |
|---|---|---|
| RELEASE-01 | Start a release from the releases page | broken — wrong environment id (fixed in the console after this walk) |
| RELEASE-02 | Choose environment, branch and commit | partial — the submitted environment id is rejected |
| RELEASE-03 | Deploy an image service without branch fields | partial — image fields correct, submit still rejected |
| RELEASE-04 | Release waits for approval | blocked — identity mesh was down (fixed after this walk) |
| RELEASE-05 | Approve a waiting release | blocked — no parked release |
| RELEASE-06 | Reject a waiting release | blocked — no parked release |
| RELEASE-07 | Roll back to an earlier release | blocked — nothing reached Live before the fixes |
| RELEASE-08 | Retry a failed release | works |
| RELEASE-09 | Cancel a running release | works |
| RELEASE-10 | Release detail shows logs | works |
| RELEASE-11 | Release detail shows the build plan | partial — pipeline split is sample data |
| RELEASE-12 | Queue filters by status | works |
| RELEASE-13 | Insights chart matches a time range | works |
| RELEASE-14 | Preview deployments list and open | blocked — no preview exists |
| RELEASE-15 | Delete a preview | blocked — no preview exists |
| RELEASE-16 | Review a changed compose snapshot | blocked — needs a repository compose service |
| RELEASE-17 | Accept the changed compose snapshot | blocked — needs a repository compose service |
| RELEASE-18 | Two releases of one service run in different environments | works |
| RELEASE-19 | Empty releases page explains how to start one | works |
| RELEASE-20 | Release activity appears on the board | works |

## Fleet (12)

| ID | Use case | Status |
|---|---|---|
| FLEET-01 | Fleet overview lists nodes | works |
| FLEET-02 | Node detail shows health and metrics | works |
| FLEET-03 | Containers list filters by node | works — 44 listed, 32 running / 12 exited, name search matches |
| FLEET-04 | Stop and start a container | works — action menu starts/stops a container; remove uses the same handler |
| FLEET-05 | Images list and pull an image | works — `hello-world:latest` pulled onto the node and listed |
| FLEET-06 | Volumes list and remove an unused volume | works — unused volume removed from the row menu; an in-use volume names the refusal |
| FLEET-07 | Networks list and inspect one | partial — networks are fixtures |
| FLEET-08 | Services list shows the runtime tasks | partial — replicas and placement simulated |
| FLEET-09 | Events stream filters by node | partial — sample events |
| FLEET-10 | Activity feed shows recent operations | partial — activity list empty |
| FLEET-11 | Admission request approve/deny | blocked — no way to request capacity |
| FLEET-12 | Membership shows cluster members | works |

## Network (10)

| ID | Use case | Status |
|---|---|---|
| NETWORK-01 | Network overview shows routes | works |
| NETWORK-02 | Add a DNS zone | partial — no servable parent zone |
| NETWORK-03 | Add a DNS record | works |
| NETWORK-04 | Reject an invalid DNS record | works |
| NETWORK-05 | Verify a domain | works |
| NETWORK-06 | Certificate list and issue | partial — certificates are sample data |
| NETWORK-07 | Tunnel list and create | works |
| NETWORK-08 | Provider list and connect | partial — needs a live token |
| NETWORK-09 | Remove a provider in use | partial — guard refuses server-side |
| NETWORK-10 | Route conflict is reported | broken — a route conflict answers 500 |

## Access (10)

| ID | Use case | Status |
|---|---|---|
| ACCESS-01 | Users list and search | partial — name search answers 400 |
| ACCESS-02 | Change a user's role | blocked — role changes need a passkey |
| ACCESS-03 | Ban and unban a user | blocked — one user only |
| ACCESS-04 | Invite a user | works |
| ACCESS-05 | Revoke an invitation | works |
| ACCESS-06 | Roles list and permission matrix | works |
| ACCESS-07 | Create a custom role | blocked — passkey required |
| ACCESS-08 | API keys list and create | works — a `user` key is refused `user:create` and platform admin endpoints |
| ACCESS-09 | Revoke an API key | works |
| ACCESS-10 | Audit log filters by actor and action | works |

## Settings (10)

| ID | Use case | Status |
|---|---|---|
| SETTINGS-01 | Account profile updates | works |
| SETTINGS-02 | Change password | blocked — admin password unavailable |
| SETTINGS-03 | Company settings save | works |
| SETTINGS-04 | Add a registry credential | partial — registries are browser-local |
| SETTINGS-05 | Test a registry credential | partial — the test is local, not a real call |
| SETTINGS-06 | Add a secret | partial — variables are plaintext |
| SETTINGS-07 | Rotate a secret | blocked — step-up could not be checked |
| SETTINGS-08 | Alert channel sends a test | works |
| SETTINGS-09 | Notification preferences save | partial — sample data resets |
| SETTINGS-10 | Node settings show the platform secret state | partial — node page does not show it |

## Shared services (5)

| ID | Use case | Status |
|---|---|---|
| SHARED-01 | Shared services list | partial — sample data |
| SHARED-02 | Open a shared service | partial — sample data |
| SHARED-03 | Attach a shared service to a group | partial — attach is browser-local |
| SHARED-04 | Detach a shared service | partial — detach is browser-local |
| SHARED-05 | Shared service shows its consumers | partial — consumers are seeded |

## Inbox and notifications (4)

| ID | Use case | Status |
|---|---|---|
| INBOX-01 | Inbox lists what needs attention | works |
| INBOX-02 | Open an inbox item and resolve it | partial — opens /releases, not the failing release |
| INBOX-03 | Incident list and detail | partial — can list, cannot declare or close |
| INBOX-04 | Notification bell marks items read | partial — the bell stays while unresolved |

---

## Promoting a case

1. Add the row here with `not tested`.
2. Walk it in the browser (an agent with the browser tools, or a person) and record the verdict and
   the evidence in `qa/hand/<section>.md`.
3. Only then set the row's status. A case is `WORKS` when the business outcome is visible and
   survives a reload; a control that exists but does nothing is `BROKEN`, and a value that only
   lives in the browser is `PARTIAL`.
4. If the row becomes a regression test too, add it to `qa/cases.mjs` (or the domain suites) with the
   same id. Its script result never overrides a hand verdict.

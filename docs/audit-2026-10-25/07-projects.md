# 07 — Projects

Slice: `apps/web/src/app/dashboard/projects/**` minus `[projectId]/services/**`
(slice 08). Project list, project shell and tabs, team, environments, project
settings, environment detail, dependencies, deployments, domains, secrets.

## Scorecard

| Dimension | Score | One line |
|---|---|---|
| Hierarchy | 3 | The list and the shell are clear; two tabs lead nowhere (Secrets, environment detail) and the header carries no path back. |
| Consistency | 2 | Only two of nine project surfaces gate writes; three validation idioms; the tab strip is hand-mapped and misses a segment. |
| Density | 3 | Tables are tight and figures sit next to their section; project settings is six cards of varying weight with no anchor. |
| States | 3 | Loading/empty/error exist per surface, but secondary reads fail silently and several empties are false (filtering, 100-row windows). |
| Access | 3 | Icon actions carry labels, delete requires typed confirmation; disabled controls never say why, toast-only errors are unanchored. |
| Copy | 2 | Plain where it matters, but internal ticket IDs (`PROJ-023`, `authSecretRef`) and API rationale are pasted into operator dialogs. |

## What already works

- The projects table tells the truth about a truncated deployment window
  ("Not in the latest deployments") and shows a `role="status"` banner plus
  Retry instead of printing `0` when the service/deployment glance fails
  (`projects-view.tsx:275-291`, `:445-451`).
- Deleting a project requires typing its name and enumerates services,
  environments, domains, deployment records and stopped containers
  (`_components/list/project-dialogs.tsx:149-214`).
- The project shell deliberately drops project tabs on service routes so the two
  navigations never merge, and forbidden and missing projects share one
  `NoAccess` surface (`_components/project-detail-layout-inner.tsx:59-61`, `:88-92`).
- Team changes are reversible for ten seconds, and the toast explains when undo
  is impossible and why (`team/team-view.tsx:195-251`, `_utils/team.ts:47-98`).
- Environment membership is a real services × environments matrix fed by
  `service_environments` links, and pause state is badge + reason, not colour
  (`environments/environments-view.tsx:308-328`, `_components/environments/EnvironmentsTable.tsx:76-87`).
- The same verification stepper renders on the project page and Network →
  Domains, so DNS instructions cannot diverge (`_components/domains/DomainVerificationSteps.tsx:24-28`).

## Findings

| ID | Sev | Area | Evidence | Problem | Impact | Fix | Effort |
|---|---|---|---|---|---|---|---|
| P01 | S1 | Deployments / trigger | `deployments/deployments-view.tsx:109-114`, `:470-476`, `:209-213` | `triggerSchema` hardcodes `environment: z.enum(['development','preview','production','staging'])`, but the select is populated from the project's own free-form `projectEnvironments` names. Any environment whose name is not one of those four fails `safeParse` and only produces `toast.error("Invalid input")`. | The page's primary action cannot deploy to a custom environment at all, and the failure names no field. Environments are advertised as free-form (`environments-view.tsx:63-70`). | Validate with `environmentsByName.has(value)`; if the API still needs a legacy target, map `kind → target` explicitly and show the resulting target in the dialog. | S |
| P02 | S1 | Environments / pause | `_utils/environment-deployability.ts:13-17`, `deployments/deployments-view.tsx:530-543`, `configuration/environments/[environmentId]/environment-view.tsx:112-123`, `_components/environments/EnvironmentFormDialog.tsx:115-180` | A paused environment (`isActive === false`) blocks deploys, and the callout says "Resume it to deploy here" linking to the environment detail page. That page is read-only and points at the Environments page; its create/edit/clone dialog only exposes name, kind and description — there is no control anywhere that writes `isActive`. | An environment paused through the API (or an older flow) is undeployable from the console forever, and the UI instructs the operator to perform an action it does not offer. | Add Pause/Resume to the Environments row actions (and to the detail page); make `PAUSED_ENVIRONMENT.settingsLabel` point at that control. | M |
| P03 | S2 | Permissions | `team/team-view.tsx:119-123`, `_components/team/MembersTable.tsx:137-151`, `:218-238`, `environments/environments-view.tsx:262-270`, `:292-300`, `domains/domains-view.tsx:185-193`, `_components/domains/ProjectDomainRow.tsx:190-201`, `_components/configuration/GeneralConfigCard.tsx:169-179`, `_components/configuration/ConfigSectionCard.tsx:139-148` | Every project-management page renders its write controls unconditionally: invite, role select, remove, add/edit/clone/delete environment, matrix toggles, add/remove/promote domain, Edit settings. Only services and deployments call `useProjectCan` (`deployments-view.tsx:127-129`), even though `useProjectCan`/`RequireProjectPermission` already exist (`lib/access/project-permissions.ts:37-45`). | A read-only project member sees a fully editable console; every click ends in a server error toast, so the UI teaches that the app is broken rather than that the role is limited. | Gate writes with `useProjectCan(projectId, 'project:write' \| 'project:delete')` and hide/disable with a stated reason; keep the API as the boundary. | M |
| P04 | S2 | Secrets | `secrets/secrets-view.tsx:81-104`, `:134-136`, `:152` | The project Secrets tab is a stub: it explains that the API stores `authSecretRef` as a plain string, cites `PROJ-023`, says no project or environment secret store exists, then tables provider refs with a fabricated `'default'` value and a `built-in only` badge. | A permanent top-level tab that never does anything, written for the engineer who filed the ticket rather than the operator; the only actionable path is a link out to Settings → Secrets. | Hide the tab until the store ships (a route with no entry point costs nothing), or rename it "Credential references", drop ticket IDs and `authSecretRef`, and state "values are not stored yet" once. | S |
| P05 | S2 | Shell / tabs | `_components/project-detail-layout-inner.tsx:64-81` | The active-tab mapping handles overview, services, environments, dependencies, deployments, configuration, team, domains — and falls through to `'overview'` for `secrets`, which is in the tab list (`_components/project-section-nav.tsx:54-63`) and has a route. | On `/projects/:id/secrets` the tab strip highlights Overview while the body shows secrets: the one signal that tells the operator where they are is wrong. | Replace the ternary chain with a `Record<segment, ProjectSection>` and include `secrets`; the chain is also why a new tab silently regresses. | S |
| P06 | S2 | Deployments / filters | `deployments/deployments-view.tsx:608-634`, `:177-181`, `_models/project-filters-schema.ts:46-53` | The status filter offers "Running" and casts it into the URL schema with `as never`; the schema defines `in-progress` (documented as "groups pending/queued/building/deploying") which the UI never offers, and the view filters by strict `status.toLowerCase() === filters.status`. | "Running" can never match the contract statuses (pending/queued/building/deploying), and in-progress deployments — the ones an operator is watching — cannot be isolated. | Filter with the schema's grouping (`in-progress` → the four live statuses), drop the cast, and list the groups the view actually supports. | S |
| P07 | S2 | Deployments / empty state | `deployments/deployments-view.tsx:708-738` | The comment above this block says two different facts were once told the same way; the fix only covers `serviceFilter`. With a status or environment filter that matches nothing, the page still renders "No deployments yet — Trigger a deployment to get started". | The operator is told the project has never deployed while looking at a filtered history; the offered action creates a duplicate deployment. | Branch on any active filter (`status !== 'all' \|\| environment !== 'all' \|\| serviceFilter !== 'all'`) and use `FilteredEmptyState` with a Clear action. | S |
| P08 | S2 | Deployments / table | `deployments/deployments-view.tsx:801-803` | The Service column renders `dep.serviceId` raw, although `localServices` (id → name) is already loaded on the same page and the overview renders names. | Deployment history is unreadable: the operator sees UUIDs where every other surface shows a service name, and cannot tell two rows apart. | Render `localServices.find(s => s.id === dep.serviceId)?.name ?? shortId(dep.serviceId)`. | S |
| P09 | S2 | Data window | `projects/projects-view.tsx:95-101`, `:352-357`, `page.tsx:36`, `environments/environments-view.tsx:77-79`, `:110-114`, `secrets/secrets-view.tsx:50-58`, `overview-view.tsx:53` | Every project surface fetches `{ limit: 100, offset: 0 }` and filters by `projectId` on the client, with no paging and no "of N". The count line renders `visible of projects.length`, which is `100 of 100` when 400 exist. Services beyond the first 100 produce an empty environment matrix, an empty secret-reference table and undercounted project rows. | At scale the console silently lies: projects 101+ are unreachable from the list, and a project whose services fall outside the global window looks like it has none. | Send `projectId` as an API filter (the deployments read already does), and paginate the project list server-side; at minimum render "showing 100 of N" and disable client-side search when the window is full. | M |
| P10 | S2 | Team / ownership | `_components/team/MembersTable.tsx:147-162`, `_utils/team.ts:56-61` | The owner row's role select is disabled with the tooltip "Ownership is transferred, never reassigned as a role" — but no transfer control exists anywhere in the app, and the collaborator update API is only used for role changes. | Ownership is a one-way door: an owner who leaves cannot hand the project over, and the sole-owner guard means they also cannot remove themselves. The only exit is deleting the project or calling the API. | Add "Transfer ownership" on an active member row (owner-only, type-to-confirm) that writes `ownerId` and demotes the previous owner; until then, do not claim the transfer exists. | M |
| P11 | S2 | Team / self-service | `team/team-view.tsx:261-278`, `:283-301` | The remove confirmation names the member and says they "lose access to this project immediately", with no branch for `member.userId === currentUserId`. The role dialog equally allows an owner to demote themselves while another owner exists. | An admin can remove themselves (or their own last privileged role) with the same two clicks as removing a colleague, and the toast confirms success after access is already gone. | Detect self, change the copy to name the consequence ("You will lose access immediately"), and block self-demotion for owners until ownership is transferred. | S |
| P12 | S2 | Environments / navigation | `_components/environments/EnvironmentsTable.tsx:73-88`, `configuration/environments/[environmentId]/environment-view.tsx:43` | Environment names in the table are plain text. The environment detail route (rules, replicas, traffic policy, legacy type) is linked only from the paused-environment callout in deployments (`deployments-view.tsx:530-543`). | The richest per-environment data in the slice is reachable only by typing a URL or by hitting the one error path that links to it; the table row that should open it is inert. | Make the name a route link to the detail page and keep Edit as the pencil action. | S |
| P13 | S2 | Settings / security | `_components/configuration/ProjectConfigSections.tsx:233-237`, `:239-258` | The Security card's read view shows "Allowed domains: N" and "IP allow-list: N", but the edit form exposes only the two switches (HTTPS redirect, basic auth). | Two of four displayed settings have no editor on the page, the card, or the service pages; the operator sees counts they can never change and cannot tell whether that is a bug or a permission limit. | Either add list editors (tag input) or label the counts read-only with where they are set; do not mix editable and frozen facts in one card. | M |
| P14 | S2 | Overview / health | `overview-view.tsx:124-128`, `:181-194` | "N services failing" is computed from `recent` — the newest 8 deployments of the project — with `recent.find(d => d.serviceId === s.id)`. A service whose last deployment failed but sits outside the newest 8 is counted as healthy. | The project's health headline under-reports failures exactly when many services are active, and the same page links to a deployments table that would show them. | Compute from all 50 loaded deployments, or drop the figure and show the failure count from the deployments read itself. | S |
| P15 | S3 | Dependencies | `dependencies/dependencies-view.tsx:204-214`, `:259-277` | The tab is read-only: no add/remove of a dependency edge, no drop target, no line saying where edges are declared. The cycle alert ends with "review these edges" and offers no link. | The page names a task ("review these edges") it cannot start, so the operator leaves for the service pages and guesses which configuration tab owns the declaration. | Add a "Where dependencies are declared" sentence with a link to the service configuration tab, and make each cycle participant a link. | S |
| P16 | S3 | Forms / validation | `_components/team/InviteMemberDialog.tsx:52-61`, `:145-165`, `_components/environments/EnvironmentFormDialog.tsx:87-101`, `_components/domains/AddDomainDialog.tsx:62-69`, `deployments/deployments-view.tsx:206-213` | Four dialogs validate with `safeParse` and report the first issue as a toast, and none wraps its fields in a `<form>` — so Enter does not submit and the error is not tied to the field. `ProjectFormDialog` does it right (inline `role="alert"` error, real `<form>`; `project-dialogs.tsx:58-68`, `:99-107`). | The same invalid email is announced once, in a corner of the screen, then vanishes; keyboard users must reach for the mouse in every dialog except the project one. | Copy the `ProjectFormDialog` pattern into the three field dialogs and the trigger dialog: `<form onSubmit>`, inline error, `aria-invalid` + `aria-describedby`. | M |
| P17 | S3 | Domains / network cost | `_components/domains/ProjectDomainRow.tsx:51-57` | Each domain row fires its own reachability probe on mount (`useEffect(() => mutate({ domain }))`), with no cap, no stagger and no caching across visits. | [runtime] Opening the Domains tab issues one DNS + HTTP probe per domain every time it mounts; a project with 20 domains bursts 20 outbound checks per visit and the tab's first paint waits on all of them. | Probe on demand (the row already has a refresh button) or run one batched check; keep the per-row refresh. | S |
| P18 | S3 | Tokens | `_components/domains/DomainVerificationSteps.tsx:51-58` | The verification stepper paints state with raw palette steps (`text-emerald-500`, `text-sky-500`), while every sibling surface uses `status-*` tokens or `StatusDot`. | Breaks the one-status-vocabulary rule the README calls a defect, and those two steps are the only place in the slice that will not follow a theme/contrast change. | Use `StatusDot`/`text-status-success`/`text-status-pending`, or keep the icons neutral and let the step label carry state. | S |

## Systemic issues

1. **Permission gating stops at services and deployments.** `useProjectCan`,
   `useProjectRole` and `RequireProjectPermission` exist and are used in
   `services-view.tsx`, `service-detail-layout-inner.tsx`,
   `service-actions.tsx` and `deployments-view.tsx` — and nowhere else in this
   slice. Team, environments, domains and project settings render write
   controls for read-only members (P03). One shared wrapper around each page's
   action cluster fixes all four surfaces.
2. **"Fetch 100 globally, filter by `projectId` on the client."** Projects list,
   project overview, environments matrix, secrets references and the deployment
   trigger all do this (`projects-view.tsx:95-101`, `overview-view.tsx:53`,
   `environments-view.tsx:77-79`, `secrets-view.tsx:50-58`,
   `deployments-view.tsx:136-138`). It makes every count and empty state a
   function of a global window, not of the project, and it is the root of P09,
   the false empties in P07-adjacent states, and the undercounts in P14.
3. **Three validation idioms.** Inline `<form>` + `role="alert"`
   (`project-dialogs.tsx`), toast-only `safeParse` (invite, environment, domain,
   trigger — P16), and `parseNumber` that silently keeps the previous value on
   invalid input (`ConfigSectionCard.tsx:171-176`). Pick the first.
4. **State that can be displayed but not changed.** Paused environments (P02)
   and the two security lists (P13) — plus a Secrets tab with nothing to set
   (P04) — share one cause: the UI renders API facts without the write path, so
   the operator is told about a state and left without a way to leave it.
5. **The tab model is hand-maintained in two places.** `project-section-nav.tsx`
   owns the order and `project-detail-layout-inner.tsx` owns the active mapping;
   they already disagree (P05). One `PROJECT_SECTIONS` array with route, label,
   icon and permission would remove the drift.

## Quick wins

1. Add `secrets` to the active-tab map (P05) — one line, restores the only
   orientation cue on that page.
2. Replace the trigger dialog's hardcoded environment enum with a lookup against
   `environmentsByName` (P01) — unblocks deploying to any custom environment.
3. Render the service name instead of `dep.serviceId` in the deployments table
   (P08) — one `find`.
4. Branch the deployments empty state on any active filter (P07) — stops the page
   claiming "never deployed" over a filtered history.
5. Link environment names to their detail page (P12) — makes an already-built,
   data-rich screen reachable.

## Open questions

- Is there a retirement path besides delete for a project (archive, hide,
  transfer)? The list offers rename and destructive delete only.
- Who is allowed to edit project settings — `project:write` (maintainers and up)
  or owner only? The API and the UI must answer the same way.
- Should the Secrets tab ship before the secret store does, or stay unrouted
  until `PROJ-023` lands?
- Does cloning an environment intentionally drop rules, variables and service
  links? The dialog only asks for name and kind, and the copy says "a copy".
- Is `project_environments.isActive = false` still produced by any supported
  flow, or is the pause feature retired? If retired, the paused badges and the
  "Resume it" instruction should go (P02).

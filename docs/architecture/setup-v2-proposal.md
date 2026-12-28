# Setup v2 — one cluster, many nodes, one setup

Status: **proposed**. Phase A (the new setup app and its configure-first flow) is built and
tested; provisioning now runs in-process in the orchestrator rather than as a one-shot
identity job; phases C to D are not started. No express path: setup stays a configuration, with
every choice visible and explained.

## What is wrong with setup today

- **Every node runs its own wizard.** Founding and joining are different flows, and nothing keeps
  their answers in step across nodes.
- **The install work is split.** The orchestrator owns the phases, but migrations and the first
  admin run in `bff` (a bridge, copied from the old BFF). The setup app, the orchestrator and
  bff each hold a piece of one install.
- **Setup is a one-off.** After it, "Settings" re-creates the same choices on a different screen.
- **Joining is a paste of an opaque token**, with no way to see what cluster you are joining.

## Target

```
 setup app ──► orchestrator ──► in-process provisioning (global ops baseline,
 (presents)    (owns the run,     split service DBs, mandatory platform_db,
                the spec,         admin seed into identity_db)
                events)
```

### 1. The cluster spec

The founding node writes one document: cluster **name**, the founder's role policy, database
choice, dashboard on or off, and (later) the base domain. Numbered revisions, signed by the
orchestrator leader. The admin is identity, not spec: it lives in the database.

- Before the database exists, the founder's `node_config` holds the spec.
- After, the global database is the source of truth, and every node's orchestrator caches it.

### 2. Joining is one field, and shows what you join

The founder issues a **join code**: a signed capability carrying the cluster id, the founder's
reachable addresses, a one-time secret, an expiry and the highest role it may grant. Pasting it
resolves, over the mesh, to the cluster's name and the spec revision, so the Join screen can say
"You are joining *Acme production*, database managed, dashboard on" before anything changes.

The joiner answers only what is its own: its role, its advertise address, its labels. Everything
else is inherited, read-only.

### 3. The install is one resumable run through the orchestrator

Steps that can be repeated safely, each with a check: swarm, database, migrations, admin,
services, ingress, verify. One event stream. A failed step is retried from that step. The setup
app talks to the orchestrator only; `bff` loses its setup module and bootstrap duty.

The admin password passes from the setup app to the orchestrator to in-process provisioning
once, in memory, and is never persisted or logged.

### 4. Setup and cluster settings are one surface

Every node shows the same cluster state. Edits go through the orchestrator's leader. After setup
there is nothing new to learn: "Settings → Cluster" is the spec, rendered.

## The flow, as built in phase A

New platform: **Start → Server → Database → Admin → Review**. Joining: **Start → Join → Review**.

| Screen | Asks | Notes |
|---|---|---|
| Start | new platform or join | opens with what was found on the server |
| Server | role, dashboard on/off, advertise address | recommendations are a badge, not words in a label |
| Database | managed, or an existing connection string | the connection is checked as you type |
| Admin | username, email, password | generate and copy a strong password |
| Join | join token, role | one screen, not two |
| Review | nothing | a list of what will happen to this server, in order |

## Phases

| Phase | What | Backend change |
|---|---|---|
| A | The configure-first flow on the new design (done) | none |
| B | Provisioning in-process in the orchestrator (global ops baseline, split service DBs, mandatory platform_db, identity admin seed); retire bff's setup and bootstrap duties | yes |
| C | The cluster spec with a **name** field, replicated revisions, signed join codes | yes |
| D | Setup and cluster settings as one screen | small |

B before C: B removes duplicated backend and makes the run resumable; C builds on it.

## Decisions

1. **Name the cluster in the form.** Recommended: yes, on the Server screen. It gives the join
   code something to say, and gives the dashboard a title.
2. **Where the spec lives.** Recommended: the global database once it exists (the founder holds
   it before). The alternative, broadcasting over the mesh, has no single source of truth.
3. **How the orchestrator runs the install without a pre-existing database.** Recommended:
   in-process provisioning in the orchestrator (`InstallJobService.runLocalProvisioning` +
   `ServiceDatabaseProvisioner`): global ops baseline, all five split service databases,
   mandatory `platform_db`, and the admin seed into `identity_db`. The alternative, giving
   the orchestrator's normal runtime a persistent database connection, breaks the gate-first
   design in §14.2.
4. **Whether a join code replaces the raw swarm token.** Recommended: yes, keeping a raw-token
   paste as a fallback for clusters that predate join codes.

## Not verified

- How far `fleet`'s enrollment and admission modules already cover a signed join code. They
  exist (`cluster/enrollment`, mesh join tokens, guest admissions); I have not read them closely.
- How the orchestrator's in-process provisioning is coordinated in the compose profile versus
  swarm.
- Whether the orchestrator leader election (`ControlPlaneLeaderService`) is available before
  the cluster has a database.

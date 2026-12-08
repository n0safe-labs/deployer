# Custom roles with resource scoping (`FEAT-112`)

Custom roles are **data**: a named permission set plus the scope it applies at. The permission
vocabulary stays in `@deployer/auth/authz`, so a role can never invent a capability the platform
does not declare.

## The model

| Field         | Meaning                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------- |
| `name`        | Stable slug. Unique across every custom role and never one of the built-in role names.   |
| `label`       | What the console shows.                                                                  |
| `description` | Optional operator note.                                                                  |
| `permissions` | Declared catalog strings (`service:deploy`).                                             |
| `scope`       | `global`, `project`, `environment` or `node`. `global` is stored as `platform`.          |
| `resourceId`  | Optional binding to one project/environment/node; `null` means assignable anywhere at its scope. |
| `rank`        | Position in the existing hierarchy; a role is assigned only below the caller's rank.      |

Built-in roles remain code-owned rows in `roles` and are re-seeded at boot. A custom role lives in
`authz_roles`; its assignments are `authz_grants` rows (`subject_type = user|organization`,
`role_id`, `scope_type`, `scope_id`). No migration seeds a custom role, so an install with none
behaves exactly as before.

## Rules enforced by the identity service

- **Vocabulary.** Every permission must exist in `@deployer/auth/authz`; unknown strings and
  `systemOnly` permissions are refused.
- **Least privilege by scope.** A project role cannot hold `user:delete`, an environment role
  cannot administer the project, and a node role is limited to node/cluster/registry/mesh
  capabilities. The intersection is applied when the role is written and again when capabilities
  are resolved, so an old row cannot widen after a rule changes.
- **No escalation.** The caller may grant only permissions it holds at the role's scope, and the
  rank must be strictly below its own. A custom role can never grant a platform-admin capability
  unless its creator already holds it.
- **Built-in protection.** A built-in role is edited by re-seeding, never through the API, and is
  never deleted from the editor.
- **No duplicate names.** `authz_roles.name` is unique, and the service also refuses a name a
  built-in role already uses (a custom `superAdmin` must never shadow the seed).
- **Delete guard.** A role with a live assignment or an account holding it cannot be deleted until
  the assignment is moved.
- **Scope manage.** A project/environment assignment additionally requires project manage access
  (`project:write` at that project); a node assignment requires `node:operate`. Role writes remain
  `role:write` / `role:assign` plus a fresh passkey proof.
- **Reassignment.** Assigning the same role to the same subject replaces the live grant: one live
  grant per `(subject, role)`.

An `organization` subject is stored as an opaque subject type. This mesh has no organization
table (the organization layer was removed in migrations 0029/0030), so only `user` assignments
resolve today; an organization grant is inert until a membership source maps users to it.

## Resolution

`effectivePermissions()` in `@deployer/auth/authz` is the one merge:

1. built-in grants the caller resolved at the scope;
2. custom assignments that apply at the scope, intersected with what the scope may hold;
3. explicit denies subtracted last (a deny wins, including over a built-in grant).

The oRPC gate answers a scope from the process role snapshot (`installRoleSnapshot` now carries
the live assignments), and `scopeCapabilityStore` unions the custom scoped answer with the owning
service's membership answer. A project grant is inherited by an environment through the gate's
lineage walk; the effective preview folds the parent grant into one scope with the same
intersection.

## Console

`/access/roles` lists built-in and custom roles, shows each role's scope and holder count, and
opens the matrix editor. The same page has the assignment table: assign a custom role to a person
at its scope, preview the resulting effective permissions (built-in, custom and denied buckets),
and remove an assignment. A permission whose server-shipped `scopes` excludes the selected scope
is shown disabled with the reason; a refusal from identity is displayed verbatim.

## Migration

`20261208150000_0094_custom_roles` adds `authz_roles.resource_id`, `authz_roles.rank`, the unique
name index and a live-assignment index. The custom-role and assignment tables themselves already
exist from `0051_authz_core`.

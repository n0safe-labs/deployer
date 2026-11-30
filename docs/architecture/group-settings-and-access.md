# Group settings and access

Decisions for how settings, providers and access work on the tree of groups and services. The dashboard implements them first (code under `apps/dashboard/src/domains/tree/`); the platform serves the parts marked "platform".

## Settings are a typed, cascading schema

- A **setting schema** describes every setting: its control, its choices, its default, when it applies, and why it is unavailable. It is plain data, served by the platform (`groups.schema`) with a bundled copy as the fallback. A new setting, provider kind or rule needs no dashboard release.
- **No raw strings where a choice exists.** A setting that names a provider, a team, a region, an environment kind or a role is a select fed by an option source. Free text exists only with a strict format (domain, host name, address pattern, CIDR, email, variable name) and is validated against it.
- **Controls:** toggle, select, multiselect, number (min, max, step, unit), duration, text (with format), map (strict key format; values are text or secret references).
- **Cascade:** `override` (nearest wins), `default` (a starting value), `merge` (adds up). Any level may **enforce** a value; nothing below can change it.
- **Availability rules.** A setting may require a condition on the value that applies (`self`), on groups above (`ancestors`) or on anything below (`descendants`): "no DNS provider until a domain is set", "a stance only where a boundary applies". A rule hides a setting, disables it with a reason, or disables single choices with a reason. The reason is always shown in words.
- **Provider allow-lists.** A group may restrict which providers of a kind everything below may choose. Restrictions intersect down the tree, so a group can only narrow what the ones above allow.
- **Environments are a lens, not a field.** The settings screen picks an environment scope once ("everywhere", or one environment kind), not on every row. Rows that differ by environment show it; a compare view lays a section out as settings by environment.

## What a group declares as "used" (providers)

Per group, in its header: the DNS provider, container registry, git host, secret manager and alert channel it uses, each chosen from the providers that are connected and allowed. They are ordinary settings (`domains.dnsProvider`, `providers.*`, `operations.alertChannel`) with allow-lists (`providers.allow.*`), so they cascade, can be enforced and show where they come from.

## Access is per group

- Today access scopes are platform, project, environment, service and node. **Planned (platform):** a `group` scope. A grant on a group applies to everything below it; the lineage of a service is service → its group → each parent group → platform, so the existing "grant on any scope in the lineage applies" rule extends without a new mechanism. A real project becomes a top-level group; its project grants migrate to that group.
- **Grants** are (subject: person or team, role, group, applies to the subtree). Roles keep their permissions from the role catalog; a role may be limited by environment kind.
- **Effective access** is shown on the group: who can do what here, with where each grant comes from, and a "what can this person do here" view.
- Until the platform stores group grants, the dashboard keeps them in the browser, labelled Preview.

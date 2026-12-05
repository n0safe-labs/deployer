---
page_title: "API operations"
description: |-
  The exact public BFF operations the Deployer Terraform provider calls.
---

# API operations required

All paths are relative to the provider's `endpoint`. The BFF serves them at its
root; a reverse proxy may add a path prefix (the provider keeps it).

Every request sends `Authorization: Bearer <token>`; a `dk_…` token also sends
`x-api-key`. Errors are normalised from the oRPC body
(`{defined, code, message, data}`) or a plain-text guard answer.

## `deployer_project`

| Operation | HTTP | When |
|---|---|---|
| create | `POST /projects` | Create |
| read | `GET /projects/{projectId}` | Read, import |
| list (name lookup) | `GET /projects?search=&limit=&offset=` | `deployer_project` data source by name |

No update or delete operation exists in `bffContract.projects`.

## `deployer_service`

| Operation | HTTP | When |
|---|---|---|
| resolve group | `POST /groups/sync` | Create when `project_id` is set and `group_id` is not |
| create | `POST /services` | Create |
| read | `GET /services/{serviceId}` | Read, import, after create/update |
| update | `PATCH /services/{serviceId}` | Update |
| delete | `DELETE /services/{serviceId}` | Destroy |
| move group | `POST /groups/move-service` | Update when `group_id` changes |
| read group | `POST /groups/tree` | Import/read when the group is still unknown |

## `deployer_service_variable`

| Operation | HTTP | When |
|---|---|---|
| list | `GET /services/{serviceId}/environments/{environmentId}/variables` | Read, and after create/update to find the variable id |
| create | `POST /services/{serviceId}/environments/{environmentId}/variables` | Create |
| update | `PATCH /services/{serviceId}/environments/{environmentId}/variables/{variableId}` | Update |
| delete | `DELETE /services/{serviceId}/environments/{environmentId}/variables/{variableId}` | Destroy |

A variable is identified by `service_id/environment_id/variable_id` for import.
The API returns secret values as `null`; the provider keeps the configured
value in state.

## `deployer_project_domain`

| Operation | HTTP | When |
|---|---|---|
| add | `POST /projects/{projectId}/domains` | Create |
| verify | `POST /projects/{projectId}/domains/{domainId}/verify` | `verify_on_create`, or when that flag changes to true |
| read | `GET /projects/{projectId}` | Read, import, after create |
| remove | `DELETE /projects/{projectId}/domains/{domainId}` | Destroy |

## `deployer_service_domain`

| Operation | HTTP | When |
|---|---|---|
| attach | `POST /services/{serviceId}/domains` | Create |
| read | `GET /services/{serviceId}` | Read, import, after create |
| detach | `DELETE /services/{serviceId}/domains/{mappingId}` | Destroy |

## `deployer_api_key`

| Operation | HTTP | When |
|---|---|---|
| mint | `POST /access/keys` | Create |
| list | `GET /access/keys` | Read, import |
| revoke | `DELETE /access/keys/{id}` | Destroy |

The mint answer is `{apiKey, key}`; the key is never returned again.

## `deployer_release`

| Operation | HTTP | When |
|---|---|---|
| trigger | `POST /releases` | Create |
| read | `GET /releases/run/{id}` | Read, import, after create |
| cancel | `POST /releases/run/{id}/cancel` | Destroy |

## Data sources

| Data source | Operations |
|---|---|
| `deployer_project` | `GET /projects/{id}` or `GET /projects?search=` |
| `deployer_projects` | `GET /projects` (all pages) |
| `deployer_service` | `GET /services/{id}` or `GET /services` / `GET /projects/{id}` for a name lookup; `POST /groups/tree` for `group_id` |
| `deployer_services` | `GET /services` (all pages) or `GET /projects/{id}` when `project_id` is set |
| `deployer_releases` | `GET /releases` (all pages) |
| `deployer_nodes` | `GET /fleet/overview`, or `GET /fleet/node?nodeId=` when `node_id` is set |
| `deployer_domains` | `GET /projects/{id}` or `GET /services/{id}` |
| `deployer_environments` | `GET /services/{serviceId}/environments` |

## Not called

The provider does not call service-direct routes, `/openapi.json`, login or
session endpoints, SSE streams, runtime scale/promote/rollback, or any project
or environment mutation the BFF does not publish. Those are deliberate gaps,
documented in [Limitations](guides/limitations.md).

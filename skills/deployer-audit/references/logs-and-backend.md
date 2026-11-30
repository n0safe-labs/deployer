# Logs and backend — how to verify what the browser showed

**Requires shell access (B1) and log access (B2); database checks need B3.** Without them this pass degrades to symptoms-only — say that in the report instead of guessing.

The console is one client of a multi-component platform. A screen that fails usually has a request behind it, and that request has a handler with logs. This file is about following that chain, not about memorising service names.

**Discover, never assume.** Container names, service names, ports and table names change. List them first; use what is running. If a name in a note or an older doc does not exist, find the current equivalent.

The commands below use Docker because that is what this stack runs. If the target runs under another supervisor, use its equivalent (orchestrator CLI, Kubernetes logs, journal/journald, cloud log groups) for the same four steps: find the handler, capture the window, correlate, read for cause.

## 1. Find who handled the request

Start from the browser, not from the infrastructure:

- The network capture gives the request origin, path, method, status and response headers.
- A platform that issues request ids usually echoes one (`x-request-id` and similar). Keep it — it is the cheapest correlation key you will get.
- Map the origin/path to a component: the console calls a gateway, the gateway calls a tier, the tier calls the orchestrator or the runtime. The response `server` header, the log line that names the route, and the container serving that origin all point at the handler.

Then confirm against the running stack:

```bash
docker ps --format '{{.Names}}\t{{.Image}}\t{{.Status}}'
docker service ls                       # if the host runs a swarm
docker compose ls                       # if it runs compose projects
```

Pick the container whose image/name matches the component, and note it. If several candidates exist, hit a route only that component serves and see which one logs.

## 2. Capture the exact window

Record the time before the first click (`date -Is`) and again at the end. Logs are chronological; a finding without a window is not reproducible.

```bash
# swarm service
docker service logs --since "<t0>" <service-name>

# a single container
docker logs --since "<t0>" <container-name>

# compose project
docker compose logs --since "<t0>" <service>
```

Add `-f` only while reproducing; otherwise dump to a file and grep it, so the evidence survives.

## 3. Correlate

Best to worst:

1. request id from the response headers, grepped in the logs — exact request;
2. method + path + status, then narrow to ±5 seconds;
3. the error message seen in the UI, grepped as the error class;
4. the last log line before the failure on the component that serves the route.

A request that appears in the browser but nowhere in the logs is a finding (observability gap) — record the route, time and status.

## 4. What to expect per symptom

| Browser symptom | What the logs should show | If they do not |
|---|---|---|
| Empty list where data exists | a successful query, or a filtered result | the query failed and the UI rendered it as empty — P1 |
| Stuck loading | the request in flight, or a timeout/retry | no request at all — check the client, and log it |
| Generic "something went wrong" | the real error class and message | the handler swallowed the cause — P2 |
| 500 on submit | an exception with a stack | unhandled error with no context — P1 |
| 403 on a button that looked enabled | the capability check that rejected it | the UI gate is wrong — P1 |
| 422 on a form that reported success | a validation error | silent validation failure — P1 |
| 200 with an error body | an error logged as a success | swallowed error — P1 |
| Deploy stuck at a phase | the phase transition and its timeout | nothing logged between phases — observability gap |

Read for causes, not noise: count error classes per route rather than pasting stacks; quote one representative line with its timestamp.

## 5. Runtime failures

These do not always reach the application logs. Check the runtime itself:

```bash
docker ps -a --format '{{.Names}}\t{{.Status}}'          # exit codes, restarts
docker service ps <service> --no-trunc | head -30        # Rejected / Failed tasks
docker stack ps <stack> --no-trunc | head -30
docker events --since "<t0>" --until "<t1>"               # what the engine did
```

| Signature | Meaning |
|---|---|
| `Rejected` / `no suitable node` | placement or constraint problem |
| `OOMKilled`, exit 137 | memory limit or leak |
| `pull access denied` | registry auth or missing image |
| `port is already allocated` | conflicting publish |
| `context deadline exceeded` | dependency unreachable, or a slow probe |
| `unhealthy` then restart loop | failing health check |
| ACME/certificate errors | DNS or challenge path, not the app |
| `no space left on device` | full disk — deployments fail seemingly at random |

## 6. Health and restarts

```bash
docker inspect --format '{{json .Config.Healthcheck}}' <container>
docker inspect --format '{{json .Config.ExposedPorts}}' <container>
docker exec <container> sh -c 'wget -qO- --timeout=3 http://127.0.0.1:<port>/health'
```

Use the port from the container's own metadata or health check. A green UI status while the probe fails is a finding; a failing probe with no log line is another.

## 7. Jobs and queues

A deploy, scan or cleanup is a job. Verify, for the job you triggered:

- it exists once (no duplicate on double-click);
- it moved through its phases in order;
- it recorded a reason on failure;
- it cleaned up its temporary container/workload.

The authoritative state is the queue and the database row, not the toast. If the job runner has its own logs, they are the place where a stuck phase is explained.

## 8. Database cross-check (read-only)

Never write. `SELECT` only.

```bash
pg=$(docker ps --format '{{.Names}}' | grep -i postgres | head -1)
docker exec "$pg" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\dt"'
```

Discover the schema from `\dt`, then follow the id or name you saw in the API response:

- the object you just created exists, with the tenant/project you created it in;
- the count of rows matches the list you counted in the UI;
- the status you see in the console matches the row (a UI that says success over a `failed` row is a P0/P1);
- an object you deleted is gone, and its children with it.

A count mismatch is a filter or aggregate bug; a row that belongs to another tenant is a P0.

## 9. Disk and images

```bash
docker system df
```

Deployment failures that make no sense — random components, random phases — are often a full host. Report it as the environment finding it is, with the numbers.

## 10. Redaction and evidence

- Never paste credentials, tokens, cookies, request bodies or PII. Quote the error class and the line, not the values.
- Save the log extract next to the report, trimmed to the window, so the finding can be re-checked.
- Note the component, timestamp, level and request id with every quoted line.
- If you had to guess which component logged, say so in the report — that uncertainty matters.

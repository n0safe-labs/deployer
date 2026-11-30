# Affluences deployment inventory (generated)

Rendered by `tools/affluences-parity/analyze.py` from the real repository. Do not edit.

| | count |
|---|---|
| apps (manifest trees) | 99 |
| app × environment overlays rendered | 195 |
| overlays needing a base fallback | 0 |
| Deployments | 195 |
| containers | 197 |
| distinct images | 128 |
| pods with more than one container | 2 |
| pods with init containers | 0 |
| scheduled workloads | 127 (CronJob, CronWorkflow) |
| ExternalSecrets | 654 |
| distinct secret keys | 365 |
| Ingresses | 65 |
| distinct hosts | 54 |
| TunnelBindings | 98 |
| distinct tunnel FQDNs | 47 |
| Middlewares | 47 |
| Middleware kinds | `addPrefix`, `buffering`, `headers`, `rateLimit`, `redirectRegex`, `replacePathRegex`, `stripPrefix` |
| Middleware kinds the deployer cannot compile | none |
| scrape targets (Service/PodMonitor) | 100 |
| ConfigMaps | 7 |
| UDP routes | 2 |

Environments found: production, production-lineberty, staging, staging-lineberty.

Object kinds with no mapping at all: Deployment/sites-service-redis, ServiceProfile/api-kpi.transports.svc.cluster.local.

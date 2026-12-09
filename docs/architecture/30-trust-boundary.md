# Trust boundary: workload egress, DNS providers and image supply chain

C10 closes three trust gaps that existed as settings or vocabulary without a consumer.

## 1. Workload egress (`network.egress`)

The boundary group setting (`platform | static | none`) is resolved into
`effectiveConfig.network` at trigger time (`resolveDeploymentRequest`), so it is sealed in the
release manifest and visible to the dry-run.

| Mode       | Network creation                                                           | Enforcement                                                                                                                                    |
| ---------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `platform` | The ordinary platform network/overlay.                                     | Rules name the configured egress interface; Docker's NAT remains.                                                                              |
| `static`   | A per-service bridge (`deployer-egress-<service>`) or the project overlay. | A `DEPLOYER-EG-…` chain in `DOCKER-USER` allows established/related, DNS to the configured resolvers and the named CIDRs, then drops the rest. |
| `none`     | Created with `Internal: true`.                                             | The engine has no external route; the chain also drops forwarded traffic.                                                                      |

The plan and the exact iptables program are pure (`shared/core/modules/egress/workload-egress.ts`);
`packages/docker` executes them (`EgressFirewall`). A static boundary with no scoping selector or
no destinations is refused before a container starts, because "allow everything" labelled
`static` is worse than a failed deploy. The dry-run result carries the resolved mode,
interface, subnet and enforcement kind.

Configuration knobs (operator values, not secrets):

- `DEPLOYER_EGRESS_INTERFACE` — default egress interface (`eth0`).
- `DEPLOYER_EGRESS_STATIC_DESTINATIONS` — comma-separated CIDRs merged into the static allow-list.
- `DEPLOYER_SBOM_DIR` — where SBOM documents are persisted (default `<cwd>/.deployer/sbom`).

## 2. DNS providers and apex record planning

`dns_providers` now has a typed `DnsProviderConfig` and `DnsProviderCredentials`. Route 53 is
registered beside Cloudflare; it signs requests with SigV4 (`route53-sigv4.ts`), parses the XML
API (`route53-xml.ts`) and writes ALIAS records when the caller supplies the target hosted zone id.

Apex planning is provider-aware (`project/modules/domain/services/domain-record-plan.ts`):

- subdomain + hostname → `CNAME`;
- apex + Cloudflare → `CNAME` (Cloudflare flattens it);
- apex + Route 53 + target zone id → `ALIAS`;
- apex + a target that cannot be an alias → the caller resolves addresses and the planner writes
  `A`/`AAAA` (CNAME flattening);
- apex + a provider with no flattening story → refused with the reason, never an illegal CNAME.

## 3. SBOM and cosign verification

`builderConfig.supplyChain` (`enabled`, `sbom`, `cosign`, `identities`, `issuers`) is sealed into
`runtimeRunnerOptions` and carried with the build.

After the image is built/pushed and its digest is recorded, `RegistryPublisher`:

1. runs `syft <image> -o spdx-json` when available, otherwise writes an honest image-only SPDX
   document (`generator: image-inspect`, one package) — the image identity is real even when the
   package inventory is absent;
2. persists the document under `DEPLOYER_SBOM_DIR` and records its SHA-256;
3. runs `cosign verify` and `cosign verify-attestation --type spdxjson` (local images use
   `--local-image`);
4. merges the evidence into `release_manifest.supplyChain` and upserts a row in
   `docker_image_sboms` (migration `0118`).

`sbom: required` refuses a release whose document could not be generated/persisted;
`cosign: required` refuses when the signature or attestation is not verified. `warn` records the
result and lets the deploy continue; `off` skips that half. The deploy dry-run exposes the policy
and the live release's last evidence, and the release plan is the source the dashboard reads.

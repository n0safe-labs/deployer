# Email notifications and the SMTP transport

> **Status:** transport and channel implemented on `rewrite-v3`; the dashboard editor is a
> follow-up. **Scope:** `apps/api/shared/src/core/modules/notifications/channels/smtp.ts`,
> `channels/email-adapter.ts`, the channel store, and the `SMTP_*` environment contract.

## What exists

| Piece | Where |
| --- | --- |
| SMTP client (net/tls, EHLO, STARTTLS, AUTH) | `notifications/channels/smtp.ts` |
| Email adapter (`kind: 'email'`) | `notifications/channels/email-adapter.ts` |
| Recipients (non-secret) | `notification_channels.config.recipients: string[]` |
| Dispatcher wiring | `NotificationsModule` registers the adapter; `NotificationDispatcher` still owns filters, cooldowns and the delivery ledger |
| Env contract | `packages/config/env/src/index.ts` (`SMTP_*`) |

An `email` channel renders the notification title, body and link as
`multipart/alternative` (plain text + HTML). The plain-text part is the fallback for
clients that do not render HTML. Every value is escaped: event payload and service
names are untrusted input.

## Environment

| Variable | Required | Meaning |
| --- | --- | --- |
| `SMTP_HOST` | yes, to enable email | Hostname or IP of the relay. Absent means the feature is off. |
| `SMTP_PORT` | no | Defaults to `465` for implicit TLS, `587` for STARTTLS, `25` for plaintext. |
| `SMTP_SECURE` | no | `true` = TLS from the first byte (usually 465). Default `false`. |
| `SMTP_STARTTLS` | no | `true` = issue STARTTLS after EHLO (usually 587). Defaults to the opposite of `SMTP_SECURE`. |
| `SMTP_USER` / `SMTP_PASS` | together | AUTH credentials. Both or neither; one alone is a misconfiguration. `SMTP_PASS_FILE` works through the normal Docker-secret mechanism. |
| `SMTP_FROM` | yes, with a host | `alerts@example.com` or `Deployer <alerts@example.com>`. |
| `SMTP_REPLY_TO` | no | Same mailbox syntax as `SMTP_FROM`. |

`SMTP_SECURE=true` together with `SMTP_STARTTLS=true` is refused: they are two
different ways to reach the same TLS endpoint, not two layers.

The compose API service should receive the same keys (empty values mean “unset”).
The shared block is `environment: &api-service-env` under `x-api-service-common` in
`infra/docker/compose/common/api/docker-compose.config.services.yml`; add them next
to the other optional integrations:

```yaml
    SMTP_HOST: ${SMTP_HOST:-}
    SMTP_PORT: ${SMTP_PORT:-}
    SMTP_SECURE: ${SMTP_SECURE:-}
    SMTP_STARTTLS: ${SMTP_STARTTLS:-}
    SMTP_USER: ${SMTP_USER:-}
    SMTP_PASS: ${SMTP_PASS:-}
    SMTP_FROM: ${SMTP_FROM:-}
    SMTP_REPLY_TO: ${SMTP_REPLY_TO:-}
```

## TLS and authentication

- **Implicit TLS** connects with `node:tls` and verifies the certificate chain and
  hostname. There is no environment switch to disable verification.
- **STARTTLS** upgrades the existing socket only after the server advertises
  `STARTTLS` and accepts the command. If it does not, delivery fails; the client
  never falls back to plaintext.
- **AUTH** is attempted only when both `SMTP_USER` and `SMTP_PASS` are set. PLAIN is
  preferred when advertised, LOGIN is the fallback; a server that advertises
  neither is a failed delivery, not an unauthenticated send.
- Plaintext (no TLS) is possible only by explicitly setting `SMTP_SECURE=false` and
  `SMTP_STARTTLS=false`. It exists for a loopback/dev relay.

## Delivery and failure behaviour

`email` participates in the existing dispatcher rules unchanged: a project/platform
channel must be enabled, its `eventTypes` filter must accept the event, one open
incident is deduplicated per `(channel, resourceKey)`, and the 15-minute cooldown
still applies. A test send writes a delivery row like any other channel.

Every attempt returns the normal `DeliveryOutcome`:

- missing `SMTP_HOST` → `delivered: false`, error `smtp_not_configured: …`;
- contradictory or invalid settings → `smtp_misconfigured: …` naming the rule;
- server rejection → `delivered: false` with the SMTP reply code (`statusCode`) and a
  phase-only message.
- accepted `DATA` → `delivered: true`, `statusCode: 250`.

Nothing is a silent success: an unconfigured transport fails the attempt and the
outbox retries it; the operator can see why in the delivery ledger.

The identity channel contract accepts `kind: 'email'` and `recipients`. The existing
integrations screen still omits email channels (its generic editor is a follow-up),
but `/settings/email` is the dedicated admin surface: it shows the read-only transport
state, edits the non-secret recipient list and enabled flag, and runs a real test send
through the same transport. A test send is recorded in the delivery ledger when the
email channel exists; an invalid recipient or missing SMTP configuration is reported
instead of guessing.

## Security limits

- The password and message body are never logged. SMTP errors report the phase and
  numeric status only; an AUTH rejection does not include the credential.
- From, Reply-To and every recipient are validated as mailboxes. CR/LF in an address,
  subject, display name or Message-ID is refused (header-injection prevention).
- Non-ASCII subjects and display names are RFC 2047 encoded. UTF-8 bodies are
  quoted-printable, so DATA stays 7-bit safe.
- DATA is CRLF-canonicalized and dot-stuffed; a body line cannot terminate the
  message early.
- Replies are bounded (16 KiB / 100 lines per reply), the message is capped at
  1 MiB, and every connect/read/write step has an inactivity timeout (10 s by
  default).
- HTML is generated from escaped pieces; a link becomes an anchor only when it is
  `http(s)://` or a same-origin `/path`. `javascript:`/protocol-relative links are
  dropped.
- Certificates are always verified; there is no “accept invalid cert” flag.

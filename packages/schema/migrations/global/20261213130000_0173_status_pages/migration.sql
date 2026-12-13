-- 0173_status_pages.sql
-- C09: public status pages — the page, its components, the incidents it
-- publishes, the append-only update ledger, subscribers and deliveries.
--
-- ── WHY ONE PAGE PER ROOT GROUP ────────────────────────────────────────────
-- `root_group_id` is unique and cascades: the page is a projection of one
-- top-level group, and deleting the group must delete its public face.
-- `slug` is the public URL segment (one DNS label: the regex plus the
-- 63-char cap), unique per tenant. `is_enabled` defaults false so a page
-- is drafted before it is published.
--
-- ── WHY SOFT REFERENCES ────────────────────────────────────────────────────
-- `status_page_components.service_id` has no FK: services are project-owned
-- and a component is hidden (`is_shown`) or renamed instead of cascading
-- away when the service changes upstream. `status_page_incidents` and
-- `status_page_incident_updates` carry the folded public `incident_key`
-- (`service:<uuid>`); an update's `incident_id` is nullable so a key-only
-- update can be recorded before its incident row is folded.
--
-- ── WHY TOKEN HASHES ONLY ──────────────────────────────────────────────────
-- Subscriber confirm/unsubscribe links carry secrets in the URL. Only their
-- hashes are stored, so a leaked database cannot confirm or unsubscribe
-- anyone. The unsubscribe hash is globally unique so a link resolves
-- without knowing its page.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still
-- has the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "status_pages" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "root_group_id" uuid NOT NULL,
    "slug" text NOT NULL,
    "title" text DEFAULT '' NOT NULL,
    "message" text DEFAULT '' NOT NULL,
    "description" text DEFAULT '' NOT NULL,
    "is_enabled" boolean DEFAULT false NOT NULL,
    "created_by" text,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "status_pages_root_group_id_fk"
        FOREIGN KEY ("root_group_id") REFERENCES "groups"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "status_pages_created_by_fk"
        FOREIGN KEY ("created_by") REFERENCES "user"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "status_pages_slug_check"
        CHECK ("slug" ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length("slug") <= 63),
    CONSTRAINT "status_pages_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "status_pages_org_slug_uidx"
    ON "status_pages" ("organization_id", "slug");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "status_pages_root_group_uidx"
    ON "status_pages" ("root_group_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_pages_org_idx"
    ON "status_pages" ("organization_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "status_page_components" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "status_page_id" uuid NOT NULL,
    "service_id" uuid NOT NULL,
    "display_name" text,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "is_shown" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "status_page_components_status_page_id_fk"
        FOREIGN KEY ("status_page_id") REFERENCES "status_pages"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "status_page_components_page_service_uidx"
    ON "status_page_components" ("status_page_id", "service_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_page_components_page_sort_idx"
    ON "status_page_components" ("status_page_id", "sort_order");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "status_page_incidents" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "status_page_id" uuid NOT NULL,
    "incident_key" text NOT NULL,
    "title" text NOT NULL,
    "status" text NOT NULL,
    "severity" text DEFAULT 'action' NOT NULL,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "resolved_at" timestamp with time zone,
    "created_by" text,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "status_page_incidents_status_page_id_fk"
        FOREIGN KEY ("status_page_id") REFERENCES "status_pages"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "status_page_incidents_created_by_fk"
        FOREIGN KEY ("created_by") REFERENCES "user"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "status_page_incidents_status_check"
        CHECK ("status" IN ('investigating', 'identified', 'monitoring', 'resolved')),
    CONSTRAINT "status_page_incidents_severity_check"
        CHECK ("severity" IN ('blocking', 'action')),
    CONSTRAINT "status_page_incidents_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_page_incidents_page_status_idx"
    ON "status_page_incidents" ("status_page_id", "status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_page_incidents_incident_key_idx"
    ON "status_page_incidents" ("incident_key");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "status_page_incident_updates" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "status_page_id" uuid NOT NULL,
    "incident_id" uuid,
    "incident_key" text NOT NULL,
    "kind" text NOT NULL,
    "body" text NOT NULL,
    "author_user_id" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "status_page_incident_updates_status_page_id_fk"
        FOREIGN KEY ("status_page_id") REFERENCES "status_pages"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "status_page_incident_updates_incident_id_fk"
        FOREIGN KEY ("incident_id") REFERENCES "status_page_incidents"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "status_page_incident_updates_kind_check"
        CHECK ("kind" IN ('investigating', 'identified', 'monitoring', 'resolved', 'note'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_page_incident_updates_page_created_idx"
    ON "status_page_incident_updates" ("status_page_id", "created_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_page_incident_updates_key_created_idx"
    ON "status_page_incident_updates" ("incident_key", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "status_page_subscribers" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "status_page_id" uuid NOT NULL,
    "channel" text NOT NULL,
    "address" text NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "confirm_token_hash" text NOT NULL,
    "unsubscribe_token_hash" text NOT NULL,
    "confirm_expires_at" timestamp with time zone NOT NULL,
    "confirmed_at" timestamp with time zone,
    "unsubscribed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "status_page_subscribers_status_page_id_fk"
        FOREIGN KEY ("status_page_id") REFERENCES "status_pages"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "status_page_subscribers_channel_check"
        CHECK ("channel" IN ('email', 'webhook')),
    CONSTRAINT "status_page_subscribers_status_check"
        CHECK ("status" IN ('pending', 'confirmed', 'unsubscribed'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "status_page_subscribers_page_channel_address_uidx"
    ON "status_page_subscribers" ("status_page_id", "channel", "address");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "status_page_subscribers_unsubscribe_token_uidx"
    ON "status_page_subscribers" ("unsubscribe_token_hash");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_page_subscribers_confirm_token_idx"
    ON "status_page_subscribers" ("confirm_token_hash");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_page_subscribers_page_status_idx"
    ON "status_page_subscribers" ("status_page_id", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "status_page_deliveries" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "subscriber_id" uuid NOT NULL,
    "incident_update_id" uuid,
    "attempt" integer DEFAULT 1 NOT NULL,
    "response_status" integer,
    "error" text,
    "delivered_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "status_page_deliveries_subscriber_id_fk"
        FOREIGN KEY ("subscriber_id") REFERENCES "status_page_subscribers"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "status_page_deliveries_incident_update_id_fk"
        FOREIGN KEY ("incident_update_id") REFERENCES "status_page_incident_updates"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_page_deliveries_subscriber_created_idx"
    ON "status_page_deliveries" ("subscriber_id", "created_at" DESC);

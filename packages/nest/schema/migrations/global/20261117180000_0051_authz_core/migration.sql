CREATE TABLE "authz_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"scope_kind" text NOT NULL,
	"permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"label" text,
	"description" text,
	"color" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "authz_roles_kind_check" CHECK ("kind" in ('system', 'custom'))
);
--> statement-breakpoint

CREATE TABLE "authz_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"role_id" uuid,
	"permissions" jsonb,
	"effect" text NOT NULL,
	"scope_type" text NOT NULL,
	"scope_id" text,
	"scope_selector" jsonb,
	"condition" jsonb,
	"source" text NOT NULL,
	"granted_by" text,
	"dedupe_key" text,
	"not_before" timestamp,
	"expires_at" timestamp,
	"revoked_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "authz_grants_role_xor_permissions" CHECK (num_nonnulls("role_id", "permissions") = 1),
	CONSTRAINT "authz_grants_effect_check" CHECK ("effect" in ('allow', 'deny'))
);
--> statement-breakpoint

CREATE TABLE "authz_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mode" text DEFAULT 'shadow' NOT NULL,
	"effect" text NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"match" jsonb NOT NULL,
	"condition" jsonb,
	"requirements" jsonb,
	"limit" jsonb,
	"builtin" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "authz_policies_mode_check" CHECK ("mode" in ('off', 'shadow', 'enforce')),
	CONSTRAINT "authz_policies_effect_check" CHECK ("effect" in ('deny', 'require', 'limit'))
);
--> statement-breakpoint

ALTER TABLE "authz_grants" ADD CONSTRAINT "authz_grants_role_id_authz_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."authz_roles"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint

ALTER TABLE "authz_grants" ADD CONSTRAINT "authz_grants_granted_by_user_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint

CREATE UNIQUE INDEX "authz_roles_scope_name_idx" ON "authz_roles" USING btree ("scope_kind","name");
--> statement-breakpoint

CREATE INDEX "authz_roles_kind_idx" ON "authz_roles" USING btree ("kind");
--> statement-breakpoint

CREATE UNIQUE INDEX "authz_grants_dedupe_key_idx" ON "authz_grants" USING btree ("dedupe_key") WHERE "dedupe_key" is not null;
--> statement-breakpoint

CREATE INDEX "authz_grants_subject_live_idx" ON "authz_grants" USING btree ("subject_type","subject_id") WHERE "revoked_at" is null;
--> statement-breakpoint

CREATE INDEX "authz_grants_scope_live_idx" ON "authz_grants" USING btree ("scope_type","scope_id") WHERE "revoked_at" is null;
--> statement-breakpoint

CREATE INDEX "authz_grants_role_idx" ON "authz_grants" USING btree ("role_id");
--> statement-breakpoint

CREATE INDEX "authz_policies_priority_idx" ON "authz_policies" USING btree ("enabled","priority");

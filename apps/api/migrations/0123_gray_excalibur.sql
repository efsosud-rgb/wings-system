DROP INDEX "lead_events_lead_idx";--> statement-breakpoint
DROP INDEX "client_project_stages_project_slot_idx";--> statement-breakpoint
ALTER TABLE "lead_events" ADD COLUMN "tenant_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "client_project_stages" ADD COLUMN "tenant_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
-- Existing rows take the tenant of their parent, not the column default.
UPDATE "lead_events" t SET "tenant_id" = p."tenant_id" FROM "leads" p WHERE p."id" = t."lead_id" AND t."tenant_id" <> p."tenant_id";--> statement-breakpoint
UPDATE "client_project_stages" t SET "tenant_id" = p."tenant_id" FROM "client_projects" p WHERE p."id" = t."project_id" AND t."tenant_id" <> p."tenant_id";--> statement-breakpoint
ALTER TABLE "lead_events" ADD CONSTRAINT "lead_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_project_stages" ADD CONSTRAINT "client_project_stages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_events_lead_idx" ON "lead_events" USING btree ("tenant_id","lead_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "client_project_stages_project_slot_idx" ON "client_project_stages" USING btree ("tenant_id","project_id","slot");
DROP INDEX "marketing_insight_runs_schedule_week_uq";--> statement-breakpoint
DROP INDEX "lead_tracking_links_code_uq";--> statement-breakpoint
DROP INDEX "leads_source_external_uq";--> statement-breakpoint
DROP INDEX "leads_rd_deal_uq";--> statement-breakpoint
DROP INDEX "meta_leadgen_events_leadgen_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "marketing_insight_runs_schedule_week_uq" ON "marketing_insight_runs" USING btree ("tenant_id","kind","week_key") WHERE trigger = 'schedule';--> statement-breakpoint
CREATE UNIQUE INDEX "lead_tracking_links_code_uq" ON "lead_tracking_links" USING btree ("tenant_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "leads_source_external_uq" ON "leads" USING btree ("tenant_id","source","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "leads_rd_deal_uq" ON "leads" USING btree ("tenant_id","rd_deal_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meta_leadgen_events_leadgen_uq" ON "meta_leadgen_events" USING btree ("tenant_id","leadgen_id");
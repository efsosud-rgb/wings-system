-- The correction request pointed at an entry and the entry pointed back at the
-- correction with loose ids: a request could name another person's entry, and
-- nothing stopped two pending corrections for the same entry (two approvals,
-- two credits). The foreign keys are NOT VALID so no stored row is re-checked
-- and the migration never fails on legacy data; every new row is checked. The
-- partial unique index keeps one pending correction per entry.
ALTER TABLE "time_adjustments" ADD CONSTRAINT "time_adjustments_related_entry_id_time_entries_id_fk" FOREIGN KEY ("related_entry_id") REFERENCES "public"."time_entries"("id") ON DELETE restrict ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_adjustment_id_time_adjustments_id_fk" FOREIGN KEY ("adjustment_id") REFERENCES "public"."time_adjustments"("id") ON DELETE restrict ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE UNIQUE INDEX "time_adjustments_pending_entry_uq" ON "time_adjustments" USING btree ("related_entry_id") WHERE status = 'pending' and related_entry_id is not null;

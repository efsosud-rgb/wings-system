-- The WhatsApp state columns were free text: a typo ("Encerrada", "encerrada ")
-- silently took a conversation out of the seller's queue. These checks pin the
-- values the code already writes (packages/shared). NOT VALID: the rule applies
-- to every new row, and the rows already stored are not re-checked, so the
-- migration never fails on legacy data and touches no row.
ALTER TABLE "wa_calls" ADD CONSTRAINT "wa_calls_direction_check" CHECK ("wa_calls"."direction" in ('in', 'out')) NOT VALID;--> statement-breakpoint
ALTER TABLE "wa_calls" ADD CONSTRAINT "wa_calls_status_check" CHECK ("wa_calls"."status" in ('dialing', 'ringing', 'accepted', 'completed', 'rejected', 'missed', 'failed')) NOT VALID;--> statement-breakpoint
ALTER TABLE "wa_conversations" ADD CONSTRAINT "wa_conversations_status_check" CHECK ("wa_conversations"."status" in ('open', 'closed')) NOT VALID;--> statement-breakpoint
ALTER TABLE "wa_conversations" ADD CONSTRAINT "wa_conversations_attendance_check" CHECK ("wa_conversations"."attendance" in ('sofia', 'waiting_seller', 'waiting_human', 'with_person', 'closed')) NOT VALID;--> statement-breakpoint
ALTER TABLE "wa_messages" ADD CONSTRAINT "wa_messages_direction_check" CHECK ("wa_messages"."direction" in ('in', 'out')) NOT VALID;--> statement-breakpoint
ALTER TABLE "wa_messages" ADD CONSTRAINT "wa_messages_author_check" CHECK ("wa_messages"."author" in ('contact', 'employee', 'sofia', 'system', 'app')) NOT VALID;--> statement-breakpoint
ALTER TABLE "wa_messages" ADD CONSTRAINT "wa_messages_status_check" CHECK ("wa_messages"."status" is null or "wa_messages"."status" in ('pending', 'sent', 'delivered', 'read', 'played', 'failed')) NOT VALID;

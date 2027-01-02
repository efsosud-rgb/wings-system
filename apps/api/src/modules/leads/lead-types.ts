import type { Database } from '../../db/client.js';
import type { leads } from '../../db/schema/index.js';

export type LeadRow = typeof leads.$inferSelect;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type Executor = Database | Tx;

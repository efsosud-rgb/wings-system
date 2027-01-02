-- Read-only check for the two old migrations that ran without a tenant filter
-- (audit 04/11/2026: findings 026-A01 and 026-A02). Nothing here writes.
--
-- Run it against a copy of the database, or through the read-only role:
--   wings-staging-sql --file docs/migracoes/026-a01-a02-verificacao.sql
-- Every query answers with ids and counts only, never names, phones or e-mails.
--
-- 026-A01 (apps/api/migrations/0065_crm_nucleo.sql:98-131) copied leads into
-- `crm_contacts` without `tenant_id`; the column fell to the default tenant.
-- 026-A02 (0065:150 and 0070:13) deleted the distribution rotation without a
-- tenant filter (0065 with no WHERE at all). A deletion leaves no audit row,
-- so the second block can only show the rotation as it stands today: a tenant
-- with an empty rotation is where the rebuilt list never came back.

-- ---------------------------------------------------------------------------
-- 026-A01, query 1: a contact tied to a lead of another tenant.
-- Expected on a healthy database: no rows.
-- ---------------------------------------------------------------------------
SELECT
  lc.lead_id,
  l.tenant_id AS lead_tenant_id,
  lc.contact_id,
  c.tenant_id AS contact_tenant_id
FROM lead_contacts lc
JOIN leads l ON l.id = lc.lead_id
JOIN crm_contacts c ON c.id = lc.contact_id
WHERE l.tenant_id <> c.tenant_id
ORDER BY lc.lead_id, lc.contact_id
LIMIT 500;

-- ---------------------------------------------------------------------------
-- 026-A01, query 2: one contact serving leads from more than one tenant (the
-- "same phone, two companies, one contact" case). Expected: no rows.
-- ---------------------------------------------------------------------------
SELECT
  c.id AS contact_id,
  c.tenant_id AS contact_tenant_id,
  count(DISTINCT l.tenant_id) AS lead_tenants,
  count(DISTINCT l.id) AS lead_count
FROM crm_contacts c
JOIN lead_contacts lc ON lc.contact_id = c.id
JOIN leads l ON l.id = lc.lead_id
GROUP BY c.id, c.tenant_id
HAVING count(DISTINCT l.tenant_id) > 1
ORDER BY lead_tenants DESC, lead_count DESC
LIMIT 500;

-- ---------------------------------------------------------------------------
-- 026-A01, query 3: how many contacts and links are affected, in one number.
-- ---------------------------------------------------------------------------
SELECT
  (SELECT count(*)
     FROM lead_contacts lc
     JOIN leads l ON l.id = lc.lead_id
     JOIN crm_contacts c ON c.id = lc.contact_id
    WHERE l.tenant_id <> c.tenant_id) AS links_across_tenants,
  (SELECT count(*)
     FROM (
       SELECT c.id
         FROM crm_contacts c
         JOIN lead_contacts lc ON lc.contact_id = c.id
         JOIN leads l ON l.id = lc.lead_id
        GROUP BY c.id
       HAVING count(DISTINCT l.tenant_id) > 1
     ) shared) AS contacts_shared_across_tenants;

-- ---------------------------------------------------------------------------
-- 026-A02, query 1: the rotation as it stands, per tenant and pipeline. A
-- pipeline that exists in the product but has zero members is the trace of the
-- unfiltered DELETE in 0065 (or of nobody having the role after 0070).
-- ---------------------------------------------------------------------------
SELECT
  t.id AS tenant_id,
  p.pipeline,
  count(m.id) FILTER (WHERE m.active) AS active_members,
  count(m.id) FILTER (WHERE NOT m.active) AS paused_members,
  count(m.id) AS all_members
FROM tenants t
CROSS JOIN (VALUES ('expansao'), ('formatacao'), ('consultoria')) AS p(pipeline)
LEFT JOIN crm_distribution_members m
  ON m.tenant_id = t.id AND m.pipeline = p.pipeline
GROUP BY t.id, p.pipeline
ORDER BY t.id, p.pipeline;

-- ---------------------------------------------------------------------------
-- 026-A02, query 2: rotation rows that point at someone who is no longer an
-- active seller of that funnel (what 0070 pruned, per company). Expected on a
-- healthy database: no rows.
-- ---------------------------------------------------------------------------
SELECT
  m.tenant_id,
  m.pipeline,
  m.employee_id,
  m.active,
  e.status AS employee_status,
  r.key AS role_key
FROM crm_distribution_members m
JOIN employees e ON e.id = m.employee_id
LEFT JOIN roles r ON r.id = e.role_id
WHERE e.status <> 'active'
   OR (m.pipeline = 'formatacao' AND r.key IS DISTINCT FROM 'vendedor_formatacao')
ORDER BY m.tenant_id, m.pipeline, m.employee_id
LIMIT 500;

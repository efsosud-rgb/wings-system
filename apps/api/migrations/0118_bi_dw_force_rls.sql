-- 0060 enabled RLS on the dw tables but did not force it: PostgreSQL skips
-- policies for the table owner, so a connection that owns the schema (the
-- migration user, in the usual setup) reads every tenant. FORCE makes the
-- policy apply to the owner too. The app does not query `dw` yet; the panels
-- and the BI reads must set `app.tenant_sk` (or `app.ver_todos_tenants`) as
-- 0060 documents. Superusers still bypass RLS, so the test databases keep
-- working.
ALTER TABLE dw.fato_midia_diaria FORCE ROW LEVEL SECURITY;
ALTER TABLE dw.fato_conversao FORCE ROW LEVEL SECURITY;
ALTER TABLE dw.fato_negociacao FORCE ROW LEVEL SECURITY;
ALTER TABLE dw.fato_funil_diario FORCE ROW LEVEL SECURITY;
ALTER TABLE dw.fato_aprovacao_verba FORCE ROW LEVEL SECURITY;
ALTER TABLE dw.fato_diagnostico_quiz FORCE ROW LEVEL SECURITY;
ALTER TABLE dw.dim_marca FORCE ROW LEVEL SECURITY;
ALTER TABLE dw.dim_lead FORCE ROW LEVEL SECURITY;

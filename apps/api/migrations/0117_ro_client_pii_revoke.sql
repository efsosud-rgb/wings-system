-- 0037 granted the read-only staging role (wings_ro) the whole client record,
-- including the partners' CPF/RG/address/e-mail/mobile, the contacts' e-mail
-- and WhatsApp, the witnesses' CPF and the contract values. The staging SQL
-- tool does not need those to check the record: it keeps the company row and
-- the business/plan tables, and loses the personal and financial ones. This
-- only changes privileges, never data, and a GRANT puts them back. Guarded:
-- the role does not exist on production, locally or in the throwaway test
-- databases.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wings_ro') THEN
    REVOKE SELECT ON "client_partners", "client_contacts", "client_contracts",
      "client_signatures", "client_witnesses" FROM wings_ro;
  END IF;
END
$$;

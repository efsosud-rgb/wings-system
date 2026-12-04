import { isValidCpf } from '@wings/shared';
import { eq, sql } from 'drizzle-orm';
import { createInviteLink } from '../modules/auth/credentials-service.js';
import { createCpfCrypto } from '../lib/cpf-crypto.js';
import { hashPassword } from '../lib/password.js';
import { createDb } from './client.js';
import { loadDotEnv } from './load-env.js';
import { employeeCredentials, employees, roles, sectors } from './schema/index.js';

/**
 * Creates the first Admin Master, which has no invite flow to rely on.
 *
 * Preferred (the person sets their own password, nobody else ever knows it):
 *   node dist/db/bootstrap-admin.js --email a@b.com --name "Nome" \
 *     --cpf 000.000.000-00 --phone 11999999999 --birth-date 1980-05-20 --invite
 *
 * Birth date and phone are required: the columns are NOT NULL and an invented
 * value would sit in the record looking like a real one, so they are not
 * defaulted to a placeholder.
 *
 * The invite link is printed only when asked for with `--print-link`, and that
 * way is for a terminal the operator controls: a container's output is kept in
 * its log, and the link is the credential that sets the password.
 *
 * A password chosen up front comes from `WINGS_BOOTSTRAP_PASSWORD` (never from
 * an argument: arguments show up in `ps`, the shell history and job logs):
 *   WINGS_BOOTSTRAP_PASSWORD='senha-bem-longa' node dist/db/bootstrap-admin.js ...
 *
 * Refuses to touch an existing employee, so re-running is safe.
 */
function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

async function main() {
  loadDotEnv();
  const email = arg('email');
  const fullName = arg('name');
  const cpf = arg('cpf');
  const password = process.env.WINGS_BOOTSTRAP_PASSWORD || undefined;
  const useInvite = flag('invite');
  const phone = (arg('phone') ?? '').replace(/\D/g, '');
  const birthDate = arg('birth-date');
  const cargo = arg('cargo') ?? 'Administrador do Sistema';

  if (arg('password') !== undefined) {
    throw new Error(
      '--password was removed: a password in an argument is visible to `ps`, the shell history and job logs. Use --invite, or set WINGS_BOOTSTRAP_PASSWORD.',
    );
  }
  if (!email || !fullName || !cpf) {
    throw new Error(
      'usage: --email <e> --name <n> --cpf <c> --phone <p> --birth-date YYYY-MM-DD [--cargo <c>] (--invite | WINGS_BOOTSTRAP_PASSWORD=<p>)',
    );
  }
  if (!phone) throw new Error('--phone is required');
  if (!birthDate) throw new Error('--birth-date is required');
  if (!useInvite && !password) {
    throw new Error('pass either --invite or WINGS_BOOTSTRAP_PASSWORD');
  }
  if (flag('print-link') && !useInvite) {
    throw new Error('--print-link only goes with --invite');
  }
  if (password && password.length < 12) {
    throw new Error('WINGS_BOOTSTRAP_PASSWORD must be at least 12 characters');
  }
  if (!isValidCpf(cpf)) throw new Error('CPF inválido');
  if (phone.length !== 10 && phone.length !== 11) throw new Error('telefone inválido');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
    throw new Error('birth date must be YYYY-MM-DD');
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set');
  const encryptionKey = process.env.CPF_ENCRYPTION_KEY;
  const indexKey = process.env.CPF_INDEX_KEY;
  if (!encryptionKey || !indexKey) throw new Error('CPF_ENCRYPTION_KEY/CPF_INDEX_KEY are not set');
  const baseUrl = process.env.APP_BASE_URL;
  if (useInvite && !baseUrl) throw new Error('APP_BASE_URL is not set');

  const { db, pool } = createDb(databaseUrl);
  const cpfCrypto = createCpfCrypto(encryptionKey, indexKey);

  const existing = await db.execute<{ id: string }>(
    sql`select id from employees where lower(email) = ${email.toLowerCase()} limit 1`,
  );
  if (existing.rows[0]) {
    await pool.end();
    // The address is personal data and this message lands in a container log:
    // the id identifies the record without carrying it.
    throw new Error(`employee already exists: ${existing.rows[0].id}`);
  }

  const role = await db.query.roles.findFirst({ where: eq(roles.key, 'admin_master') });
  const sector = await db.query.sectors.findFirst({ where: eq(sectors.slug, 'diretoria') });
  if (!role || !sector) {
    await pool.end();
    throw new Error('reference data missing — run db:seed first');
  }

  // The hash is made before the transaction, so the connection is not held for
  // as long as Argon2 takes.
  const passwordHash = password ? await hashPassword(password) : null;

  // The employee row and what lets them log in land together. Failing in
  // between would leave an active employee with no credential, and the next
  // run refuses that address, so the administrator would have to clean it by
  // hand in the database.
  const created = await db.transaction(async (tx) => {
    const [employee] = await tx
      .insert(employees)
      .values({
        fullName,
        cpfEncrypted: cpfCrypto.encrypt(cpf),
        cpfIndex: cpfCrypto.index(cpf),
        birthDate,
        phone,
        email: email.toLowerCase(),
        cargo,
        sectorId: sector.id,
        roleId: role.id,
        admissionDate: new Date().toISOString().slice(0, 10),
        status: 'active',
        isSectorManager: false,
      })
      .returning({ id: employees.id });
    if (!employee) throw new Error('failed to create employee');

    if (passwordHash) {
      await tx.insert(employeeCredentials).values({
        employeeId: employee.id,
        passwordHash,
        passwordSetAt: new Date(),
      });
    }
    return employee;
  });

  if (passwordHash) {
    await pool.end();
    console.warn(`admin master created: ${created.id}`);
    return;
  }

  // Invite mode: no password is stored; the person sets their own. The link is
  // made after the row is committed: it is a credential with its own expiry,
  // and can be made again later.
  const invite = await createInviteLink(db, { employeeId: created.id, baseUrl: baseUrl as string });
  await pool.end();
  console.warn(`admin master created: ${created.id}`);
  if (!invite) {
    console.warn('the invite could not be made; run node dist/db/invite-link.js --email <e>.');
    process.exitCode = 1;
    return;
  }

  // The link is a credential: a container's output lands in its log, so it is
  // printed only when the operator asks for it on a terminal they control.
  // Not printed, it is made again later by db/invite-link.ts.
  if (!flag('print-link')) {
    console.warn(
      'invite created; nothing printed. Send it with node dist/db/invite-link.js --email <e> --send, or run that with --print-link in a terminal you control.',
    );
    return;
  }
  console.warn('');
  console.warn(
    'Link de definição de senha (uso único). É uma credencial: não deixe esta saída em log de container.',
  );
  console.warn(invite.link);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

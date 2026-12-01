import { describe, expect, it } from 'vitest';
import { inviteMail, loginEmailChangedMail, resetMail } from './mailer.js';

/**
 * The account-recovery e-mails build HTML from a name and a link. The name may
 * come from RH, an import or a form, so it must not be able to change the markup
 * of the one channel that gets an account back.
 */

const HOSTILE_NAME = '<img src=x onerror="alert(1)">';
const ESCAPED_NAME = '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;';
const LINK = 'https://staging.wingssystem.online/auth/reset?token=abc&next="/entrar"';

describe('invite e reset e-mails', () => {
  it('escapes the name in the HTML but keeps it plain in the text part', () => {
    for (const mail of [
      inviteMail({ to: 'novo@example.test', name: HOSTILE_NAME, link: LINK, days: 7 }),
      resetMail({ to: 'novo@example.test', name: HOSTILE_NAME, link: LINK, minutes: 60 }),
    ]) {
      expect(mail.html).toContain(ESCAPED_NAME);
      expect(mail.html).not.toContain(HOSTILE_NAME);
      expect(mail.text).toContain(HOSTILE_NAME);
    }
  });

  it('escapes the link wherever it enters the HTML', () => {
    const mail = resetMail({
      to: 'novo@example.test',
      name: 'Ana',
      link: LINK,
      minutes: 60,
    });
    expect(mail.html).toContain(
      'href="https://staging.wingssystem.online/auth/reset?token=abc&amp;next=&quot;/entrar&quot;"',
    );
    // The same escaped address is the "copy and paste" fallback.
    expect(mail.html).toContain('token=abc&amp;next=&quot;/entrar&quot;</p>');
    expect(mail.html).not.toContain('next="/entrar"');
  });

  it('still escapes the name in the login-e-mail-changed warning', () => {
    const mail = loginEmailChangedMail({
      to: 'antigo@example.test',
      name: HOSTILE_NAME,
      at: new Date('2026-11-04T12:00:00.000Z'),
    });
    expect(mail.html).toContain(ESCAPED_NAME);
  });
});

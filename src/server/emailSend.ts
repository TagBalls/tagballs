
export interface EmailConfig {
  from: string | null;
  postal: string | null;
  replyTo: string | null;
  unsubMailto: string | null;
  /* the site's address for links (https://tagballs.example) */
  site: string;
  ses: { region: string; keyId: string; secret: string; configSet: string | null } | null;
  resend: { key: string } | null;
  /* Resend's webhook signing secret, and the SNS topic (its ARN) SES reports bounces and complaints to (emailHooks.ts) */
  resendHook: string | null;
  snsTopic: string | null;
}

const val = (v: string | undefined) => (v && v.trim() ? v.trim() : null);
export function emailConfigFrom(env: Record<string, string | undefined>, site = 'https://tagballs.example'): EmailConfig {
  const region = val(env.SES_REGION), keyId = val(env.SES_ACCESS_KEY_ID), secret = val(env.SES_SECRET_ACCESS_KEY);
  const resend = val(env.RESEND_API_KEY);
  return {
    from: val(env.EMAIL_FROM),
    postal: val(env.EMAIL_POSTAL),
    replyTo: val(env.EMAIL_REPLY_TO),
    unsubMailto: val(env.EMAIL_UNSUB_MAILTO),
    site: val(env.EMAIL_SITE) ?? site,
    ses: region && keyId && secret && /^[a-z]{2}(-[a-z]+)+-\d$/.test(region) ? { region, keyId, secret, configSet: val(env.SES_CONFIG_SET) } : null,
    resend: resend ? { key: resend } : null,
    resendHook: val(env.RESEND_WEBHOOK_SECRET),
    snsTopic: val(env.SES_SNS_TOPIC),
  };
}

/* ---------- the log: nothing leaves ---------- */

/* ---------- MIME, for SES's raw send ---------- */

/* ---------- AWS Signature Version 4 ---------- */

/* ---------- Amazon SES ---------- */

/* ---------- Resend ---------- */


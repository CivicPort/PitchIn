const num = (k: string, d: number) => {
  const v = process.env[k] ? Number(process.env[k]) : d
  if (!Number.isFinite(v) || v < 0) throw new Error(`${k} must be a number of 0 or more`)
  return v
}
/** Filled in from mail.env. Without it the app sends no email. */
function mailFrom(env: NodeJS.ProcessEnv) {
  if (!env.SMTP_HOST) return null
  const link = (env.PUBLIC_URL ?? '').replace(/\/+$/, '')
  if (!env.MAIL_FROM || !/^https?:\/\/[^/\s]+$/.test(link))
    throw new Error('mail.env needs MAIL_FROM, and PUBLIC_URL like https://pitchin.example.com')
  return {
    host: env.SMTP_HOST,
    port: num('SMTP_PORT', 587),
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    from: env.MAIL_FROM,
    link, // never taken from a request, because whoever sends one could point it anywhere
  }
}
export const USD = 100_000 // money units in a dollar
export const CENT = 1_000
export const config = {
  /** With DATABASE_CA, the certificate a hosted database gives out, the connection is encrypted and the server checked. */
  database: {
    connectionString: process.env.DATABASE_URL ?? 'postgres://pitchin:pitchin@127.0.0.1:55432/pitchin',
    ssl: process.env.DATABASE_CA ? { ca: process.env.DATABASE_CA } : undefined,
  },
  manyFamilies: process.env.FAMILIES === 'many', // see src/families.ts. Anything else is the home version, for one family
  mail: process.env.FAMILIES === 'many' ? mailFrom(process.env) : null,
  deviceDir: process.env.DEVICE_DIR || null, // see src/device.ts
  port: num('PORT', 3000),
  poolSize: num('POOL_SIZE', 15),
  proxies: num('PROXIES', 0), // how many stand in front of the app, so it can tell visitors apart. Too many lets them pretend
  secureCookies: process.env.SECURE_COOKIES === 'true',
  challengeSeconds: num('CHALLENGE_SECONDS', 24 * 3600),
  resultDeadlineSeconds: num('RESULT_DEADLINE_SECONDS', 7 * 24 * 3600),
  rebatePercent: num('REBATE_PERCENT', 15),
  maxAtStake: num('MAX_AT_STAKE_USD', 2_500) * USD,
  maxDaily: num('MAX_DAILY_USD', 5_000) * USD,
  maxEscrow: num('MAX_ESCROW_USD', 250_000) * USD,
  confirmFrom: num('CONFIRM_FROM_USD', 500) * USD,
  approveFrom: num('APPROVE_FROM_USD', 5_000) * USD,
  secondAdminFrom: num('SECOND_ADMIN_FROM_USD', 5_000) * USD,
  maxOpenOrders: num('MAX_OPEN_ORDERS', 50),
}
// Taker fee rates in hundredths, as published by Polymarket on 2026-12-29. The first two are our own and cost nothing.
export const categories: Record<string, number> = {
  Self: 0, // bets about someone in the family
  Education: 0,
  Sports: 5,
  Elections: 5,
  Finance: 5,
  Tech: 5,
  Other: 5,
  'Other politics': 1,
  'Other crypto': 1,
  Culture: 1,
  Weather: 1,
  Economics: 1,
  Geopolitics: 0,
}

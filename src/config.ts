const num = (k: string, d: number) => {
  const v = process.env[k] ? Number(process.env[k]) : d
  if (!Number.isFinite(v) || v < 0) throw new Error(`${k} must be a number of 0 or more`)
  return v
}
export const USD = 100_000 // money units in a dollar
export const CENT = 1_000
export const config = {
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://pitchin:pitchin@127.0.0.1:55432/pitchin',
  manyFamilies: process.env.FAMILIES === 'many', // see src/families.ts. Anything else is the home version, for one family
  port: num('PORT', 3000),
  poolSize: num('POOL_SIZE', 15),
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
// Taker fee rates in hundredths, as published by Polymarket on 2026-12-29.
export const categories: Record<string, number> = {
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

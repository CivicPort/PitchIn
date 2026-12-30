// The email address each parent logs in with, when one copy holds many families. Kids only ever have a name.
import { one, Oops, platform, platformTx, type Family } from './db.ts'
import { familyById } from './families.ts'

export const TAKEN = 'Someone already uses this email address. Log in with it, or use another one.'

/** Whose address this is, in any family. */
export async function parentWith(email: string) {
  const found = await one(platform, 'select family_id, user_id from parent_emails where email=$1', [
    email.trim().toLowerCase(),
  ])
  const family = found && (await familyById(found.family_id)) // not when the family was deleted
  return family ? { family: family as Family, user: found.user_id as number } : undefined
}
export const emailOf = async (family: Family, user: number) =>
  (
    await one(platform, 'select email from parent_emails where family_id=$1 and user_id=$2', [
      family.id,
      user,
    ])
  )?.email as string | undefined

/**
 * Gives a parent this address, or none. The family's own address follows along if it was the same one. Someone who only
 * says they are a parent must not fill it in, because links for parents without an address go there.
 */
export const saveEmail = (family: Family, user: number, email: string | null, isAdmin: boolean) =>
  platformTx(async db => {
    const old = (
      await one(db, 'delete from parent_emails where family_id=$1 and user_id=$2 returning email', [
        family.id,
        user,
      ])
    )?.email
    if (email) {
      // An address in a deleted family can be used again.
      const { rowCount } = await db.query(
        `insert into parent_emails as p (email, family_id, user_id) values ($1,$2,$3)
          on conflict (email) do update set family_id=$2, user_id=$3
            where exists(select 1 from families f where f.id=p.family_id and f.deleted_at is not null)`,
        [email, family.id, user],
      )
      if (!rowCount) throw new Oops(TAKEN, 409)
    }
    if (isAdmin)
      await db.query('update families set email=$2 where id=$1 and (email is null or lower(email)=$3)', [
        family.id,
        email,
        old ?? null,
      ])
  })

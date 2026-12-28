/**
 * Chief administrators: `ADMIN_TELEGRAM_ID`, who also gets the approval cards,
 * and any more in `SUPERADMIN_TELEGRAM_IDS`, comma separated. They come from
 * the environment only, so nobody can be made or unmade one from inside.
 */
export function ownerIds(env: NodeJS.ProcessEnv = process.env): string[] {
  const listed = `${env.ADMIN_TELEGRAM_ID ?? ""},${env.SUPERADMIN_TELEGRAM_IDS ?? ""}`.split(",").map((id) => id.trim());
  return [...new Set(listed)].filter((id) => /^\d+$/.test(id));
}

export const isOwner = (telegramUserId: string): boolean => ownerIds().includes(telegramUserId);

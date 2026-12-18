/** Game invitations can be answered for five minutes. */
export const INVITE_TTL_MS = 5 * 60_000;

export function isInviteExpired(createdAt: string | number | Date, now = Date.now()) {
  const created = new Date(createdAt).getTime();
  return Number.isFinite(created) && now - created >= INVITE_TTL_MS;
}

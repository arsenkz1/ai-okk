import { hasRole, type Access, type BotRole } from "../bot/access";

/**
 * Switches of the Mini App. It is rolled out the same way the bot keyboards
 * were: a global flag, then an optional list of roles.
 */

export const WEBAPP_PATH = "/app/";

const ENABLED_VALUES = new Set(["true", "1", "yes", "on"]);
const KNOWN_ROLES: ReadonlySet<string> = new Set<BotRole>(["admin", "rop", "teamlead", "manager"]);

/**
 * `WEBAPP_URL`, else the domain Railway assigned to the service. Null when
 * neither gives an https address: Telegram opens nothing else.
 */
export function webAppUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env.WEBAPP_URL?.trim();
  if (configured) return /^https:\/\/\S+$/.test(configured) ? configured : null;
  const domain = env.RAILWAY_PUBLIC_DOMAIN?.trim();
  return domain ? `https://${domain}${WEBAPP_PATH}` : null;
}

const isOn = (value: string | undefined): boolean => ENABLED_VALUES.has((value ?? "").trim().toLowerCase());

export function webAppEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return isOn(env.WEBAPP_ENABLED);
}

/**
 * `WEBAPP_ROLES`, comma separated; empty means everyone. A list with nothing
 * but typos opens the app to nobody rather than to everybody.
 */
function rolloutRoles(env: NodeJS.ProcessEnv): BotRole[] | null {
  const parts = (env.WEBAPP_ROLES ?? "").split(",").map((part) => part.trim().toLowerCase()).filter(Boolean);
  return parts.length === 0 ? null : parts.filter((part): part is BotRole => KNOWN_ROLES.has(part));
}

export function webAppEnabledFor(access: Access, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!webAppEnabled(env) || access.roles.size === 0) return false;
  const roles = rolloutRoles(env);
  return roles === null || hasRole(access, ...roles);
}

/**
 * `BOT_MENU_IN_APP`: the bot's menu drops the buttons the app has screens for.
 * Only for people who can open the app, so nobody is left without either.
 */
export function menuMovedToApp(access: Access, env: NodeJS.ProcessEnv = process.env): boolean {
  return isOn(env.BOT_MENU_IN_APP) && webAppUrl(env) !== null && webAppEnabledFor(access, env);
}

/** `BOT_COMMANDS_IN_APP`: the next stage, the commands of those buttons go too. Does nothing on its own. */
export function commandsMovedToApp(access: Access, env: NodeJS.ProcessEnv = process.env): boolean {
  return isOn(env.BOT_COMMANDS_IN_APP) && menuMovedToApp(access, env);
}

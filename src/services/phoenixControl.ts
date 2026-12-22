import { prisma } from "../config/database";
import { recordChange, type Actor, type ChangesDatabase } from "./adminChanges";
import {
  effectiveDailyLimit,
  getInactivityMovementSwitch,
  setInactivityDailyCap,
  setInactivityDailyLimit,
  setInactivityMovementPaused,
  type InactivityMovementSwitchDatabase,
  type InactivityMovementSwitchState,
} from "./inactivityMovementSwitch";

/** The operator's Phoenix controls, logged; used by the bot and the Mini App. */

type PhoenixDatabase = InactivityMovementSwitchDatabase & ChangesDatabase;

const switchText = (state: InactivityMovementSwitchState): string => (state.paused ? "off" : "on");
const capText = (state: InactivityMovementSwitchState): string => (state.dailyCapDisabled ? "off" : String(effectiveDailyLimit(state)));

async function logged<T extends InactivityMovementSwitchState>(actor: Actor, db: PhoenixDatabase, change: () => Promise<T>): Promise<T> {
  const before = await getInactivityMovementSwitch(db);
  const after = await change();
  await recordChange(actor, { action: "phoenix", before: switchText(before), after: switchText(after) }, db);
  // Switching on may lift the cap, so both are compared every time.
  await recordChange(actor, { action: "phoenix_limit", before: capText(before), after: capText(after) }, db);
  return after;
}

export const switchPhoenix = (on: boolean, actor: Actor, db: PhoenixDatabase = prisma) => (
  logged(actor, db, () => setInactivityMovementPaused(!on, actor.telegramUserId, db))
);

export const switchPhoenixCap = (on: boolean, actor: Actor, db: PhoenixDatabase = prisma) => (
  logged(actor, db, () => setInactivityDailyCap(on, actor.telegramUserId, db))
);

export const setPhoenixLimit = (limit: number, actor: Actor, db: PhoenixDatabase = prisma) => (
  logged(actor, db, () => setInactivityDailyLimit(limit, actor.telegramUserId, db))
);

/**
 * Bot actions that have a screen in the app. The app does not list them among
 * the chat actions, and with `BOT_MENU_IN_APP` the bot's menu does not either.
 */
export const IN_APP: ReadonlySet<string> = new Set([
  "keldim", "davomat", "salary",
  "ask", "ask_manager", "rop_ask",
  "team", "team_rating", "team_mistakes", "team_manager",
  "teams", "all_rating", "all_mistakes", "rop_team_rating", "rop_team_mistakes", "rop_manager",
  "set_plan", "plans",
  "inactivity_status", "inactivity_switch", "inactivity_limit", "inactivity_on", "inactivity_off", "inactivity_lead",
  "managers", "manager_ids", "set_role", "set_teamlead", "add_to_team", "remove_from_team", "teams_list", "delete_team",
  "set_rate", "team_rate", "reset_code", "admins", "add_admin", "remove_admin", "rating_toggle", "rating_list",
]);

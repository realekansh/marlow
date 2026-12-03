export const publicCommands = [
  { command: "start", description: "Introduce the bot" },
  { command: "help", description: "Open the help guide" },
  { command: "ping", description: "Check Telegram API response time" },
  { command: "alive", description: "Show how long the bot has been running" },
  { command: "id", description: "Show user and chat IDs" },
];

export const ownerCommands = [
  { command: "stats", description: "Show bot statistics" },
  { command: "restart", description: "Restart the bot" },
];

export const groupCommands = [
  { command: "get", description: "Show a saved note" },
  { command: "notes", description: "List the group's saved notes" },
  { command: "filters", description: "List the group's saved filters" },
];

export const groupAdminCommands = [
  { command: "setwelcome", description: "Set the group welcome message" },
  { command: "welcome", description: "Preview or toggle welcomes" },
  { command: "resetwelcome", description: "Restore the default welcome" },
  { command: "save", description: "Save a note in this group" },
  { command: "clear", description: "Remove a note from this group" },
  { command: "filter", description: "Add or replace an automatic reply" },
  { command: "stop", description: "Remove an automatic reply" },
  { command: "pin", description: "Pin a replied message" },
  { command: "unpin", description: "Remove a pin" },
  { command: "unpinall", description: "Remove every pin after confirmation" },
  { command: "del", description: "Delete a replied message" },
  { command: "purge", description: "Delete a range of messages" },
  { command: "spurge", description: "Purge without a success notice" },
  { command: "purgefrom", description: "Mark the start of a purge" },
  { command: "purgeto", description: "Purge through the replied message" },
  { command: "approve", description: "Owner only. Grant a special permission" },
  {
    command: "unapprove",
    description: "Owner only. Revoke special permissions",
  },
  {
    command: "approved",
    description: "Owner only. List this group's special grants",
  },
];

/** The Chief of Staff's own settings. */
export type ChatSettingsRoute = { pathname: "/bot-settings"; params: { botId: string } };

export function chatSettingsRoute(chat: { botId?: string | null }): ChatSettingsRoute | null {
  return chat.botId ? { pathname: "/bot-settings", params: { botId: chat.botId } } : null;
}

/** What the conversation's title opens: the Chief of Staff's profile. */
export type ChatTitleRoute = {
  pathname: "/bot-profile";
  params: { botId: string; name: string };
};

export function chatTitleRoute(chat: {
  botId?: string | null;
  /** The bot's name, so its profile names it before the bot loads. */
  name?: string;
}): ChatTitleRoute | null {
  return chat.botId
    ? { pathname: "/bot-profile", params: { botId: chat.botId, name: chat.name ?? "" } }
    : null;
}

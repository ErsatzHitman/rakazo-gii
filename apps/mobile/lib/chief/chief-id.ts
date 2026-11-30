import { queryClient, rpcQuery } from "../query/query";

/** The Chief of Staff of the selected Space, for the places that act for it. Empty when it has none. */
export async function loadChiefId(): Promise<string> {
  const bots = await queryClient.fetchQuery(rpcQuery("bots/list"));
  return bots[0]?.id ?? "";
}

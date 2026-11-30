import { requireChatGPTUser } from "./chatgpt-auth";
import { billBasketShell } from "./shell";

export const dynamic = "force-dynamic";

export default async function Home() {
  await requireChatGPTUser("/");
  return <div dangerouslySetInnerHTML={{ __html: billBasketShell }} />;
}

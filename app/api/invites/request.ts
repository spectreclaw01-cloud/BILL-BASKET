export function inviteResponse(payload: object, status: number) {
  return Response.json(payload, { status, headers: { "Cache-Control": "no-store" } });
}

export async function readInviteRequest(request: Request, contentType: string): Promise<string | null> {
  if (request.headers.get("origin") !== new URL(request.url).origin) return null;
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== contentType) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > 1024) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

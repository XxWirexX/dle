import { buildMultipartResponse } from './multipart'
import type { DiscordFileAttachment } from './types'

// Après qu'on a répondu à une interaction (quel que soit le type de
// réponse), son jeton reste valable ~15 min pour poster des messages de
// suivi — utilisé pour publier la carte de partie publique pendant qu'on
// referme le message éphémère qui a servi au choix (voir handlers.ts,
// action 'guess-select').
export async function postFollowupMessage(
  applicationId: string,
  interactionToken: string,
  payload: Record<string, unknown>,
  files?: DiscordFileAttachment[],
): Promise<void> {
  const url = `https://discord.com/api/v10/webhooks/${applicationId}/${interactionToken}`

  if (files?.length) {
    const { contentType, body } = buildMultipartResponse(payload, files)
    await fetch(url, { method: 'POST', headers: { 'content-type': contentType }, body: new Uint8Array(body) })
    return
  }

  await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
}

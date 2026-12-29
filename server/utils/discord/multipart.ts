import type { DiscordFileAttachment } from './types'

// Discord accepte les pièces jointes sur une réponse d'interaction (initiale
// ou de mise à jour de message) via multipart/form-data, comme pour un
// message classique envoyé par un bot — une partie "payload_json" (le JSON
// habituel) plus une partie par fichier, référencée dans le JSON via
// `attachment://<nom>` (voir buildGameMessage/buildResultMessage).
export function buildMultipartResponse(payload: unknown, files: DiscordFileAttachment[]): { contentType: string, body: Buffer } {
  const boundary = `----dle${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`
  const CRLF = '\r\n'
  const parts: Buffer[] = []

  parts.push(Buffer.from(
    `--${boundary}${CRLF}Content-Disposition: form-data; name="payload_json"${CRLF}Content-Type: application/json${CRLF}${CRLF}${JSON.stringify(payload)}${CRLF}`,
  ))

  files.forEach((file, i) => {
    parts.push(Buffer.from(
      `--${boundary}${CRLF}Content-Disposition: form-data; name="files[${i}]"; filename="${file.name}"${CRLF}Content-Type: image/png${CRLF}${CRLF}`,
    ))
    parts.push(file.data)
    parts.push(Buffer.from(CRLF))
  })

  parts.push(Buffer.from(`--${boundary}--${CRLF}`))

  return { contentType: `multipart/form-data; boundary=${boundary}`, body: Buffer.concat(parts) }
}

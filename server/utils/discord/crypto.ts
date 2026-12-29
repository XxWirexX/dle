import { createPublicKey, verify } from 'node:crypto'

/**
 * Vérifie qu'une requête d'interaction vient bien de Discord (signature
 * Ed25519 sur `timestamp + corps brut`, clé publique de l'application —
 * portail développeur Discord). Sans ça, n'importe qui pourrait POST une
 * fausse interaction sur cette route et se faire passer pour un joueur.
 *
 * `crypto.verify` gère Ed25519 nativement depuis Node 12, pas besoin d'une
 * dépendance externe (tweetnacl, etc.) juste pour ça.
 */
export function verifyDiscordSignature(
  rawBody: string,
  signature: string,
  timestamp: string,
  publicKeyHex: string,
): boolean {
  try {
    const key = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(publicKeyHex, 'hex').toString('base64url') },
      format: 'jwk',
    })
    return verify(undefined, Buffer.from(timestamp + rawBody), key, Buffer.from(signature, 'hex'))
  } catch {
    return false
  }
}

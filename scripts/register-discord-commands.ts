/**
 * Enregistre (ou met à jour) les slash commands Discord globales (/dle,
 * /deviner) définies dans server/utils/discord/commands.ts — à relancer à la
 * main (`npm run discord:register-commands`) après toute modification de ce
 * fichier. Se fait une fois, pas à chaque déploiement : les commandes
 * globales mettent jusqu'à 1h à se propager partout une fois enregistrées.
 *
 * Utilise le grant OAuth2 "client credentials" (CLIENT_ID + CLIENT_SECRET,
 * déjà configurés pour l'Activity) plutôt qu'un token de bot dédié — Discord
 * l'accepte pour gérer les commandes d'une application.
 */
import 'dotenv/config'
import { DISCORD_COMMANDS } from '../server/utils/discord/commands'

async function main() {
  const clientId = process.env.DISCORD_CLIENT_ID
  const clientSecret = process.env.DISCORD_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new Error('DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET manquants dans .env')
  }

  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64')

  const tokenRes = await fetch('https://discord.com/api/v10/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${basicAuth}`,
    },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'applications.commands.update' }),
  })
  if (!tokenRes.ok) {
    throw new Error(`Échec de l'obtention du token Discord (${tokenRes.status}): ${await tokenRes.text()}`)
  }
  const { access_token: accessToken } = await tokenRes.json() as { access_token: string }

  const cmdRes = await fetch(`https://discord.com/api/v10/applications/${clientId}/commands`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(DISCORD_COMMANDS),
  })
  if (!cmdRes.ok) {
    throw new Error(`Échec de l'enregistrement des commandes (${cmdRes.status}): ${await cmdRes.text()}`)
  }
  const registered = await cmdRes.json() as { name: string }[]
  console.log(`${registered.length} commande(s) enregistrée(s) : ${registered.map((c) => c.name).join(', ')}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})

import { verifyDiscordSignature } from '~~/server/utils/discord/crypto'
import { InteractionType, ResponseType, interactionUser } from '~~/server/utils/discord/types'
import type { DiscordInteraction, DiscordInteractionResponse } from '~~/server/utils/discord/types'
import { handleAutocomplete, handleDleCommand, handleDevinerCommand, handleComponent, handleModalSubmit } from '~~/server/utils/discord/handlers'
import { buildMultipartResponse } from '~~/server/utils/discord/multipart'

/**
 * Point d'entrée unique des slash commands Discord (/dle, /deviner), des
 * boutons qu'elles postent (Rejoindre/Démarrer/Deviner/Abandonner/Rejouer)
 * et du modal ouvert par "Deviner" — voir
 * server/utils/discord/handlers.ts pour la logique de chaque action.
 *
 * Discord POST ici directement (pas de connexion Gateway/bot à faire
 * tourner) ; chaque requête est signée Ed25519 avec la clé publique de
 * l'application, vérifiée ci-dessous avant tout traitement — sans ça,
 * n'importe qui pourrait se faire passer pour un joueur Discord.
 */
export default defineEventHandler(async (event) => {
  const rawBody = await readRawBody(event) ?? ''
  const signature = getHeader(event, 'x-signature-ed25519')
  const timestamp = getHeader(event, 'x-signature-timestamp')
  const publicKey = useRuntimeConfig().discordPublicKey

  if (!publicKey || !signature || !timestamp || !verifyDiscordSignature(rawBody, signature, timestamp, publicKey)) {
    throw createError({ statusCode: 401, message: 'invalid request signature' })
  }

  const interaction = JSON.parse(rawBody) as DiscordInteraction

  if (interaction.type === InteractionType.PING) {
    return { type: ResponseType.PONG }
  }

  if (interaction.type === InteractionType.AUTOCOMPLETE) {
    return handleAutocomplete(interaction)
  }

  const user = interactionUser(interaction)
  if (!user) throw createError({ statusCode: 400, message: 'missing interaction user' })

  let result: DiscordInteractionResponse
  if (interaction.type === InteractionType.APPLICATION_COMMAND) {
    if (interaction.data?.name === 'dle') result = await handleDleCommand(interaction, user)
    else if (interaction.data?.name === 'deviner') result = await handleDevinerCommand(interaction, user)
    else throw createError({ statusCode: 400, message: 'unknown command' })
  } else if (interaction.type === InteractionType.MESSAGE_COMPONENT) {
    result = await handleComponent(interaction, user)
  } else if (interaction.type === InteractionType.MODAL_SUBMIT) {
    result = await handleModalSubmit(interaction, user)
  } else {
    throw createError({ statusCode: 400, message: 'unsupported interaction type' })
  }

  // Une pièce jointe (l'image du plateau) ne peut pas passer par une simple
  // réponse JSON — il faut repasser en multipart/form-data, comme pour un
  // message classique envoyé par un bot (voir multipart.ts).
  if (result.files?.length) {
    const { contentType, body } = buildMultipartResponse({ type: result.type, data: result.data }, result.files)
    setResponseHeader(event, 'content-type', contentType)
    return body
  }

  return result
})

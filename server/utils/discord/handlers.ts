import { getCachedGameSummaries, getCachedGamePlayData } from '~~/server/utils/gameCache'
import { findUserByDiscordId } from '~~/server/db/queries/users'
import { findGameIdBySlug, updateStats } from '~~/server/db/queries/stats'
import { discordSessionManager, searchCharacters, type DiscordPlayer, type DiscordSession, type DiscordAttempt, type DiscordGuessResult } from './sessionManager'
import { buildLobbyMessage, buildGameMessage, buildResultMessage, buildCancelledMessage, buildGuessModal, buildSearchResultsMessage, ephemeral } from './embeds'
import { renderBoardImage } from './boardImage'
import { postFollowupMessage } from './followup'
import { ResponseType, optionValue, focusedOption, modalValue } from './types'
import type { DiscordInteraction, DiscordUser, DiscordInteractionResponse } from './types'
import type { RoomMode } from '#shared/types/multiplayer'

// Centralise le rendu du plateau en image et son attachement — utilisé
// partout où une partie en cours ou son résultat est (re)posté.
function gameResponse(type: number, session: DiscordSession, lastAttempt: DiscordAttempt | null): DiscordInteractionResponse {
  const board = renderBoardImage(session)
  return {
    type,
    data: buildGameMessage(session, lastAttempt, board !== null),
    files: board ? [{ name: 'board.png', data: board }] : undefined,
  }
}

function resultResponse(session: DiscordSession, lastAttempt: DiscordAttempt | null, outOfAttempts: boolean): DiscordInteractionResponse {
  const board = renderBoardImage(session)
  return {
    type: ResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
    data: buildResultMessage(session, lastAttempt, outOfAttempts, board !== null),
    files: board ? [{ name: 'board.png', data: board }] : undefined,
  }
}

async function toDiscordPlayer(user: DiscordUser): Promise<DiscordPlayer> {
  const linked = await findUserByDiscordId(user.id)
  return {
    discordId: user.id,
    username: user.global_name || user.username,
    dleUserId: linked?.id ?? null,
    guessCount: 0,
  }
}

// Un compte DLE non lié ne fait pas échouer la partie — seules les stats de
// ce joueur ne sont pas enregistrées (voir DiscordPlayer.dleUserId).
async function recordDiscordStats(session: DiscordSession) {
  const gameRow = await findGameIdBySlug(session.slug)
  if (!gameRow) return
  for (const player of session.players.values()) {
    if (!player.dleUserId) continue
    const won = session.winnerId === player.discordId
    await updateStats(player.dleUserId, gameRow.id, { won, attempts: player.guessCount, isMultiplayer: true })
  }
}

function lastAttemptFor(session: DiscordSession, discordId: string): DiscordAttempt | null {
  if (session.mode === 'classic') return session.attempts.at(-1) ?? null
  return session.hardLastGuess.get(discordId) ?? null
}

export async function handleAutocomplete(interaction: DiscordInteraction) {
  const focused = focusedOption(interaction)
  const query = String(focused?.value ?? '').toLowerCase()
  const channelId = interaction.channel_id!

  if (focused?.name === 'jeu') {
    const games = await getCachedGameSummaries()
    const choices = games
      .filter((g) => g.name.toLowerCase().includes(query))
      .slice(0, 25)
      .map((g) => ({ name: g.name, value: g.slug }))
    return { type: ResponseType.AUTOCOMPLETE_RESULT, data: { choices } }
  }

  if (focused?.name === 'nom') {
    const session = discordSessionManager.getSession(channelId)
    const choices = session
      ? session.gameData.characters
        .filter((c) => c.name.toLowerCase().includes(query))
        .slice(0, 25)
        .map((c) => ({ name: c.name, value: String(c.id) }))
      : []
    return { type: ResponseType.AUTOCOMPLETE_RESULT, data: { choices } }
  }

  return { type: ResponseType.AUTOCOMPLETE_RESULT, data: { choices: [] } }
}

export async function handleDleCommand(interaction: DiscordInteraction, user: DiscordUser) {
  const channelId = interaction.channel_id!
  const slug = optionValue(interaction, 'jeu')
  const mode: RoomMode = optionValue(interaction, 'mode') === 'hard' ? 'hard' : 'classic'

  const gameData = slug ? await getCachedGamePlayData(slug) : null
  if (!gameData) return ephemeral('Jeu introuvable — choisis-en un dans la liste proposée par l\'autocomplétion.')

  const host = await toDiscordPlayer(user)
  const result = discordSessionManager.createSession(channelId, slug!, gameData, mode, host)
  if (!result.ok) return ephemeral(result.error)

  return { type: ResponseType.CHANNEL_MESSAGE_WITH_SOURCE, data: buildLobbyMessage(result.session) }
}

function finalizeGuess(session: DiscordSession, discordId: string, result: Extract<DiscordGuessResult, { ok: true }>): DiscordInteractionResponse {
  const lastAttempt = lastAttemptFor(session, discordId)
  if (result.gameOver) {
    recordDiscordStats(session).catch(() => {})
    return resultResponse(session, lastAttempt, result.outOfAttempts)
  }
  return gameResponse(ResponseType.CHANNEL_MESSAGE_WITH_SOURCE, session, lastAttempt)
}

async function respondToGuess(channelId: string, user: DiscordUser, characterId: number): Promise<DiscordInteractionResponse> {
  const result = discordSessionManager.makeGuess(channelId, user.id, characterId)
  if (!result.ok) return ephemeral(result.error)

  const session = discordSessionManager.getSession(channelId)!
  return finalizeGuess(session, user.id, result)
}

export async function handleDevinerCommand(interaction: DiscordInteraction, user: DiscordUser) {
  const channelId = interaction.channel_id!
  const characterId = Number(optionValue(interaction, 'nom'))
  if (!Number.isFinite(characterId)) {
    return ephemeral('Choisis un personnage dans la liste proposée par l\'autocomplétion.')
  }
  return respondToGuess(channelId, user, characterId)
}

// Soumission du modal de recherche ouvert par le bouton "Deviner" (voir
// handleComponent) — seul chemin de jeu pour qui n'a pas installé l'app,
// donc pas d'autocomplétion possible. Un modal ne pouvant pas en rouvrir un
// autre, un choix ambigu se fait sur un select posté en réponse (éphémère) :
// voir buildSearchResultsMessage et l'action 'guess-select' ci-dessous. Une
// seule correspondance ("Egwene" ne donnant qu'un résultat, contrairement à
// "Coco" qui en donnerait plusieurs) se soumet directement, sans étape en
// plus pour rien.
export async function handleModalSubmit(interaction: DiscordInteraction, user: DiscordUser) {
  const channelId = interaction.channel_id!
  const session = discordSessionManager.getSession(channelId)
  if (!session) return ephemeral('Aucune partie en cours ici.')

  const query = modalValue(interaction, 'nom') ?? ''
  const matches = searchCharacters(session, query)

  if (matches.length === 1) return respondToGuess(channelId, user, matches[0]!.id)

  return { type: ResponseType.CHANNEL_MESSAGE_WITH_SOURCE, data: buildSearchResultsMessage(query, matches) }
}

export async function handleComponent(interaction: DiscordInteraction, user: DiscordUser) {
  const channelId = interaction.channel_id!
  const customId = interaction.data?.custom_id ?? ''
  const action = customId.split(':')[1]

  if (action === 'join') {
    const player = await toDiscordPlayer(user)
    const result = discordSessionManager.joinSession(channelId, player)
    if (!result.ok) return ephemeral(result.error)
    return { type: ResponseType.UPDATE_MESSAGE, data: buildLobbyMessage(result.session) }
  }

  if (action === 'guess' || action === 'guess-retry') {
    const session = discordSessionManager.getSession(channelId)
    if (!session) return ephemeral('Aucune partie en cours ici.')
    if (discordSessionManager.currentTurnDiscordId(session) !== user.id) return ephemeral('Ce n\'est pas ton tour.')
    return buildGuessModal()
  }

  if (action === 'guess-select') {
    const characterId = Number(interaction.data?.values?.[0])
    if (!Number.isFinite(characterId)) return ephemeral('Sélection invalide.')

    const result = discordSessionManager.makeGuess(channelId, user.id, characterId)
    if (!result.ok) return ephemeral(result.error)

    const session = discordSessionManager.getSession(channelId)!
    const chosenName = session.gameData.characters.find((c) => c.id === characterId)?.name ?? '?'
    const response = finalizeGuess(session, user.id, result)

    // La carte de partie publique part en message de suivi (le select, lui,
    // est attaché au message éphémère — on ne peut éditer que celui-là
    // depuis cette interaction) pendant qu'on referme l'éphémère pour éviter
    // qu'il reste affiché avec un select périmé.
    const clientId = useRuntimeConfig().public.discordClientId
    postFollowupMessage(clientId, interaction.token, response.data ?? {}, response.files).catch(() => {})

    return { type: ResponseType.UPDATE_MESSAGE, data: { content: `✅ Deviné : **${chosenName}**`, embeds: [], components: [] } }
  }

  if (action === 'start') {
    const result = discordSessionManager.startSession(channelId, user.id)
    if (!result.ok) return ephemeral(result.error)
    return gameResponse(ResponseType.UPDATE_MESSAGE, result.session, null)
  }

  if (action === 'cancel') {
    const result = discordSessionManager.cancelSession(channelId, user.id)
    if (!result.ok) return ephemeral(result.error)
    return { type: ResponseType.UPDATE_MESSAGE, data: buildCancelledMessage() }
  }

  if (action === 'rematch') {
    const result = discordSessionManager.rematch(channelId, user.id)
    if (!result.ok) return ephemeral(result.error)
    return gameResponse(ResponseType.UPDATE_MESSAGE, result.session, null)
  }

  return ephemeral('Action inconnue.')
}

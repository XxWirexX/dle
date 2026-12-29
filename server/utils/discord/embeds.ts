import type { DiscordSession, DiscordAttempt } from './sessionManager'
import { ResponseType, EPHEMERAL_FLAG } from './types'

const COLOR_PLAYING = 0x3b82f6
const COLOR_WIN = 0x22c55e
const COLOR_LOSS = 0xef4444

function modeLabel(mode: DiscordSession['mode']): string {
  return mode === 'hard' ? 'difficile' : 'classique'
}

function playerLabel(session: DiscordSession, discordId: string): string {
  const player = session.players.get(discordId)
  const name = player?.username ?? '?'
  return discordId === session.hostId ? `👑 ${name}` : name
}

// Référencé par le nom donné au fichier joint (voir boardImage.ts + la route
// d'interactions qui construit le multipart) — Discord résout ce schéma
// vers la pièce jointe envoyée avec le message.
const BOARD_IMAGE_ATTACHMENT_URL = 'attachment://board.png'

// ─── Lobby (en attente de joueurs) ──────────────────────────────────────

export function buildLobbyMessage(session: DiscordSession) {
  const players = [...session.players.keys()]
  return {
    embeds: [{
      title: `🎮 DLE — ${session.gameData.name}`,
      description: `Mode **${modeLabel(session.mode)}**. En attente de joueurs…`,
      color: COLOR_PLAYING,
      fields: [{
        name: `Joueurs (${players.length}/8)`,
        value: players.map((id) => playerLabel(session, id)).join('\n'),
      }],
      footer: { text: 'L\'hôte peut démarrer dès que 2 joueurs ont rejoint.' },
    }],
    components: [{
      type: 1,
      components: [
        { type: 2, style: 3, label: 'Rejoindre', custom_id: 'dle:join' },
        { type: 2, style: 1, label: 'Démarrer', custom_id: 'dle:start', disabled: players.length < 2 },
        { type: 2, style: 4, label: 'Annuler', custom_id: 'dle:cancel' },
      ],
    }],
  }
}

// ─── Partie en cours ─────────────────────────────────────────────────────

export function buildGameMessage(session: DiscordSession, lastAttempt: DiscordAttempt | null, hasBoardImage: boolean) {
  const turnId = session.turnOrder.length > 0 ? session.turnOrder[session.currentTurnIndex] : null
  const remaining = session.gameData.maxAttempts - session.totalAttempts

  const descLines = [`Tour de **${turnId ? playerLabel(session, turnId) : '?'}** · Tentative ${session.totalAttempts}/${session.gameData.maxAttempts} (reste ${remaining})`]
  if (lastAttempt) {
    descLines.push(`Dernière tentative : **${lastAttempt.username}**${session.mode === 'classic' ? ` → ${lastAttempt.character.name}` : ''}`)
  }

  const embed: { title: string, description: string, color: number, image?: { url: string } } = {
    title: `🎮 DLE — ${session.gameData.name}`,
    description: descLines.join('\n'),
    color: COLOR_PLAYING,
  }
  if (hasBoardImage) embed.image = { url: BOARD_IMAGE_ATTACHMENT_URL }

  return {
    embeds: [embed],
    components: [{
      type: 1,
      components: [
        { type: 2, style: 1, label: 'Deviner', custom_id: 'dle:guess' },
        { type: 2, style: 4, label: 'Abandonner', custom_id: 'dle:cancel' },
      ],
    }],
  }
}

// Bouton "Deviner" plutôt que le seul /deviner : un slash command d'une
// User App n'est utilisable que par qui l'a installée sur son propre compte
// — un bouton sur le message, lui, est cliquable par n'importe qui qui voit
// la partie, installé ou non.
export function buildGuessModal() {
  return {
    type: ResponseType.MODAL,
    data: {
      custom_id: 'dle:guess-modal',
      title: 'Proposer un personnage',
      components: [{
        type: 1,
        components: [{
          type: 4,
          custom_id: 'nom',
          style: 1,
          label: 'Nom du personnage',
          placeholder: 'Ex : Monkey D. Luffy',
          required: true,
        }],
      }],
    },
  }
}

// ─── Fin de partie ───────────────────────────────────────────────────────

export function buildResultMessage(session: DiscordSession, lastAttempt: DiscordAttempt | null, outOfAttempts: boolean, hasBoardImage: boolean) {
  const target = session.gameData.characters.find((c) => c.id === session.targetId)!
  const won = !outOfAttempts && session.winnerId !== null

  const descLines = [`Le personnage était **${target.name}**.`]
  if (lastAttempt) descLines.push(`Dernière tentative : **${lastAttempt.username}**`)

  const fields = [{
    name: 'Récapitulatif',
    value: [...session.players.values()]
      .map((p) => `${playerLabel(session, p.discordId)} — ${p.guessCount} tentative(s)`)
      .join('\n'),
  }]

  const embed: { title: string, description: string, color: number, thumbnail: { url: string }, fields: typeof fields, image?: { url: string } } = {
    title: won
      ? `🏆 ${playerLabel(session, session.winnerId!)} a trouvé !`
      : '💀 Perdu — plus de tentatives',
    description: descLines.join('\n'),
    color: won ? COLOR_WIN : COLOR_LOSS,
    thumbnail: { url: target.imageUrl },
    fields,
  }
  if (hasBoardImage) embed.image = { url: BOARD_IMAGE_ATTACHMENT_URL }

  return {
    embeds: [embed],
    components: [{
      type: 1,
      components: [
        { type: 2, style: 1, label: 'Rejouer', custom_id: 'dle:rematch' },
      ],
    }],
  }
}

export function buildCancelledMessage() {
  return { content: '🚫 Partie annulée.', embeds: [], components: [] }
}

export function ephemeral(content: string) {
  return { type: ResponseType.CHANNEL_MESSAGE_WITH_SOURCE, data: { content, flags: EPHEMERAL_FLAG } }
}

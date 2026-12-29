import type { FieldFeedback } from '#shared/types/game'
import type { DiscordSession, DiscordAttempt } from './sessionManager'
import { ResponseType, EPHEMERAL_FLAG } from './types'

const COLOR_PLAYING = 0x3b82f6
const COLOR_WIN = 0x22c55e
const COLOR_LOSS = 0xef4444

function feedbackEmoji(fb: FieldFeedback): string {
  switch (fb.type) {
    case 'correct': return '🟩'
    case 'close': return fb.direction === 'higher' ? '🔼' : fb.direction === 'lower' ? '🔽' : '🟨'
    case 'higher': return '⬆️'
    case 'lower': return '⬇️'
    default: return '⬜'
  }
}

// Field value Discord : 1024 caractères max — large marge avec le nombre
// d'attributs réel d'un jeu, mais on tronque proprement plutôt que de
// risquer un 400 de l'API si jamais un jeu custom en a énormément.
function clampFieldValue(value: string): string {
  return value.length > 1000 ? `${value.slice(0, 1000)}…` : value
}

function modeLabel(mode: DiscordSession['mode']): string {
  return mode === 'hard' ? 'difficile' : 'classique'
}

function playerLabel(session: DiscordSession, discordId: string): string {
  const player = session.players.get(discordId)
  const name = player?.username ?? '?'
  return discordId === session.hostId ? `👑 ${name}` : name
}

function formatAttemptDetail(attempt: DiscordAttempt, session: DiscordSession): string {
  const lines = session.gameData.attributes.map((attr) => {
    const fb = attempt.feedback[attr.key]
    if (!fb) return null
    return `${feedbackEmoji(fb)} **${attr.label}** : ${fb.label}`
  }).filter((l): l is string => l !== null)
  return clampFieldValue(lines.join('\n'))
}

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

export function buildGameMessage(session: DiscordSession, lastAttempt: DiscordAttempt | null) {
  const turnId = session.turnOrder.length > 0 ? session.turnOrder[session.currentTurnIndex] : null
  const remaining = session.gameData.maxAttempts - session.totalAttempts

  const fields: { name: string; value: string; inline?: boolean }[] = []

  if (lastAttempt) {
    fields.push({
      name: `Tentative de ${lastAttempt.username}${session.mode === 'classic' ? ` — ${lastAttempt.character.name}` : ''}`,
      value: formatAttemptDetail(lastAttempt, session),
    })
  }

  if (session.mode === 'classic') {
    const history = session.attempts
      .map((a, i) => `${i + 1}. ${a.character.name} ${a.isCorrect ? '✅' : '❌'}`)
      .join('\n')
    if (history) fields.push({ name: 'Historique', value: clampFieldValue(history) })
  } else {
    const board = session.gameData.attributes
      .map((attr) => {
        const fb = session.hardBoard[attr.key]
        return fb ? `${feedbackEmoji(fb)} **${attr.label}** : ${fb.label}` : null
      })
      .filter((l): l is string => l !== null)
      .join('\n')
    fields.push({ name: 'Plateau partagé', value: board ? clampFieldValue(board) : 'Rien de trouvé pour l\'instant.' })
  }

  return {
    embeds: [{
      title: `🎮 DLE — ${session.gameData.name}`,
      description: `Tour de **${turnId ? playerLabel(session, turnId) : '?'}** · Tentative ${session.totalAttempts}/${session.gameData.maxAttempts} (reste ${remaining})`,
      color: COLOR_PLAYING,
      fields,
    }],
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

export function buildResultMessage(session: DiscordSession, lastAttempt: DiscordAttempt | null, outOfAttempts: boolean) {
  const target = session.gameData.characters.find((c) => c.id === session.targetId)!
  const won = !outOfAttempts && session.winnerId !== null

  const fields: { name: string; value: string; inline?: boolean }[] = []
  if (lastAttempt) {
    fields.push({
      name: `Dernière tentative — ${lastAttempt.username}`,
      value: formatAttemptDetail(lastAttempt, session),
    })
  }
  fields.push({
    name: 'Récapitulatif',
    value: [...session.players.values()]
      .map((p) => `${playerLabel(session, p.discordId)} — ${p.guessCount} tentative(s)`)
      .join('\n'),
  })

  return {
    embeds: [{
      title: won
        ? `🏆 ${playerLabel(session, session.winnerId!)} a trouvé !`
        : '💀 Perdu — plus de tentatives',
      description: `Le personnage était **${target.name}**.`,
      color: won ? COLOR_WIN : COLOR_LOSS,
      thumbnail: { url: target.imageUrl },
      fields,
    }],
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

import { computeGuessFeedback } from '#shared/utils/feedback'
import type { GamePlayData, Character, FieldFeedback, GuessFeedback } from '#shared/types/game'
import type { RoomMode } from '#shared/types/multiplayer'

export interface DiscordPlayer {
  discordId: string
  username: string
  // Compte DLE lié (Activity OAuth) s'il existe déjà — permet d'enregistrer
  // les stats de ce joueur à la fin de la partie. Jouer sans compte lié
  // reste possible, la partie n'est juste pas comptabilisée pour lui.
  dleUserId: number | null
  guessCount: number
}

export interface DiscordAttempt {
  discordId: string
  username: string
  character: Character
  feedback: GuessFeedback
  isCorrect: boolean
}

export interface DiscordSession {
  channelId: string
  slug: string
  gameData: GamePlayData
  mode: RoomMode
  hostId: string
  players: Map<string, DiscordPlayer>
  turnOrder: string[]
  currentTurnIndex: number
  status: 'waiting' | 'playing' | 'finished'
  targetId: number | null
  guessedCharacterIds: Set<number>
  // Mode "classique" : feed complet des tentatives (qui a deviné quel
  // personnage). Mode "difficile" : jamais rempli, voir hardBoard/hardLastGuess
  // (même logique de confidentialité que le multijoueur web, voir roomManager.ts).
  attempts: DiscordAttempt[]
  hardBoard: Record<string, FieldFeedback>
  hardLastGuess: Map<string, DiscordAttempt | null>
  hardGuessedIds: Map<string, Set<number>>
  // Plafond partagé par tout le salon (gameData.maxAttempts), pas par joueur
  // — une partie à plusieurs qui traînerait sinon indéfiniment si personne
  // ne trouve.
  totalAttempts: number
  winnerId: string | null
  createdAt: number
}

// Nommé différemment du `GuessResult` de roomManager.ts : les deux fichiers
// vivent sous server/utils/ et sont donc auto-importés globalement par
// Nitro — un nom identique ferait taire discrètement l'un des deux exports.
export type DiscordGuessResult =
  | { ok: true; feedback: GuessFeedback; isCorrect: boolean; gameOver: boolean; outOfAttempts: boolean }
  | { ok: false; error: string }

type ActionResult = { ok: true; session: DiscordSession } | { ok: false; error: string }

const MAX_PLAYERS = 8
// Une partie Discord oubliée (personne ne relance, personne n'annule) ne
// doit pas rester en mémoire indéfiniment — contrairement au multi web, il
// n'y a pas de déconnexion socket pour détecter l'abandon.
const MAX_SESSION_AGE_MS = 2 * 60 * 60 * 1000

function randomPick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!
}

function shuffledKeys(map: Map<string, unknown>): string[] {
  return [...map.keys()].sort(() => Math.random() - 0.5)
}

class DiscordSessionManager {
  // Une partie par salon Discord (DM, groupe ou salon serveur) à la fois —
  // identifié par channel_id, le seul identifiant stable qu'une interaction
  // HTTP sans connexion persistante nous donne.
  private sessions = new Map<string, DiscordSession>()

  constructor() {
    setInterval(() => this.purgeStale(), 15 * 60 * 1000).unref()
  }

  private purgeStale() {
    const now = Date.now()
    for (const [channelId, session] of this.sessions) {
      if (now - session.createdAt > MAX_SESSION_AGE_MS) this.sessions.delete(channelId)
    }
  }

  getSession(channelId: string): DiscordSession | undefined {
    return this.sessions.get(channelId)
  }

  createSession(
    channelId: string,
    slug: string,
    gameData: GamePlayData,
    mode: RoomMode,
    host: DiscordPlayer,
  ): ActionResult {
    const existing = this.sessions.get(channelId)
    if (existing && existing.status !== 'finished') {
      return { ok: false, error: 'Une partie est déjà en cours dans ce salon.' }
    }

    const session: DiscordSession = {
      channelId,
      slug,
      gameData,
      mode,
      hostId: host.discordId,
      players: new Map([[host.discordId, host]]),
      turnOrder: [],
      currentTurnIndex: 0,
      status: 'waiting',
      targetId: null,
      guessedCharacterIds: new Set(),
      attempts: [],
      hardBoard: {},
      hardLastGuess: new Map(),
      hardGuessedIds: new Map(),
      totalAttempts: 0,
      winnerId: null,
      createdAt: Date.now(),
    }
    this.sessions.set(channelId, session)
    return { ok: true, session }
  }

  joinSession(channelId: string, player: DiscordPlayer): ActionResult {
    const session = this.sessions.get(channelId)
    if (!session) return { ok: false, error: 'Aucune partie en cours ici — lance `/dle` d\'abord.' }
    if (session.status !== 'waiting') return { ok: false, error: 'La partie a déjà commencé.' }
    if (!session.players.has(player.discordId) && session.players.size >= MAX_PLAYERS) {
      return { ok: false, error: `Salon complet (${MAX_PLAYERS} joueurs max).` }
    }
    if (!session.players.has(player.discordId)) session.players.set(player.discordId, player)
    return { ok: true, session }
  }

  startSession(channelId: string, requesterId: string): ActionResult {
    const session = this.sessions.get(channelId)
    if (!session) return { ok: false, error: 'Aucune partie en cours ici.' }
    if (session.hostId !== requesterId) return { ok: false, error: 'Seul l\'hôte peut démarrer la partie.' }
    if (session.status !== 'waiting') return { ok: false, error: 'La partie a déjà commencé.' }
    if (session.players.size < 2) return { ok: false, error: 'Il faut au moins 2 joueurs.' }

    session.status = 'playing'
    session.turnOrder = shuffledKeys(session.players)
    session.currentTurnIndex = 0
    session.targetId = randomPick(session.gameData.characters).id
    return { ok: true, session }
  }

  cancelSession(channelId: string, requesterId: string): { ok: true } | { ok: false; error: string } {
    const session = this.sessions.get(channelId)
    if (!session) return { ok: false, error: 'Aucune partie en cours ici.' }
    if (session.hostId !== requesterId) return { ok: false, error: 'Seul l\'hôte peut annuler la partie.' }
    this.sessions.delete(channelId)
    return { ok: true }
  }

  currentTurnDiscordId(session: DiscordSession): string | null {
    if (session.status !== 'playing' || session.turnOrder.length === 0) return null
    return session.turnOrder[session.currentTurnIndex] ?? null
  }

  private advanceTurn(session: DiscordSession) {
    if (session.turnOrder.length === 0) return
    session.currentTurnIndex = (session.currentTurnIndex + 1) % session.turnOrder.length
  }

  makeGuess(channelId: string, discordId: string, characterId: number): DiscordGuessResult {
    const session = this.sessions.get(channelId)
    if (!session) return { ok: false, error: 'Aucune partie en cours ici — lance `/dle` d\'abord.' }
    if (session.status !== 'playing') return { ok: false, error: 'La partie n\'est pas en cours.' }
    if (!session.players.has(discordId)) return { ok: false, error: 'Tu ne fais pas partie de cette partie — rejoins-la d\'abord.' }
    if (this.currentTurnDiscordId(session) !== discordId) return { ok: false, error: 'Ce n\'est pas ton tour.' }

    const alreadyGuessed = session.mode === 'hard'
      ? (session.hardGuessedIds.get(discordId)?.has(characterId) ?? false)
      : session.guessedCharacterIds.has(characterId)
    if (alreadyGuessed) return { ok: false, error: 'Ce personnage a déjà été proposé.' }

    const guess = session.gameData.characters.find((c) => c.id === characterId)
    if (!guess) return { ok: false, error: 'Personnage inconnu — choisis-en un dans la liste proposée par l\'autocomplétion.' }
    const target = session.gameData.characters.find((c) => c.id === session.targetId)!

    const feedback = computeGuessFeedback(guess, target, session.gameData.attributes)
    const isCorrect = guess.id === target.id

    const player = session.players.get(discordId)!
    player.guessCount++
    session.totalAttempts++

    if (session.mode === 'hard') {
      const guessed = session.hardGuessedIds.get(discordId) ?? new Set<number>()
      guessed.add(characterId)
      session.hardGuessedIds.set(discordId, guessed)
      for (const [key, fieldFeedback] of Object.entries(feedback)) {
        if (fieldFeedback.type === 'correct' || fieldFeedback.type === 'close') session.hardBoard[key] = fieldFeedback
      }
      session.hardLastGuess.set(discordId, { discordId, username: player.username, character: guess, feedback, isCorrect })
    } else {
      session.guessedCharacterIds.add(characterId)
      session.attempts.push({ discordId, username: player.username, character: guess, feedback, isCorrect })
    }

    let gameOver = false
    let outOfAttempts = false
    if (isCorrect) {
      session.status = 'finished'
      session.winnerId = discordId
      gameOver = true
    } else if (session.totalAttempts >= session.gameData.maxAttempts) {
      session.status = 'finished'
      session.winnerId = null
      gameOver = true
      outOfAttempts = true
    } else {
      this.advanceTurn(session)
    }

    return { ok: true, feedback, isCorrect, gameOver, outOfAttempts }
  }

  rematch(channelId: string, requesterId: string): ActionResult {
    const session = this.sessions.get(channelId)
    if (!session) return { ok: false, error: 'Aucune partie trouvée ici.' }
    if (session.hostId !== requesterId) return { ok: false, error: 'Seul l\'hôte peut relancer la partie.' }
    if (session.status !== 'finished') return { ok: false, error: 'La partie n\'est pas terminée.' }

    session.status = 'playing'
    session.turnOrder = shuffledKeys(session.players)
    session.currentTurnIndex = 0
    session.targetId = randomPick(session.gameData.characters).id
    session.guessedCharacterIds = new Set()
    session.attempts = []
    session.hardBoard = {}
    session.hardLastGuess = new Map()
    session.hardGuessedIds = new Map()
    session.totalAttempts = 0
    session.winnerId = null
    for (const p of session.players.values()) p.guessCount = 0

    return { ok: true, session }
  }
}

// Résout un nom tapé à la main (bouton "Deviner" → modal, pour les joueurs
// qui n'ont pas installé l'app et n'ont donc pas accès à /deviner et à son
// autocomplétion) vers un personnage de la partie en cours.
export function resolveCharacterByName(session: DiscordSession, query: string): { ok: true; characterId: number } | { ok: false; error: string } {
  const q = query.trim().toLowerCase()
  if (!q) return { ok: false, error: 'Nom vide.' }

  const exact = session.gameData.characters.find((c) => c.name.toLowerCase() === q)
  if (exact) return { ok: true, characterId: exact.id }

  const matches = session.gameData.characters.filter((c) => c.name.toLowerCase().includes(q))
  if (matches.length === 1) return { ok: true, characterId: matches[0]!.id }
  if (matches.length > 1) {
    return { ok: false, error: `Plusieurs personnages correspondent : ${matches.slice(0, 5).map((c) => c.name).join(', ')}. Tape le nom complet.` }
  }
  return { ok: false, error: `Aucun personnage ne correspond à "${query}".` }
}

export const discordSessionManager = new DiscordSessionManager()

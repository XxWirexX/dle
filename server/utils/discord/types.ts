// Typage minimal des payloads d'interactions Discord — seulement les champs
// qu'on lit réellement, pas une réplique complète de l'API Discord.

export const InteractionType = {
  PING: 1,
  APPLICATION_COMMAND: 2,
  MESSAGE_COMPONENT: 3,
  AUTOCOMPLETE: 4,
  MODAL_SUBMIT: 5,
} as const

export const ResponseType = {
  PONG: 1,
  CHANNEL_MESSAGE_WITH_SOURCE: 4,
  UPDATE_MESSAGE: 7,
  AUTOCOMPLETE_RESULT: 8,
  MODAL: 9,
} as const

export const EPHEMERAL_FLAG = 64

export interface DiscordUser {
  id: string
  username: string
  global_name: string | null
}

export interface DiscordInteractionOption {
  name: string
  value: string
  focused?: boolean
}

export interface DiscordModalComponent {
  custom_id: string
  value: string
}

export interface DiscordInteraction {
  type: number
  token: string
  channel_id?: string
  member?: { user: DiscordUser }
  user?: DiscordUser
  data?: {
    name?: string
    options?: DiscordInteractionOption[]
    custom_id?: string
    // Modal soumis : une rangée de composants par champ (voir buildGuessModal).
    components?: { components: DiscordModalComponent[] }[]
    // Select menu (ex. dle:guess-select) : valeur(s) choisie(s).
    values?: string[]
  }
}

export function interactionUser(interaction: DiscordInteraction): DiscordUser | null {
  return interaction.member?.user ?? interaction.user ?? null
}

export function optionValue(interaction: DiscordInteraction, name: string): string | undefined {
  return interaction.data?.options?.find((o) => o.name === name)?.value
}

export function focusedOption(interaction: DiscordInteraction): DiscordInteractionOption | undefined {
  return interaction.data?.options?.find((o) => o.focused)
}

export function modalValue(interaction: DiscordInteraction, customId: string): string | undefined {
  for (const row of interaction.data?.components ?? []) {
    const match = row.components.find((c) => c.custom_id === customId)
    if (match) return match.value
  }
  return undefined
}

export interface DiscordFileAttachment {
  name: string
  data: Buffer
}

// Réponse générique d'un handler d'interaction — `files` (optionnel) est
// consommé uniquement par la route pour construire une réponse
// multipart/form-data (voir multipart.ts) ; absent, la réponse part en JSON
// classique comme avant.
export interface DiscordInteractionResponse {
  type: number
  data?: Record<string, unknown>
  files?: DiscordFileAttachment[]
}

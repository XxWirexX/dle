// Définitions des slash commands globales — purement des données, pas
// d'import Nuxt/serveur ici : ce fichier est aussi utilisé tel quel par
// scripts/register-discord-commands.ts (exécuté hors du runtime Nitro).
//
// integration_types: [1] = USER_INSTALL (installée sur le compte du joueur,
// pas sur un serveur) — condition pour que ça marche en MP/groupe.
// contexts: [0, 1, 2] = salon de serveur, MP avec le bot, MP/groupe privé.
export const DISCORD_COMMANDS = [
  {
    name: 'dle',
    description: 'Démarrer une partie de DLE dans ce salon',
    integration_types: [1],
    contexts: [0, 1, 2],
    options: [
      {
        type: 3,
        name: 'jeu',
        description: 'Le DLE à jouer',
        required: true,
        autocomplete: true,
      },
      {
        type: 3,
        name: 'mode',
        description: 'Mode de jeu (défaut : classique)',
        required: false,
        choices: [
          { name: 'Classique', value: 'classic' },
          { name: 'Difficile', value: 'hard' },
        ],
      },
    ],
  },
  {
    name: 'deviner',
    description: 'Proposer un personnage dans la partie DLE en cours dans ce salon',
    integration_types: [1],
    contexts: [0, 1, 2],
    options: [
      {
        type: 3,
        name: 'nom',
        description: 'Nom du personnage',
        required: true,
        autocomplete: true,
      },
    ],
  },
]

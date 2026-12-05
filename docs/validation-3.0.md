# Orbit 3.0.0 — validation de la préversion

## Architecture et compatibilité

Electron héberge un renderer isolé, sans intégration Node, et démarre Node dans un processus utilitaire. Le serveur authentifie les requêtes HTTP et les connexions WebSocket. La signalisation passe par ce serveur, tandis que WebRTC transporte le média. SQLite conserve les comptes, communautés, messages, sessions et outils collaboratifs. Cette version utilise le schéma SQLite 4 de la version 2.0. Les mises à niveau depuis les schémas antérieurs continuent à utiliser les migrations existantes. L’outil de sauvegarde est décrit dans le README.

## Changements et vérifications reproductibles

| Domaine | Changement | Vérification |
| --- | --- | --- |
| Appels | Une piste vidéo par participant, caméra initialement coupée, choix entre caméra et écran. | Deux comptes dans deux processus de rendu Electron vérifient le son et plusieurs images effectivement décodées par chaque pair, dans un salon et une conversation privée. Micro et caméra virtuels, réseau local du runner. |
| Capture | Choix explicite d’une fenêtre ou d’un moniteur, annulation par défaut et accès réservé au cadre principal. | Tests unitaires de sélection, de pagination et d’annulation. Le partage d’un véritable bureau avec un destinataire demeure à tester manuellement. |
| Messagerie | L’auteur peut modifier et supprimer ses messages. La comparaison du texte précédent protège les éditions concurrentes et le serveur revalide l’accès. | Deux comptes vérifient le refus d’agir sur le message de l’autre, la détection de conflit et l’historique après modification et suppression. |
| Sessions | Plusieurs sessions par compte. Une révocation invalide le cookie et ferme le WebSocket correspondant. | Deux sessions du même compte et un compte extérieur vérifient l’isolation, la fermeture du socket et la validité de la session restante. |
| Authentification | scrypt passe dans le pool de travail Node, avec au plus quatre calculs en cours. Les paramètres et le format des empreintes restent compatibles. | `node scripts/bench-password.mjs` vérifie l’égalité octet par octet. Sur le poste de développement, un temporisateur de 5 ms a été servi en 86,9 ms avec le calcul synchrone et en 13,9 ms avec le calcul asynchrone (médianes de cinq passages). Ces chiffres mesurent la disponibilité de la boucle réseau pendant un hachage. |
| Interface | Largeur du panneau de navigation mémorisée, contrôles vidéo, typographie des messages et écrans de connexion révisés. | Le test installé parcourt la création de compte, les communautés, les conversations, les actions de message, les notes et le redémarrage. |

## Risques et périmètre restant

- **Appels** — son du système pendant le partage, choix explicite de périphérique, raccourci push-to-talk, indicateurs de parole et de qualité, appels entrants et reconnexion automatique. Le test à deux participants ne mesure ni les appels à huit, ni les conditions Internet ou TURN. Les contrôles natifs de la vidéo dépendent de la plateforme.
- **Messagerie** — pièces jointes, réponses, réactions, mentions, fils, historique paginé, épingles, programmation, brouillons, lecture, saisie, Markdown et recherche globale. La synchronisation d’une édition recharge la fenêtre des 100 derniers messages.
- **Social et communautés** — profils enrichis, relations d’amitié, blocage, statut et activité consentie, invitations configurables, sanctions, événements, sondages, signalements et journal d’audit. Les groupes privés, invitations bornées, rôles personnalisés et restrictions de salon existants sont conservés.
- **Workspace et extensions** — carnet, tâches, rappels, palette et mode concentration disponibles. Kanban, calendrier, tableau blanc, widgets, extensions isolées et assistant IA restent à construire.
- **Sécurité et exploitation** — TOTP, export et suppression du compte, mises à jour automatiques signées et audit de sécurité indépendant restent à réaliser. Pour servir des clients Internet, prévoir HTTPS/WSS et l’exploitation d’un relais TURN. Aucun secret TURN permanent n’est transmis au renderer.
- **Performance** — le benchmark couvre le hachage. La consommation mémoire, les performances GPU/CPU en appel, les longues listes et les charges concurrentes de production restent à mesurer.

[Tests Windows et publication](https://github.com/Axis968/Orbit/actions/runs/47514459456) · [Test de non-divulgation des rappels](https://github.com/Axis968/Orbit/actions/runs/47514518701) · [Validation Linux et macOS](https://github.com/Axis968/Orbit/actions/runs/47514556880)

## Distribution et installation

- **Windows x64** — lancer `Orbit-Setup-3.0.0-x64.exe`. Le pipeline installe le paquet NSIS sur un runner Windows, lance Orbit, utilise son interface puis vérifie la persistance après redémarrage. L’exécutable est non signé.
- **Linux x64** — rendre l’AppImage exécutable et la lancer. La CI extrait l’AppImage et teste l’application sous Xvfb avec le sandbox Chromium désactivé pour ce runner. Le montage FUSE et le lancement sur une distribution de bureau restent à vérifier.
- **macOS Apple Silicon** — décompresser l’archive et placer Orbit.app dans Applications. La CI lance l’application extraite sur macOS 15 et valide le redémarrage avec le même profil. L’archive ne bénéficie pas d’une notarisation Apple. La validation Gatekeeper sur une machine utilisateur reste à effectuer.

[Binaires et archives du code source](https://github.com/Axis968/Orbit/releases/tag/v3.0.0)

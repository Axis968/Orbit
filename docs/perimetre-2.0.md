# Orbit 2.0.0 — état de la préversion

## Architecture et données

La fenêtre Electron charge une interface HTML/CSS/JavaScript depuis le serveur Node local. Ce dernier s’exécute dans un processus utilitaire distinct. Les comptes, messages, appartenances, rôles, invitations et rappels vivent dans SQLite. Le WebSocket authentifié diffuse les messages et transporte la signalisation WebRTC. L’audio circule entre participants. La migration 4 ajoute les notes et les tâches dans une transaction. Une copie de base au schéma historique sert de fixture au test de migration.

## Parcours disponibles

- Communautés, salons texte, conversations privées et de groupe, invitations, rôles personnalisés, accès par salon, messagerie et rappels.
- Palette de navigation, thèmes clair, sombre et AMOLED, couleur d’accent et mode concentration.
- Carnet personnel synchronisé et versionné, tâches collaboratives avec contrôle de l’appartenance à la communauté.
- Vocal de salon et de conversation, coupure micro, volume individuel, nettoyage des pistes lors du départ. Le navigateur demande la suppression du bruit et de l’écho selon le périphérique.
- Authentification par mot de passe, sessions HTTP-only, vérification d’origine des écritures et des connexions WebSocket, requêtes SQLite paramétrées. Le processus de rendu Electron utilise le sandbox et l’isolation de contexte. Les tests fonctionnels couvrent des décisions d’autorisation précises. Une revue de sécurité indépendante reste à réaliser.

## Limites par domaine

| Domaine | État de cette livraison |
| --- | --- |
| Interface | La palette et les outils sont disponibles. La refonte de tous les écrans, les panneaux redimensionnables, les fiches interactives et l’audit d’accessibilité restent à réaliser. |
| Messagerie | Recherche locale sur les 100 derniers messages chargés. Édition, suppression, pagination, réponses, mentions, réactions, médias, pièces jointes, Markdown, épingles, favoris, programmation, sondages, threads, messages vocaux, saisie, accusés, brouillons et traduction restent à réaliser. |
| Vocal | Maillage direct limité à huit connexions. Les appels à huit et les performances sur liaisons dégradées restent à tester. Après perte du WebSocket il faut rejoindre le vocal à nouveau. Vidéo, écran, choix de périphériques, push-to-talk, indicateurs de parole, overlay, PiP et mesure de qualité restent à réaliser. |
| Communautés | Le type forum utilise le flux texte. Catégories, règlements, onboarding, hiérarchie complexe des rôles, événements, invitations paramétrables, statistiques, modèles, audit et webhooks restent à réaliser. |
| Modération et social | Les permissions existent. Sanctions, signalements, antiraid, blocage, 2FA, récupération, inventaire des appareils, relations d’amitié, présence et personnalisation approfondie des profils restent à réaliser. |
| Outils Orbit | Les tâches sont partagées. Le carnet est personnel. Les espaces personnalisables, notes partagées, Clips, Canvas, Vault, Timeline, Extensions et IA restent à réaliser. |
| Infrastructure | Hébergement public, service TURN déployé, mises à jour automatiques signées et builds macOS/Linux restent à fournir. Aucun benchmark de charge ou de consommation mémoire en usage prolongé n’a été réalisé. |

## Vérifications exécutées

| Vérification | Résultat et environnement |
| --- | --- |
| API et SQLite | Sous Windows, réussite des scénarios de migration historique, accès selon les rôles, origine LAN, messages temps réel, rappels, protection des notes contre les conflits et isolation des tâches par communauté. |
| Vocal | Deux fenêtres Electron isolées, deux comptes et des microphones virtuels. Signal audio mesuré dans les deux sens en salon et en conversation privée. Le test vérifie ensuite le silence après coupure et le retrait du participant après départ. |
| Installation | Construction NSIS x64, installation dans un répertoire neuf, lancement de l’exécutable installé, création de compte, communauté, salon, recherche, rappel, carnet, tâche et conversation privée. Deuxième démarrage sur le même profil avec vérification du compte, du thème, de l’historique et du carnet. |
| Sauvegarde | Copie d’une base ouverte en mode WAL, refus d’écraser la sauvegarde et restauration vers un nouveau fichier. |

[Journal de construction et test de l’application installée](https://github.com/Axis968/Orbit/actions/runs/47513434117) · [Journal du vocal privé et du test de sauvegarde](https://github.com/Axis968/Orbit/actions/runs/47513583843)

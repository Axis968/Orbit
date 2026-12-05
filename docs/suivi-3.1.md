# Orbit 3.1.0 — matrice de suivi

Candidat de développement `3.1.0-dev.1`. « Testé » couvre uniquement le scénario décrit. Les contrôles par API et les contrôles d’interface sont distingués dans la dernière colonne.

## Communication

| Fonction | État | Implémentation | Validation et travail restant |
|---|---|---|---|
| Partage d’écran et audio système | Partiel | `desktop/main.cjs`, `desktop/display-picker.cjs`, `public/voice.js` | Sélecteur et annulation testés. Mesure du son système Windows sur matériel à faire. |
| Reconnexion WebRTC | Partiel | `public/voice.js` | PCM reçu après remplacement du WebSocket et après une interruption réelle de 12 secondes du seul relais dans V. |
| Interruptions réseau | Partiel | `public/voice.js`, `public/app.js` | Fermeture de la signalisation et suspension du processus coturn testées dans V. Mobilité IP et longues coupures à tester. |
| Configuration et validation STUN/TURN | Partiel | `backend/ice.mjs`, `test/ice.test.mjs` | Syntaxe, identifiants temporaires et appel relayé forcé sur coturn vérifiés dans V. NAT indépendants à vérifier. |
| Sélection micro, caméra, sortie | Partiel | `public/voice.js` | Micro et caméra changés en cours d’appel avec réception audio et vidéo vérifiée dans V. Routage vers un second casque physique à vérifier. |
| Suppression du bruit et push-to-talk | Partiel | `public/voice.js` | Silence et retour du signal avec Ctrl droit dans V. Efficacité acoustique du filtrage à mesurer. |
| Statistiques réseau en temps réel | Partiel | `public/call-stats.js`, `public/voice.js` | RTT, gigue, pertes et débit calculés par piste. Changement de paire ICE testé dans I. Étalonnage sur réseau distant restant. |
| Optimisation des appels collectifs | Partiel | public/voice.js, scripts/check-voice.cjs | Trois clients et six pistes PCM vérifiés dans V. Charge au-delà de trois participants à mesurer. |

## Messagerie

| Fonction | État | Implémentation | Validation et travail restant |
|---|---|---|---|
| Pièces jointes privées | Testé | `backend/attachments.mjs` | API, accès refusé, octets restitués et persistance dans I. |
| Images, vidéos, GIF et messages vocaux | Partiel | `backend/attachments.mjs`, `public/app.js` | Enregistrement Opus, transfert en MP et lecture du média dans V. Décodage de chaque format à vérifier. |
| Glisser-déposer et collage | Partiel | `public/app.js`, `scripts/check-installed.mjs` | Événements DOM avec un fichier PNG transféré, puis décodé dans le MP du client installé. Geste physique depuis un explorateur à vérifier. |
| Réponses aux messages | Testé | `backend/discussions.mjs`, `public/workspace.js` | Réponse persistée et relue via API dans I. |
| Réactions emoji | Testé | `backend/discussions.mjs`, `public/workspace.js` | Activation idempotente et comptage dans I. |
| Threads | Testé | `backend/discussions.mjs`, `public/workspace.js` | Fil rattaché à son message, accès par conversation dans I. |
| Mentions | Testé | server.mjs | Persistance de la notification et isolation des destinataires dans I. |
| Messages épinglés | Testé | `backend/discussions.mjs`, `public/workspace.js` | Épinglage et filtre par épingle dans I. |
| Indicateurs de saisie | Testé | server.mjs, public/app.js | Affichage sur le second client puis expiration dans V. |
| Recherche avancée | Testé | `backend/discussions.mjs` | Recherche sur l’historique par texte, auteur, type de média et épingle dans I. |
| Brouillons persistants | Testé | `backend/drafts.mjs`, `public/app.js` | Texte restauré après redémarrage du client empaqueté dans P. |
| Notifications et non-lus | Testé par API | `backend/unread.mjs`, `public/app.js` | Compteur par salon et conversation, marqueur persistant, lecture monotone et refus inter-salons dans I. Validation visuelle multiappareil restante. |
| Markdown complet | Partiel | `public/markdown.js`, `public/workspace.js` | Markdown dans messages et fils. Tables, citations, code et liens filtrés dans I. Tests spécifiques du rendu des fils restants. |

## Fonctionnalités sociales

| Fonction | État | Implémentation | Validation et travail restant |
|---|---|---|---|
| Système d’amis | Testé | `backend/contacts.mjs`, `public/workspace.js` | Liste et acceptation dans I. |
| Demandes d’amis | Testé | `backend/contacts.mjs`, `public/workspace.js` | Demande et rejet d’une auto-acceptation dans I. |
| Blocage et signalement | Testé | backend/contacts.mjs, backend/admin.mjs | Blocage, refus des MP, déblocage, transmission et clôture des signalements dans I. |
| Profils personnalisables | Testé | backend/profiles.mjs, public/workspace.js | Profil modifié puis consulté par un second compte dans I. |
| Bannières, biographies et badges | Testé par API | `backend/profiles.mjs`, `public/workspace.js` | Biographie, bannière et badge de propriétaire limité aux espaces partagés. Cas positif et négatif dans I. |
| Statuts personnalisés | Partiel | `backend/profiles.mjs`, `public/workspace.js` | Conservation de l’échéance lors des modifications du profil testée dans I. Expiration vérifiée par API et temporisation intégrée à la fiche ouverte. Validation visuelle de l’échéance restante. |
| Conversations privées de groupe | Testé par API | `server.mjs`, `public/app.js` | Trois participants relisent le même message. Un quatrième compte reçoit un refus en lecture et en écriture dans I. |
| Confidentialité | Testé | `backend/contacts.mjs`, `server.mjs` | Restriction aux amis lors de la création de conversations dans I. |

## Administration

| Fonction | État | Implémentation | Validation et travail restant |
|---|---|---|---|
| Rôles personnalisés | Testé | `server.mjs`, `public/app.js` | Création, affectation et refus d’administration dans I. |
| Permissions granulaires | Testé | `server.mjs`, `backend/permissions.mjs` | Lecture et écriture par salon dans I. Comparaison multi-rôles dans B. |
| Salons privés | Testé | `server.mjs`, `backend/permissions.mjs` | Privé dès la création, absent des listes et accès direct refusé avant attribution d’un rôle dans I. |
| Catégories | Testé | `server.mjs`, `public/app.js`, `public/workspace.js` | Catégorie persistée et affichée dans le paquet installé, test P. |
| Bannissements, expulsions et timeouts | Testé par API | `backend/sanctions.mjs`, `backend/admin.mjs`, `public/workspace.js` | Expulsion avec réinvitation, ban avec invitation refusée, timeout et levée dans I. |
| Journal d’audit | Partiel | backend/admin.mjs | Historique filtrable et résolution de signalements dans I. Couverture des autres actions à étendre. |
| Protection anti-spam | Partiel | `server.mjs`, `backend/contacts.mjs`, `backend/attachments.mjs` | Limites de fréquence et quotas présents. Charge distribuée à tester. |
| Tableau de bord administrateur | Partiel | backend/admin.mjs, public/workspace.js | Consultation et traitement des signalements. Droits vérifiés dans I. |
| Invitations configurables | Testé | `server.mjs`, `public/app.js` | Limites de durée, nombre d’utilisations et adhésion dans I et P. |

## Interface

| Fonction | État | Implémentation | Validation et travail restant |
|---|---|---|---|
| Design system | Partiel | `public/styles.css`, `public/workspace.css` | Styles et thèmes existants. Audit de cohérence global à réaliser. |
| Animations optimisées | À valider | `public/styles.css` | Profilage GPU et mouvements réduits à effectuer. |
| Icônes harmonisées | Partiel | `public/index.html`, `public/workspace.css` | Icônes vectorielles locales pour navigation, notifications, rôles et envoi. Contrôle du rendu dans le scénario installé. |
| Menus contextuels | Testé | `public/message-menu.js`, `scripts/check-installed.mjs` | Ouverture par Maj+F10, fermeture par Échap et retour du focus dans P. |
| Transitions de pages | Partiel | `public/app.js`, `scripts/check-installed.mjs` | Transition courte du titre de salon avec prise en compte du mouvement réduit. Scénario du paquet installé. |
| Paramètres repensés | Partiel | `public/workspace.js`, `public/voice.js` | Sécurité du compte, confidentialité et périphériques disponibles dans des panneaux distincts. |
| Personnalisation avancée des thèmes | Partiel | `public/workspace.js`, `public/workspace.css` | Thème, accent, largeur, taille du texte et espacement. Taille et densité contrôlées dans le paquet Windows après redémarrage. |
| Interface d’appel immersive | Partiel | `public/voice.js`, `public/workspace.css` | Vue plein écran native, statistiques par participant et indicateur de parole. Parcours plein écran et multi-écran à vérifier. |
| Organisation des espaces | Partiel | `public/app.js`, `public/workspace.js` | Palette, navigation, création et affichage des catégories dans P. Tri interactif restant. |
| Chargement, erreur et écrans vides | Partiel | `public/app.js`, `public/workspace.js` | Retours de transfert, recherche et contacts. Revue exhaustive à réaliser. |
| Accessibilité et navigation clavier | Partiel | `public/index.html`, `public/workspace.js` | Libellés et raccourcis présents. Lecteur d’écran et ordre du focus à tester. |

## Sécurité et stabilité

| Fonction | État | Implémentation | Validation et travail restant |
|---|---|---|---|
| TOTP et codes de récupération | Testé | backend/factors.mjs, test/realtime.test.mjs | Enrôlement, connexion avec facteur, réauthentification, anti-rejeu et récupération dans I. |
| Sécurité des uploads | Testé | `backend/attachments.mjs` | Signature du conteneur, plafond, contrôle des droits et refus de type dans I. Pas d’analyse antivirus. |
| Vérification systématique des permissions | Partiel | `server.mjs`, `backend/permissions.mjs` | Contrôles négatifs sur salons, médias, rôles, sessions et conversations dans I. Audit exhaustif restant. |
| Protections XSS, IPC, SSRF, WebSocket | Partiel | `desktop/main.cjs`, `server.mjs`, `public/app.js` | Rendu texte, origine et contrôle des accès. Tests de non-régression des quatre surfaces à compléter. |
| Migrations SQLite non destructives | Testé | `server.mjs`, `backend`, `scripts/database-copy.mjs` | Migration depuis ancien schéma et sauvegarde des données WAL dans I. |
| Gestion des sessions | Testé | `server.mjs`, `public/workspace.js` | Révocation, fermeture du socket associé et isolation dans I. |
| Mises à jour automatiques vérifiées | Partiel | `desktop/updates.cjs`, `scripts/sign-update.mjs`, `test/updates.test.mjs` | Validation Ed25519, anti-retour de version et empreinte du paquet testés sur fichiers. Clé de production et distribution signée absentes. |
| Signature des binaires | Externe | `.github/workflows` | Certificat et identités de signature non disponibles. |

## Performances

| Fonction | État | Implémentation | Validation et travail restant |
|---|---|---|---|
| Virtualisation des messages | Partiel | `backend/history.mjs`, `public/app.js`, `public/workspace.css` | Pages indexées de 100 messages, plafond de 150 messages dans le DOM. Parcours bidirectionnel de 320 messages de même date testé dans I. Fluidité et défilement continu à mesurer. |
| RAM et CPU | Partiel | `backend/permissions.mjs` | Mesure ciblée des permissions dans B. Profil complet du client à réaliser. |
| Réduction des requêtes réseau | À valider | `public/app.js` | Brouillons temporisés et éditions WebSocket appliquées en place. Volume global en session à mesurer. |
| Optimisation SQLite | Testé | `backend/permissions.mjs`, `scripts/bench-permissions.mjs` | Requêtes préparées et jointure par salon. Équivalence vérifiée de 0 à 32 rôles dans B. |
| Chargement différé des composants | Partiel | `public/app.js` | Images différées et médias sans préchargement. Markdown chargé au premier message, modules du chat après authentification. |
| Détection des fuites mémoire | À valider | `scripts/check-voice.cjs` | Six cycles de connexion testés par le scénario vocal, avec mesure du tas après GC et contrôle de fermeture des pistes. Mesure prolongée restante. |
| Tests multiclients simultanés | Testé | `scripts/check-voice.cjs`, `test/realtime.test.mjs` | Trois clients Electron, six chemins audio, vidéo et MP dans V. |
| Benchmarks comparatifs 3.0/3.1 | Partiel | `scripts/bench-permissions.mjs` | B couvre les permissions SQLite. Le scénario de démarrage alterne les deux révisions sur le même runner. Rendu de longues conversations et coût d’un appel à comparer. |

## Preuves reproductibles

- I — [tests du serveur, de SQLite, des médias, des conversations et des facteurs](https://github.com/Axis968/Orbit/actions/runs/47520800552). Exécuter `npm ci` puis `npm test` avec Node 22.
- V — [appel à trois clients Electron avec périphériques virtuels](https://github.com/Axis968/Orbit/actions/runs/47520362967). Le test mesure le PCM reçu, décode des images vidéo et lit un message vocal envoyé au second client.
- P — [installation Windows](https://github.com/Axis968/Orbit/actions/runs/47520307164) et [extraction Linux et macOS sur une révision antérieure](https://github.com/Axis968/Orbit/actions/runs/47518178292). Création de compte, messagerie et restauration du brouillon au redémarrage. Le test Linux extrait l’AppImage. Le ZIP macOS est testé sur Apple Silicon.
- B — `node scripts/bench-permissions.mjs`, SQLite en mémoire, médiane de sept séries de cent contrôles. Sur le poste de développement, pour 0, 8 et 32 rôles, Orbit 3.0 mesurait respectivement 6,25 / 31,21 / 105,37 ms. Le candidat mesurait 4,39 / 4,70 / 7,48 ms. Ces mesures concernent uniquement la vérification d’un droit d’écriture.

- [Comparaison après chargement différé du chat](https://github.com/Axis968/Orbit/actions/runs/47520710057). Cinq profils neufs par révision sur le même runner Linux. La médiane jusqu’à la fenêtre de connexion passe de 163,12 à 162,74 ms et le nombre de ressources de 6 à 4. Le service seul passe de 82,69 à 91,19 ms. Cette mesure exclut le lancement du processus Electron.

## Critères de publication

Les trois paquets doivent passer les tests sur la révision retenue. La validation matérielle du son système, le passage entre deux NAT indépendants et les fonctions ouvertes ci-dessus restent à traiter. Les workflows de développement produisent des artefacts sans créer de release.

## Activer le canal de mise à jour

Le paquet lit une clé publique Ed25519 SPKI au format PEM dans `desktop/release-public.pem`. Fournir cette clé **avant la compilation du client**. Garder la clé privée hors du dépôt et du paquet. Sans la clé publique embarquée, le client ne contacte pas le canal de mise à jour.

Après validation des trois paquets, le responsable renseigne `ORBIT_SIGNING_KEY_FILE` avec le chemin du fichier privé puis exécute `node scripts/sign-update.mjs VERSION DOSSIER win32-x64=INSTALLATEUR linux-x64=APPIMAGE darwin-arm64=ZIP`. Utiliser un dossier de sortie neuf. Publier les trois paquets et les fichiers `orbit-update.json` et `orbit-update.sig` dans la même release GitHub stable, avec le tag `vVERSION`. Les fichiers doivent conserver leurs noms.

Au démarrage, le client vérifie la signature avec sa clé embarquée, la version, la plateforme, la longueur et le SHA-256. L’utilisateur confirme le téléchargement puis l’ouverture de l’installateur Windows ou l’affichage du paquet Linux/macOS. La signature de ce manifeste et la signature native de l’application nécessitent des clés distinctes.

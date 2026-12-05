# Orbit 3.1.0-dev.1 · Candidat en validation

- Appels WebRTC avec choix des périphériques en cours d’appel, push-to-talk, mesures réseau et récupération après interruption du relais TURN.
- Pièces jointes privées, messages vocaux, réponses, fils, réactions, épingles, mentions et brouillons persistants.
- Contacts, confidentialité, profils, salons privés, catégories, invitations limitées et traitement des signalements.
- TOTP avec codes de récupération, migrations SQLite et vérification cryptographique des mises à jour lorsque la clé publique est embarquée.
- La [matrice de validation](docs/suivi-3.1.md) répertorie les tests, les paquets et les limites du candidat.

# Orbit 3.0.0 · Préversion Windows

- Caméras WebRTC activées à la demande dans les conversations et les salons. Choix explicite d’une fenêtre ou d’un écran dans Electron pour le partage vidéo. L’audio système reste à intégrer.
- Modification et suppression par l’auteur avec contrôle des droits et détection des éditions concurrentes.
- Liste et révocation des sessions depuis Style ou Ctrl+K. La révocation ferme les WebSockets de la session ciblée.
- Nouvelle vérification des droits avant livraison des rappels et limite des événements par connexion.
- Navigation réglable, contrôles vidéo et hiérarchie visuelle du chat révisée.
- Hachage de mot de passe asynchrone compatible avec les anciens comptes.

Le relais TURN public, les appareils physiques, le partage d’écran de bout en bout, le renouvellement des appels après déconnexion, TOTP et la distribution signée restent à valider ou à réaliser.

# Orbit 2.0.0 · Préversion Windows

- Palette de navigation au clavier, thème AMOLED, couleur d’accent et mode concentration.
- Carnet privé synchronisé avec détection des conflits. Tâches partagées par communauté.
- Migration SQLite 4 pour les notes et les tâches.
- Audio WebRTC dans les conversations privées et de groupe, réglage individuel du volume et configuration STUN/TURN côté serveur.

## Périmètre de cette préversion

La vidéo, le partage d’écran, la reconnexion audio automatique, la modération avancée, les fichiers et clips, les fils de discussion, les amis, les profils avancés, le tableau blanc, les extensions et l’assistant IA restent à développer. Le carnet est personnel et la liste des tâches se recharge à l’ouverture. Les tests Windows utilisent des micros virtuels. Le matériel physique, le relais TURN sur Internet, la charge de production et les autres systèmes d’exploitation restent à valider. L’installateur Windows x64 est non signé.

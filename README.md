# Orbit

## Préversion Rust 4.0

Cette branche contient le client Tauri pour Windows, le client web et le serveur Rust/PostgreSQL. Le client de bureau attend le serveur sur `127.0.0.1:7404`. Pour essayer les comptes, les salons privés, la messagerie et les appels, suivez le [guide de démarrage](docs/rust-preview.md). La [matrice de validation](IMPLEMENTATION_STATUS.md) détaille les fonctions disponibles, les essais et les écarts avant une publication stable.

## Édition Electron

La version distribuée est **3.0.0**. La branche de développement **3.1.0-dev.1** ajoute les fils de discussion, les pièces jointes privées, les messages vocaux, les contacts, les profils et la double authentification. La [matrice de suivi](docs/suivi-3.1.md) indique les scénarios testés et les critères de publication restants.

Dans le compositeur, **Micro** démarre un message vocal. Un second clic envoie l’enregistrement, **Échap** l’annule. La limite est d’une minute. Pendant un appel, tu peux changer de microphone ou de caméra dans les réglages audio. Le partage d’écran sous Windows propose séparément l’audio système.

Pour connecter un relais compatible avec les identifiants TURN temporaires, configure `ORBIT_TURN_URL` et `ORBIT_TURN_SECRET` sur le serveur Orbit et le même secret partagé sur le relais. `ORBIT_STUN_URL` est facultatif. Redémarre le serveur après modification. Les clients reçoivent des identifiants TURN valables une heure. Pour imposer le passage par TURN, définis `ORBIT_ICE_POLICY=relay`. La matrice décrit le test à trois clients avec coupure du relais.

## Version distribuée 3.0.0

La préversion ajoute la vidéo, l’édition des messages et la gestion des sessions. Depuis le salon ou une conversation privée, clique sur **Rejoindre**, puis sur **Caméra** ou **Partager l’écran**. Une seule source vidéo est active à la fois. Pour partager un écran dans l’application Windows, sélectionne explicitement la fenêtre ou le moniteur dans le dialogue natif. Le son transmis vient du micro. Les contrôles vidéo sont accessibles sur chaque flux distant.

Sur tes propres messages, utilise **Modifier** ou **Supprimer**. Si deux sessions modifient le même texte, Orbit signale le conflit. Dans **Style → Sessions du compte**, tu peux fermer une autre session. **Style** permet également de régler la largeur de navigation sur grand écran.

L’installateur x64 est distribué en préversion non signée. Le journal des évolutions se trouve dans CHANGELOG.md.

Orbit est une application Electron avec un service Node.js local et une base SQLite persistante. L’application fonctionne hors hébergement : ses comptes, communautés et messages sont enregistrés sur le PC qui l’exécute.

## Construire l’installateur Windows

Avec Node.js installé sur Windows :

```powershell
npm install
.\build-windows.ps1
```

Le setup `.exe` est généré dans `release`. L’installateur cible une installation par utilisateur, crée les raccourcis du bureau et du menu Démarrer, et conserve les données après désinstallation. Le fichier n’est pas signé avec un certificat d’éditeur. Pour lancer la version de développement : `npm start`.

## Fonctions opérationnelles

- Inscription et connexion locales avec mots de passe hachés via `scrypt`, sessions HTTP-only et limitation des tentatives.
- Communautés et salons persistants (texte et type forum), création de communauté, rôles propriétaire/admin/membre et vérification des accès côté serveur.
- Invitations limitées à 7 jours et 10 utilisations, avec adhésion vérifiée.
- Historique des 100 derniers messages de chaque salon et diffusion des nouveaux messages via WebSocket authentifié.
- Conversations privées et groupes avec participants vérifiés, historique et diffusion WebSocket.
- Rôles personnalisés, attribution aux membres et restrictions de lecture et d’écriture par salon.
- Rappels sur les messages et notifications persistantes consultables depuis l’en-tête du chat.
- Liste des membres et interface réorganisée pour les petits écrans.
- Données conservées dans `%APPDATA%\Orbit` dans l’application installée.

## Discuter sur le même réseau sans HTTPS

Orbit peut fonctionner en hôte sur un réseau local de confiance, sans domaine ni certificat HTTPS. Sur le PC qui gardera les données, démarre Orbit avec l’argument `--host-lan` (dans les propriétés du raccourci Orbit, ajoute `--host-lan` dans le champ **Cible**, après le chemin de `Orbit.exe`). En développement, utilise `npm run start:lan`. Le serveur écoute sur le port TCP `3210` et Orbit affiche les adresses à partager.

Sur les autres PC ou téléphones connectés au même Wi‑Fi, ouvre une des adresses affichées dans un navigateur. Chacun crée son compte sur le même serveur Orbit et voit les mêmes communautés et messages. L’hôte doit rester allumé et Orbit doit rester ouvert. Si Windows demande l’accès au réseau, autorise Orbit uniquement sur un réseau privé de confiance. Ne configure pas de redirection de port sur le routeur et ne partage pas cette adresse hors du réseau local.

Le HTTP local n’est pas chiffré : les personnes capables d’observer ce réseau pourraient lire le trafic. Utilise seulement un Wi‑Fi de confiance. Ce mode ne permet pas de joindre quelqu’un depuis un autre réseau. Pour cela, il faudra un serveur accessible à distance avec une connexion chiffrée (HTTPS/WSS ou un réseau privé chiffré).

## Limites actuelles

Cette version est un socle local, pas encore l’ensemble du produit demandé. En mode normal, les comptes restent sur un seul PC. Le mode hôte LAN partage ces comptes entre les appareils du même réseau, mais ne synchronise rien entre réseaux. Un code d’invitation ne permet de joindre qu’une communauté hébergée par le même service Orbit.

Les véritables posts et réponses de forum/threads, la modération avancée, les bots, la recherche sur tout l’historique, les pièces jointes et les événements ne sont pas encore implémentés. Le type « forum » est enregistré, mais les messages de ce type utilisent encore le flux de messages courant.

Avant une mise en ligne, il faudra ajouter l’hébergement HTTPS/WSS, la sauvegarde et restauration de base, la récupération de compte et les protections d’exploitation adaptées. WebRTC à plusieurs participants demandera aussi une infrastructure de relais TURN.

## Vérification

Lance les tests d’intégration avec `npm test`. Ils démarrent un serveur temporaire et vérifient l’authentification, les rôles, la création de salons et d’invitations, les accès privés aux conversations, les événements WebSocket et la persistance après redémarrage.

## Technologies

- Electron pour l’application de bureau Windows.
- Node.js, SQLite et WebSocket pour le serveur local.
- `electron-builder` et NSIS pour le setup Windows.

## Navigation et confort

- `Ctrl+F` (ou `⌘F` sur Mac) lance la recherche locale dans les 100 derniers messages chargés du salon ou de la conversation ouverte.
- Le bouton ☼ / ☾ alterne entre les thèmes sombre et clair; le choix est conservé sur l’appareil.
- Survole un message pour afficher ses actions; `ID` copie son identifiant lorsque l’application a accès au presse-papiers.

## Vocal des salons

Clique sur **Rejoindre** dans le salon, puis autorise le microphone. Jusqu’à huit connexions peuvent échanger de l’audio directement via WebRTC. Couper le micro conserve la réception audio. Changer de salon ou perdre la connexion au serveur libère le micro. Pour reprendre, rejoins le vocal à nouveau.

La capture micro nécessite une origine sécurisée (application locale, localhost ou HTTPS). Sur un autre appareil ouvert en HTTP local, seule la messagerie est disponible. Par défaut, WebRTC cherche un trajet direct. Un hébergeur peut configurer STUN et TURN pour les réseaux qui nécessitent un relais. Le test Windows utilise deux sessions Electron isolées et des microphones et caméras virtuels pour vérifier la réception audio et vidéo dans les deux sens.

## Orbit 2.0.0 en préversion

Ctrl+K ouvre la palette des salons, conversations et outils. Le carnet personnel synchronise le texte entre les sessions du compte. Deux éditions concurrentes provoquent une erreur explicite pour préserver le texte. Les membres d’une communauté peuvent créer et cocher ses tâches. Le panneau Apparence propose un mode AMOLED, une couleur d’accent et un mode concentration.

Le vocal est également accessible depuis une conversation privée ou un groupe. Chaque piste distante dispose de son propre volume. Pour traverser des réseaux distincts, configurez le serveur avec `ORBIT_STUN_URL` (par exemple `stun:relay.example.org:3478`), `ORBIT_TURN_URL` et `ORBIT_TURN_SECRET`. Le serveur TURN doit accepter les identifiants temporaires TURN REST avec ce même secret. Le backend émet des identifiants valables une heure. Le relais et son hébergement sont à fournir séparément.

### API complémentaire

Les routes exigent le cookie de session, et les écritures exigent une origine autorisée. GET /api/notebook retourne body et revision. PUT sur la même route accepte ces deux champs et retourne 409 en cas de conflit. GET et POST /api/servers/{id}/tasks listent et créent les tâches. PUT /api/servers/{id}/tasks/{task} accepte un booléen done. GET /api/ice retourne les serveurs ICE configurés pour le client connecté.

### Sauvegarde et restauration

Depuis les sources, avec Node.js et un volume acceptant les liens physiques (par exemple NTFS), exécutez `node scripts/database-copy.mjs "chemin/vers/orbit.sqlite" "sauvegardes/orbit-decembre.sqlite"`. Créez le dossier de destination au préalable. SQLite capture les transactions validées, même si le serveur reste ouvert. Le script contrôle l’intégrité avant publication et refuse d’écraser un fichier.

Pour restaurer, choisissez un **nouveau dossier vide** et lancez la même commande depuis la sauvegarde vers `nouveau-dossier/orbit.sqlite`. Démarrez ensuite le serveur en pointant `APP_DATA_DIR` sur ce dossier. La base contient des conversations privées et des sessions. Stockez ses copies dans un emplacement à accès restreint.

# Démarrer Orbit Rust Preview

Le client et le serveur sont distribués séparément. Le client Tauri utilise WebView2 sous Windows. Pour un essai à deux sur le même PC, ouvrez le client Windows et un navigateur à http://127.0.0.1:7404, puis créez deux comptes. Créez un salon dans le premier, cliquez sur **Inviter** et saisissez le code dans **Rejoindre** sur le second. **Rejoindre le vocal** demande l’accès au microphone. Le propriétaire peut inviter plusieurs utilisateurs. Chaque invitation expire après 24 heures et sert une fois.

## Serveur local

Installez Rust stable avec les outils de compilation natifs, Node.js 24 ou ultérieur et PostgreSQL. Créez une base dédiée avec un compte qui en est propriétaire. Depuis la racine du dépôt, sous PowerShell, utilisez votre propre chaîne de connexion PostgreSQL dans la variable d’environnement `DATABASE_URL`. Placez les secrets dans l’environnement du processus.

```powershell
npm --prefix apps/web ci
npm --prefix apps/web run build
cargo build --release --locked
.\target\release\orbit-server.exe
```

Le serveur applique les migrations au démarrage puis sert le client web compilé. Ouvrez http://127.0.0.1:7404/api/health pour contrôler son accès à la base. Pour installer le client Windows compilé, lancez le fichier NSIS **Orbit Preview**. Gardez le serveur actif pour ouvrir une session et recevoir les messages. Les brouillons restent dans le profil du navigateur ou de WebView2 utilisé. Une nouvelle ouverture du client demande une authentification.

## Docker Compose et accès distant

Depuis la racine, définissez `ORBIT_DB_PASSWORD` avec un secret aléatoire hexadécimal, puis lancez `docker compose -f infrastructure/compose.yaml up --build -d`. Le volume nommé conserve PostgreSQL. Le port publié écoute uniquement sur l’hôte local. L’interface web est servie par le même processus que l’API. Pour permettre un accès distant, placez le service derrière un proxy HTTPS administré prenant en charge les mises à niveau WebSocket. La capture média du navigateur nécessite un contexte sécurisé. Le client Windows de cette préversion se connecte uniquement au serveur local.

Le vocal utilise un maillage WebRTC limité à huit connexions par salon et un seul processus de signalisation. Les pairs négocient les codecs du navigateur. Pour utiliser un relais coturn administré, configurez le serveur avec `ORBIT_TURN_URL`, `ORBIT_TURN_SECRET` et, si nécessaire, `ORBIT_STUN_URL`. Le secret doit correspondre au secret REST de coturn. Les clients autorisés reçoivent un identifiant temporaire valable une heure. `ORBIT_ICE_POLICY=relay` impose le relais. Les tests locaux utilisent des candidats directs.

## Sauvegarde et reprise d’Orbit 3

1. Repérez la base de l’instance 3 et créez un répertoire privé pour la sauvegarde. Avec Node.js 24 ou ultérieur, lancez `node scripts/database-copy.mjs ORIGINAL.sqlite BACKUP.sqlite`. Le script utilise la sauvegarde SQLite en ligne et refuse une destination existante.
2. Sur une base PostgreSQL de test séparée, définissez `DATABASE_URL` puis lancez `orbit-migration BACKUP.sqlite`. La source est ouverte en lecture seule. L’outil exige les migrations SQLite 1 à 16, contrôle l’intégrité et les clés étrangères, vérifie le type et la valeur de chaque cellule écrite, puis valide la transaction. Un conflit de schéma, un type inconnu ou une valeur incompatible annule l’import.
3. Le schéma privé `orbit3_stage` contient les tables, les pièces jointes binaires, les séquences et les définitions SQL d’origine. Archivez la sauvegarde SQLite et limitez l’accès au staging, qui contient des données de compte et de session. Les données natives du serveur 4 résident dans `orbit4`. La conversion des identités, des permissions et des conversations vers ce schéma reste à réaliser.
4. Continuez à utiliser le serveur 3 pour les données existantes. Pour restaurer un instantané, copiez-le avec le même script vers un **nouveau dossier vide** et démarrez la version 3 avec `APP_DATA_DIR` pointant sur ce dossier. Les écritures effectuées indépendamment dans la préversion 4 ne sont pas reportées en 3.

## API et sécurité

| Méthode et route | Contrat |
|---|---|
| GET /api/health | Disponibilité du processus et requête PostgreSQL |
| POST /api/register, /api/login | JSON avec username et password, réponse contenant token |
| GET, DELETE /api/session | Identité courante ou révocation du jeton présenté |
| GET, POST /api/rooms | Liste des salons de l’utilisateur ou création avec name |
| POST /api/rooms/{id}/invite, POST /api/join | Création par le propriétaire, puis consommation atomique de code |
| GET /api/rooms/{id}/messages | Derniers 100 messages ou curseur exclusif after ou before, ordre croissant |
| POST /api/rooms/{id}/messages | body et nonce unique par expéditeur et salon. Réponse seq après validation de la transaction |
| WS /api/rooms/{id}/live | Jeton en première trame. À chaque sync, relire l’historique après le dernier seq confirmé |
| WS /api/rooms/{id}/call | Jeton en première trame. ready fournit les pairs et les serveurs ICE, signal échange SDP et candidats, left signale un départ |
| GET /api/search?q=… | Recherche PostgreSQL parmi les salons accessibles, résultats par pages de 50 avec offset |
| GET /api/bookmarks | Favoris privés paginés avec offset |
| POST, DELETE /api/bookmarks/{room}/{seq} | Enregistrement idempotent ou retrait pour le compte courant |

Les requêtes HTTP privées utilisent l’en-tête `Authorization: Bearer <jeton>`. Les mots de passe utilisent Argon2id. Seuls les condensats des jetons et invitations sont conservés. Une session expire après sept jours. Le client conserve son jeton en mémoire. L’application Tauri n’accorde aucune capacité native au contenu web. La signalisation et la lecture de messages revérifient l’accès au salon. Le budget d’authentification est global au processus. Une exposition publique requiert encore une revue de sécurité, la limitation du trafic par identité et l’exploitation du proxy TLS.

## Compilation et vérification

Le banc d’intégration lance aussi l’ancien serveur Node pour générer une base SQLite réaliste. Installez ses dépendances depuis la racine avec `npm ci --omit=dev --ignore-scripts`. La validation standard part de la première migration PostgreSQL. `ORBIT_FRESH_DB=1` exerce le démarrage sans schéma préalable.

Utilisez les lockfiles Cargo et npm de la branche. Pour construire l’application locale après le build web, installez la CLI Tauri 2 et exécutez `cargo tauri build --bundles nsis` dans `apps/desktop`. La configuration prévoit également AppImage et DMG sur leurs systèmes natifs.

```text
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo build --release --locked
npm --prefix apps/web run lint
npm --prefix apps/web test
npm --prefix apps/web run build
```

Pour l’intégration, définissez `PG_BIN` sur un répertoire contenant initdb, postgres et pg_ctl, puis exécutez `node scripts/verify-rust.mjs` en tant qu’utilisateur ordinaire. Le test démarre un cluster temporaire et deux générations de serveur. `ORBIT_BROWSER_TEST=1` ajoute deux clients Chromium avec périphériques de capture de test. Installez Chromium depuis `apps/web` avec `npx playwright install chromium` ou indiquez son exécutable avec `CHROMIUM_PATH`. `ORBIT_BENCH=1` mesure la lecture de l’identité authentifiée sur chaque génération. Pour vérifier le client Windows installé, utilisez `scripts/check-preview-installer.ps1 -Installer CHEMIN_EXE -PgBin CHEMIN_PG` sur un compte Windows sans Orbit Preview déjà enregistré. Le test désinstalle son application à la fin.


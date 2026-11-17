# Konnectik — architecture et cas d’usage de bout en bout

> Document de référence opérationnel. Dernière mise à jour : 16 novembre 2026.
>
> Les mentions **confirmé** proviennent du code, du schéma Supabase ou des
> observations de production consignées dans le dépôt. **Attendu** décrit le
> contrat produit à respecter. **Non vérifié** signale une dépendance externe qui
> n’a pas encore été démontrée de bout en bout.

## 1. Vision et invariants

Konnectik permet à un utilisateur de trouver une K-Zone, acheter du temps Wi-Fi,
activer ce droit sur un point d’accès réellement disponible, puis consommer ce
temps jusqu’à l’arrêt ou l’expiration. Le dashboard sert aux administrateurs et
aux exploitants de zones. Supabase porte l’identité et les états métier. Le VPS
relaie les contrôles et commandes réseau vers les MikroTik au travers de
WireGuard.

Les invariants du produit sont :

1. une confirmation Mobile Money authentique crédite une seule fois le bon
   portefeuille ;
2. une commande d’achat stable débite une seule fois et crée un seul droit ;
3. une K-Zone périmée, inconnue, hors ligne ou en maintenance ne peut pas être
   activée ;
4. le GPS prouve seulement une proximité approximative, jamais la réception du
   SSID ni l’accès à Internet ;
5. une activation répétée avec le même identifiant ne crée ni segment ni compte
   Hotspot supplémentaire ;
6. le temps payé ne commence qu’après confirmation de la configuration réseau ;
7. la fin métier du segment et la révocation réseau sont deux états distincts ;
8. une réponse HTTP ou un toast ne prouve pas l’accès à Internet.

## 2. Composants et dépôts

| Composant | Emplacement | Rôle | État connu |
|---|---|---|---|
| PWA utilisateur | dépôt `appweb`, Next.js 16 | Authentification, carte, portefeuille, forfaits, sessions | Production sur `https://app.konnectik.cm/`; publication Apache/Passenger observée, mécanisme Hodi/Hodifly |
| Dashboard | dépôt frère `konnectik-hub`, Vite/React | Administration, exploitants, AP, santé et provisionnement | Build local valide historiquement ; domaine public en erreur Passenger `MODULE_NOT_FOUND` au dernier relevé |
| Supabase | projet cloud lié | Auth, PostgreSQL, RLS, RPC, Edge Functions | Source de vérité métier |
| Relais réseau | VPS `187.124.112.189`, `/opt/konnectik-relay` | Santé des routeurs, commandes Hotspot, gestion contrôlée des peers | Service systemd ; API Node locale ; accès extérieur protégé |
| WireGuard | interface `wg0` du VPS et peers MikroTik | Tunnel de gestion entre relais et routeurs | UDP 51820 ; 11 peers observés ; aucun paquet entrant après le redémarrage lors du dernier diagnostic |
| MikroTik/RouterOS | chaque K-Zone | Wi-Fi, Hotspot/portail captif, comptes temporaires, sessions | Aucun routeur pilote n’a encore validé le parcours Internet complet |
| Netwallet | service externe | Demande et confirmation Mobile Money | Contrat callback documenté ; sandbox authentique non validé de bout en bout |
| Scheduler réseau | systemd sur le VPS | Appelle `reconcile-network` périodiquement | Installé, authentifié par JWT public + secret de réconciliation |

Les copies anciennes des fonctions Edge ont été retirées de `konnectik-hub`. Son
script `scripts/check-edge-boundary.mjs` bloque le build si des fonctions métier
protégées réapparaissent. Le dépôt autoritaire pour ces fonctions est `appweb`.

## 3. Vue d’ensemble

```mermaid
flowchart LR
  U[Utilisateur] --> PWA[PWA appweb]
  A[Admin / exploitant] --> HUB[Dashboard konnectik-hub]
  PWA -->|JWT utilisateur, HTTPS| SB[Supabase Auth + PostgreSQL]
  HUB -->|JWT admin/owner, HTTPS| SB
  PWA -->|HTTPS + JWT| EF[Edge Functions]
  HUB -->|HTTPS + JWT| EF
  EF -->|RPC atomiques / service role| SB
  EF -->|X-API-Key, HTTPS| RELAY[Relais VPS Node]
  RELAY -->|WireGuard UDP 51820| WG[wg0]
  WG --> ROS[MikroTik RouterOS]
  ROS --> HS[Hotspot / portail captif]
  PWA -->|demande de recharge| EF
  EF -->|API HTTPS| NW[Netwallet]
  NW -->|callback HTTPS authentifié| EF
  TIMER[Timer systemd] -->|JWT + X-Reconcile-Key| EF
  RELAY -->|record_ap_health| SB
```

Le trafic Internet du terminal passe par le MikroTik et son accès WAN. Il ne
transite pas par l’application. Le tunnel WireGuard sert au plan de gestion ; il
ne constitue pas à lui seul une preuve que le Hotspot ou Internet fonctionne.

## 4. Sources de vérité et responsabilités

| Domaine | Source de vérité | Écrivain autoritaire | Lecteurs principaux |
|---|---|---|---|
| Identité | Supabase Auth | Supabase Auth | PWA, dashboard, Edge Functions |
| Rôle | `user_roles` | procédure administrative/trigger sécurisé | RLS, dashboard |
| Solde et écritures | portefeuille + transactions PostgreSQL | RPC financières atomiques | PWA, dashboard |
| Plans | `bundle_plans` | administration autorisée | PWA, achat |
| Droits achetés | `user_bundles` | `purchase_bundle_atomic` | PWA, activation |
| Sessions métier | `session_segments` | `start-segment`, `end-segment`, reconciliateur | PWA, dashboard |
| AP configurés | `access_points` | administration/provisionnement contrôlé | catalogue, santé, activation |
| Santé AP | colonnes d’autorité de `access_points` + `ap_health_log` | `record_ap_health` appelé par le collecteur | RPC catalogue, PWA, dashboard |
| Peers réels | configuration `wg0` du VPS | endpoint interne de provisionnement | reconciliateur/provision-router |
| Comptes/sessions réseau | RouterOS Hotspot | relais, à la demande des fonctions Edge | read-back relais, opérateur |

`ap_health_log` est un historique de mesures, pas une source indépendante qui
peut rendre un AP disponible. Le catalogue doit utiliser
`list_access_points_catalog`, qui dégrade toute preuve périmée vers `unknown`.

## 5. PWA utilisateur

### 5.1 Inscription et connexion

- L’utilisateur s’inscrit ou se connecte via Supabase Auth.
- Toute inscription publique reçoit uniquement le rôle `user`, quelles que soient
  les métadonnées envoyées par le navigateur.
- Les comptes `owner` et `admin` existants sont conservés ; une promotion doit
  emprunter un parcours administratif distinct.
- La PWA conserve la session Supabase, puis charge profil, portefeuille, plans,
  droits et catalogue AP soumis aux RLS.

### 5.2 Carte et sélection d’une K-Zone

- `lib/supabase/queries.ts` appelle `list_access_points_catalog`.
- La carte Leaflet affiche une K-Zone même indisponible, avec disponibilité,
  proximité, raison et date de dernière vérification.
- Cliquer un marqueur ouvre un popup puis une fiche détaillée. Déplacer ou zoomer
  la carte doit fermer la fiche et restaurer les interactions Leaflet.
- L’action de connexion reste désactivée si la disponibilité ou la proximité ne
  sont pas prouvées. L’utilisateur peut toujours consulter ses droits et forfaits.

### 5.3 Proximité

La décision utilise les coordonnées et le rayon `propagation_radius_m` de l’AP,
ainsi que latitude, longitude, précision et date de la position utilisateur. Une
position refusée, ancienne ou trop imprécise produit « proximité non vérifiée ».
À la limite, l’incertitude GPS est traitée conservativement. Ces données sont
revalidées côté `start-segment`; les valeurs de statut envoyées par le client ne
sont jamais autoritaires.

## 6. Recharge Mobile Money

```mermaid
sequenceDiagram
  participant U as Utilisateur
  participant P as PWA
  participant I as initiate-recharge
  participant DB as PostgreSQL
  participant N as Netwallet
  participant W as recharge-webhook

  U->>P: Saisit montant et numéro
  P->>I: Commande avec référence stable
  I->>DB: Persiste la commande avant l'appel externe
  I->>N: Demande Mobile Money
  N-->>I: Acceptée, rejetée ou réponse ambiguë
  N->>W: Callback HTTPS + X-CallbackToken
  W->>W: Vérifie le jeton et normalise le statut
  W->>DB: confirm_recharge_atomic
  DB-->>W: Crédit unique / rejeu idempotent
  W-->>N: Accusé de traitement
  P->>DB: Relit portefeuille et transaction
```

Une absence de réponse Netwallet laisse l’opération `unknown`, jamais `failed`.
La référence prestataire et la référence interne permettent une confirmation
tardive. La contrainte d’unicité et `confirm_recharge_atomic` empêchent le double
crédit. Aucun débit/crédit ne doit dépendre d’un état React ou d’un toast.

Variables nécessaires, noms uniquement : `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `NETWALLET_API_KEY`, identifiants/clé secondaire
Netwallet et secret de callback selon le contrat fournisseur.

## 7. Achat d’un forfait

1. La PWA génère une `idempotency_key` avant l’appel et la conserve dans
   `sessionStorage` tant que le résultat reste ambigu.
2. `purchase-bundle` authentifie l’utilisateur et appelle
   `purchase_bundle_atomic`.
3. La transaction verrouille les données nécessaires, vérifie le plan et le
   solde, débite le portefeuille, écrit le mouvement et crée un `user_bundles`.
4. Un rejeu de la même clé retourne le même résultat. Deux clés différentes sont
   deux commandes distinctes et doivent chacune satisfaire le solde.
5. Une panne au milieu de la transaction ne doit laisser ni débit isolé ni droit
   orphelin.

L’achat d’un droit ne signifie pas que l’AP est immédiatement utilisable. La PWA
doit le dire lorsque toutes les K-Zones sont indisponibles.

## 8. Disponibilité d’un AP

L’état calculé est `online`, `offline`, `maintenance` ou `unknown`. Une preuve
est fraîche pendant 180 secondes. Pour être `online`, il faut une preuve récente
du tunnel, une réponse RouterOS et une vérification Hotspot. Un handshake seul ne
suffit pas. Une preuve périmée ou l’échec du collecteur devient `unknown` ou
`offline`, jamais `online` par défaut.

Le relais effectue des lectures sans créer d’utilisateur :

1. observe le handshake/état WireGuard ;
2. interroge une ressource RouterOS avec délai court ;
3. vérifie le profil/service Hotspot ;
4. appelle la RPC transactionnelle `record_ap_health` ;
5. la RPC met à jour l’état courant et ajoute l’événement de santé.

Le trigger historique `freeze_ap_status_for_demo`, qui transformait les états
hors ligne en ligne, a été supprimé. Il ne doit jamais être réintroduit.

## 9. Provisionnement d’une K-Zone et de WireGuard

### 9.1 États explicites

Le dashboard distingue :

1. `configuration_prepared` : adresse et matériaux de configuration réservés ;
2. `peer_applied_on_vps` : le peer exact a été relu sur le VPS ;
3. `handshake_observed` : un échange WireGuard récent est observé ;
4. `routeros_reachable` : l’API de gestion répond dans le tunnel ;
5. `hotspot_verified` : le Hotspot attendu répond.

« Peer présent » ne signifie jamais « routeur connecté ».

### 9.2 Procédure attendue pour un nouvel AP

1. Créer l’AP avec coordonnées vérifiées, rayon, exploitant et état initial
   `unknown`/maintenance.
2. Appeler `provision-router` avec un identifiant d’opération stable.
3. Réserver atomiquement une adresse tunnel unique et préparer la paire de clés.
4. Vérifier si le peer exact existe déjà sur le VPS ; créer uniquement ce qui
   manque ; refuser tout conflit d’adresse ou de clé.
5. Après un timeout d’écriture, relire le peer avant toute nouvelle tentative.
6. Remettre la clé privée une seule fois à l’opérateur, sur un canal protégé. Une
   reprise ne la renvoie pas. Une exposition impose une rotation explicite.
7. Configurer le MikroTik avec la clé publique du VPS, l’endpoint public du VPS,
   UDP 51820, les réseaux autorisés et un keepalive adapté au NAT.
8. Autoriser l’API RouterOS uniquement depuis le tunnel de gestion ; créer et
   tester le profil Hotspot attendu sans compte client réel.
9. Attendre successivement handshake, RouterOS et Hotspot. Seul le collecteur de
   santé peut ensuite faire apparaître l’AP `online`.

La valeur `wg_private_key_encrypted` ne doit contenir qu’un chiffré authentifié,
jamais une clé en clair simplement encodée. Les clés privées et secrets ne doivent
pas être journalisés, renvoyés au navigateur lors d’une reprise, ni committés.

### 9.3 Reconciliateur de provisionnement

Il compare la base et la configuration VPS. Il peut compléter un peer manquant
uniquement lorsqu’une opération autoritaire non ambiguë l’ordonne. Il ne supprime
jamais un peer, ne réattribue jamais une adresse et ne régénère jamais une clé à
cause d’un handshake absent. Les conflits sont placés en intervention manuelle.

## 10. Activation d’un droit

```mermaid
sequenceDiagram
  participant P as PWA
  participant S as start-segment
  participant DB as PostgreSQL
  participant R as Relais VPS
  participant M as MikroTik
  participant T as Terminal test

  P->>S: bundle_id, ap_id, GPS, activation_id stable
  S->>DB: Relit AP et droit autoritaires
  S->>S: Santé fraîche + proximité + solde temps
  S->>R: POST router/health
  R->>M: Lecture RouterOS + Hotspot
  M-->>R: Santé confirmée
  S->>DB: Réserve/reprend le segment par activation_id
  S->>R: POST hotspot/add-user + operation_id
  R->>M: Lecture avant écriture, PUT si absent
  R->>M: Lecture de confirmation
  R-->>S: configuration_applied/verified
  S->>DB: Active segment, started_at et scheduled_end ensemble
  S-->>P: Segment actif
  T->>M: Authentification captive
  M-->>T: Session Hotspot
  T->>T: Vérification DNS + HTTPS Internet
```

`start-segment` authentifie l’utilisateur, vérifie l’appartenance et l’état du
droit, puis applique les contrôles d’AP et de GPS avant de créer/activer le
segment. Les erreurs attendues sont distinctes : AP absent, non disponible,
maintenance, santé périmée, routeur non configuré, santé RouterOS/Hotspot en
échec, GPS absent/imprécis/périmé et hors zone.

L’`activation_id` est généré avant l’appel et conservé après une réponse ambiguë.
Le relais utilise un `operation_id`, lit avant d’écrire et relit après l’écriture.
Deux identifiants d’activation différents pour le même droit ne doivent pas
produire deux segments actifs : la base impose également cette exclusion.

Trois niveaux de preuve doivent rester séparés : configuration RouterOS
appliquée, session Hotspot active, Internet réellement accessible. Le troisième
nécessite un terminal connecté au SSID, une authentification captive et des tests
DNS/HTTPS. **Ce parcours réel reste non vérifié faute d’AP pilote/CHR.**

## 11. Arrêt, expiration et réconciliation

- `end-segment` ferme atomiquement un segment actif, calcule le temps utilisé et
  place la révocation en `revocation_pending`.
- Le relais supprime l’utilisateur Hotspot et sa session active, puis effectue une
  lecture de confirmation.
- Une réponse perdue est reprise avec `operation_id = revoke-<segment_id>`.
- `reconcile-network` expire et réclame les segments via
  `claim_network_reconciliation`; `SKIP LOCKED` empêche deux workers de traiter la
  même ligne en même temps.
- Un échec temporaire reste visible et planifié. Après huit échecs, une alerte
  durable exige vérification et révocation manuelles dans RouterOS.
- La base peut donc dire `ended` tout en conservant `revocation_pending` ou
  `revocation_error`. Cette divergence ne doit jamais être masquée.

Le scheduler de production appartient au VPS, tourne sous systemd et appelle la
fonction avec `Authorization`/`apikey` publics et `X-Reconcile-Key`. Les valeurs
des secrets ne figurent ni dans ce document ni dans les journaux.

## 12. Configuration attendue d’un MikroTik

Cette section est un contrat, pas la preuve des onze routeurs existants.

- RouteurOS à jour et horloge synchronisée.
- Interface WireGuard dédiée avec clé privée propre au routeur.
- Peer VPS avec la bonne clé publique, l’endpoint/port UDP 51820, les
  `allowed-address` du plan de gestion et un persistent keepalive si le routeur
  est derrière NAT.
- Adresse tunnel unique correspondant exactement à celle réservée en base et sur
  le VPS ; aucune dérivation implicite si elle n’est pas démontrée.
- Pare-feu n’exposant pas l’API RouterOS à Internet ; accès limité au tunnel.
- Certificat et API RouterOS selon le mode attendu par le relais.
- Hotspot sur le bridge/interface Wi-Fi approprié, pool DHCP, DNS et NAT WAN.
- Profil Hotspot attendu par le relais, portail captif et règle de durée cohérents.
- Journalisation de handshake, API, création/suppression d’utilisateur et sessions
  sans mot de passe ni clé privée.

Diagnostic dans cet ordre : alimentation/WAN, résolution et UDP vers le VPS,
correspondance des clés, handshake, routes du tunnel, API RouterOS, Hotspot,
authentification captive, DNS puis HTTPS Internet.

## 13. Dashboard

Le dashboard est une SPA Vite servie par un petit serveur Node/Passenger. Sa
racine doit envoyer vers `/signin`; après authentification, seules les personnes
ayant `admin` ou `owner` accèdent aux routes protégées. L’inscription publique ne
fabrique plus de propriétaire. La création/promotion d’un exploitant est une
action administrative séparée.

Fonctions attendues : inventaire des AP, santé autoritaire et dernière preuve,
provisionnement reprenable, exploitants, plans, utilisateurs, transactions,
sessions, revenus et alertes réseau. Les vues doivent relire les mêmes états que
la PWA ; elles ne doivent pas calculer « en ligne » depuis une simple présence de
peer ou une ancienne ligne de `ap_health_log`.

Publication actuelle : `hodifly.json` utilise Node 24, `bun install
--frozen-lockfile`, `bun run build`, puis `app.js`. `app.js` charge `server.cjs`,
qui sert `dist` et remet les routes SPA vers `index.html` à travers le socket
Passenger. Le dernier journal fourni prouve uniquement une erreur
`MODULE_NOT_FOUND` sous Node 24.21.0 ; le nom du module absent est tronqué. Il
faut le premier bloc complet de l’erreur et les journaux `~/logs/` pour trancher
entre dépendance absente, mauvais répertoire de release ou mauvais point d’entrée.

## 14. Déploiement et retour arrière

### PWA

1. Tests de fiabilité et `npm run build`.
2. Commit/push de `main`, puis attendre le déploiement Hodi/Hodifly.
3. Prouver la version par le commit de release ou le hash des artefacts servis ;
   une page qui s’affiche ne suffit pas.
4. Vérifier login, catalogue, GPS, achat sans débit et service worker.
5. Retour arrière : republier le dernier commit/artefact validé.

### Dashboard

1. `bun install --frozen-lockfile`, garde-fou Edge, tests et build.
2. Vérifier que le lockfile ne change pas ; sinon le mettre à jour et le committer
   avant publication.
3. Vérifier point d’entrée Passenger, présence de `dist`, code de statut, assets
   et navigation SPA.
4. Conserver les cinq releases Hodi et documenter l’identifiant restaurable.

### Supabase

1. Tester chaque migration contre une base éphémère issue du schéma cloud.
2. Contrôler dépendances, contraintes, grants et RLS.
3. `supabase db push --dry-run`, puis mécanisme normal ; ne jamais marquer une
   migration manuellement ni réécrire l’historique.
4. Déployer les fonctions après leurs migrations et conserver versions/artefacts
   précédents.
5. Les migrations financières ne se « rollbackent » jamais par suppression de
   données : on restaure les appelants puis on réconcilie en avant.

### Relais

1. Comparer l’empreinte du fichier exécuté à la version auditée.
2. Sauvegarder le fichier exécuté, appliquer le patch exact, `node --check`, tests
   sur faux RouterOS, puis redémarrage contrôlé.
3. Vérifier `/health`, santé en lecture seule, logs et appels Supabase.
4. Retour arrière : restaurer la sauvegarde nommée, vérifier la syntaxe, redémarrer
   le service et confirmer l’empreinte.

## 15. Sécurité et secrets

Les secrets résident dans les variables Supabase Edge, le VPS/systemd ou le
gestionnaire de l’hébergeur. Le navigateur ne reçoit que la clé publique Supabase.
Noms principaux : `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `MIKROTIK_RELAY_URL`,
`MIKROTIK_RELAY_API_KEY`, `RECONCILE_NETWORK_KEY` et les variables Netwallet.

La clé `service_role`, les clés WireGuard privées, mots de passe RouterOS et
secrets de callback ne doivent jamais apparaître dans le frontend, les captures,
les commandes partagées, Git ou les rapports. Une exposition impose rotation,
mise à jour des consommateurs puis révocation de l’ancien secret.

## 16. Observabilité minimale

Chaque opération doit porter un identifiant corrélable non personnel : référence
de recharge, `idempotency_key`, `activation_id`, `operation_id`, `segment_id`.
Les logs doivent indiquer composant, étape, résultat, tentative, durée et code
d’erreur, tout en masquant téléphone, email, IP personnelle, jeton et secret.

Métriques attendues : fraîcheur de santé AP, AP par état, handshakes récents,
RouterOS/Hotspot joignables, recharges inconnues, callbacks dupliqués, achats
rejoués, taux d’activation, révocations en attente/erreur, alertes après huit
échecs, segments actifs au-delà de l’échéance et version réellement servie de
chaque application.

## 17. État de production connu et limites

- Les trois AP observés sont `unknown` avec raison « No WireGuard handshake » ;
  la PWA refuse correctement l’activation.
- Onze peers existent sur le VPS, mais aucun paquet entrant post-redémarrage n’a
  été observé au dernier diagnostic. Cela ne prouve pas que les routeurs sont
  physiquement éteints.
- Deux AP n’avaient pas de `router_ip`; aucune valeur ne doit être inventée.
- Les migrations financières, disponibilité, protection signup,
  provisionnement et récupération d’activation sont consignées dans
  `supabase/migrations/`.
- Les fonctions d’activation, arrêt et réconciliation ainsi que le patch relais
  ont été déployés selon le journal du projet, mais leur effet sur un véritable
  portail captif et Internet reste non vérifié sans AP pilote.
- Le scheduler de réconciliation fonctionne, mais une révocation RouterOS réelle
  reste à démontrer.
- Le callback Netwallet authentique exactement une fois n’a pas été prouvé par un
  événement sandbox officiel.
- Le dashboard public reste bloqué par une erreur Passenger `MODULE_NOT_FOUND` ;
  le module exact manque dans la capture fournie.

## 18. Critères de validation de bout en bout

Une K-Zone n’est déclarée opérationnelle que si les preuves suivantes existent,
dans l’ordre : handshake frais, API RouterOS, Hotspot, `record_ap_health`, catalogue
`online`, affichage PWA, création idempotente du compte test, authentification
captive, session Hotspot visible, DNS puis HTTPS Internet.

Le lot activation est validé uniquement si le même droit supporte rejeu et réponse
perdue sans doublon. Le lot expiration est validé uniquement si arrêt manuel et
échéance suppriment compte/session réseau, si les réponses perdues sont reprises,
et si l’échec reste visible jusqu’à réconciliation ou intervention humaine.

## 19. Références dans le dépôt

- PWA et navigation : `app/page.tsx`, `hooks/use-app-state.ts`.
- Carte : `components/map/leaflet-map.tsx`, `components/screens/map-screen.tsx`,
  `components/ap-detail-sheet.tsx`.
- Appels Supabase : `lib/supabase/queries.ts`,
  `lib/supabase/edge-functions.ts`.
- Paiement et achat : `supabase/functions/initiate-recharge/`,
  `recharge-webhook/`, `purchase-bundle/`.
- Réseau : `start-segment/`, `end-segment/`, `reconcile-network/`,
  `reconcile-ap-health/`, `provision-router/`.
- Relais et runbook : `infrastructure/konnectik-relay/`.
- Schéma : `supabase/migrations/` ; propositions bloquées dans
  `supabase/migration-proposals/`.
- Tests : `tests/reliability/`, `tests/sql/`.
- Journal détaillé de déploiement :
  `docs/architecture/reliability-rollout.md`.

## 20. Contrôle de production du 17 novembre 2026

- PWA : carte, popup, portefeuille, sessions, notifications, profil,
  parrainage, cartes cadeaux, paramètres et aide chargés sans erreur avec le
  compte technique. Un rechargement authentifié reste directement sur la carte
  et n’affiche plus transitoirement la complétion du profil.
- Carte : quatre marqueurs sont servis. Ouvrir un marqueur affiche seulement le
  popup Leaflet et ne déclenche plus simultanément la grande fiche AP.
- Dashboard : build Vite, garde-fou Edge, huit tests et serveur Node local
  réussis. La production renvoie toutefois HTTP 500 Passenger après le
  déploiement Hodi du commit `a1a6d69`; la première ligne complète du
  `MODULE_NOT_FOUND` manque encore pour identifier le fichier recherché.
- Base/VPS : quatre AP en base correspondent à quatre peers exacts parmi douze
  peers VPS. Aucun des douze peers n’a de handshake observé. Les quatre AP sont
  `unknown`/`disconnected` avec la raison `No WireGuard handshake`.
- Provisionnement : trois AP restent à `configuration_prepared` malgré leur peer
  exact ; un est à `peer_applied_on_vps`. Trois n’ont pas de `router_ip`.
  `reconcile-router-provisioning` existe localement mais n’est ni déployé ni
  planifié ; sa variable `ROUTER_PROVISIONING_CRON_TOKEN` n’est pas configurée.
- Le script remis au MikroTik configure WireGuard et l’accès RouterOS depuis le
  tunnel. Il ne configure pas le WAN, DHCP, DNS/NAT, SSID, Hotspot ou portail
  captif d’un routeur vierge. Ces prérequis doivent donc être contrôlés avant de
  présenter l’AP comme opérationnel.
- Le profil de débit choisi dans le dashboard n’est pas transmis à
  `hotspot/add-user`; le relais utilise encore le profil RouterOS `default`.
  Cette divergence doit être résolue et testée sur CHR avant d’annoncer le débit
  sélectionné.

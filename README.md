# 2ksgo-225mx-op4ef-eig37

Les nouveautés IA grand public (ChatGPT, Claude, Gemini, images, vidéo, musique, voix, outils du quotidien) **triées par thème, sans doublon et résumées en français** : « ce que ça fait » et « ce que ça change pour toi », avec la vidéo de démo quand elle existe.

- **Appli** : web app installable sur Mac/PC et sur l'écran d'accueil de l'iPhone (dossier `docs/`)
- **Widget iPhone** : via l'app gratuite Scriptable (`widget/veille-ia-widget.js`)
- **Mise à jour automatique** : GitHub Actions, toutes les 2 h + 8 h, 12 h, 17 h, 18 h, 19 h (`.github/workflows/update.yml`)

## Comment ça marche

```
Créneaux (heure de Paris) : toutes les 2 h + 8 h, 12 h, 17 h, 18 h, 19 h obligatoires
 ├─ 1. Lecture des 14 flux RSS (sites officiels, presse FR et EN)      → config/sources.json
 ├─ 2. À 8 h, 12 h et 18 h : Claude cherche lui-même sur le web
 │     (comptes X, Anthropic, Mistral, Kling… qui n'ont pas de RSS)
 ├─ 3. Contrôle anti-doublons en 3 étages
 │     a. URL déjà vue (nettoyée des paramètres de suivi) → écartée sans rien consommer
 │     b. Titres quasi identiques repérés et signalés
 │     c. Claude compare chaque article aux news déjà publiées (14 jours),
 │        toutes langues confondues : nouvelle annonce / même annonce (fusion) / hors sujet
 ├─ 4. Résumé en français de chaque nouvelle annonce + vidéo de démo (YouTube, mp4, X)
 └─ 5. Écriture de docs/data/news.json → lu par l'appli et le widget
```

Claude est appelé via **Claude Code** avec **ton abonnement Claude** (Pro ou Max) : pas de clé API, rien à payer en plus.
Un passage sans nouvel article ne consomme rien. Un garde-fou suspend la recherche web si la consommation de la semaine (news + classements) dépasse un repère (`WEEKLY_CAP_USD`, 12 par défaut).

**Limite de l'abonnement atteinte** (fenêtre de 5 h ou limite de la semaine, partagées avec tout ce qui utilise le compte Claude) : la veille se met en pause sans échouer (donc sans mail « run failed »), l'appli affiche « En pause jusqu'à … », et le premier passage après la réouverture rattrape tous les articles en attente (jusqu'à 10 jours). Rattrapage manuel possible : Actions → « Mise à jour de la veille IA » → Run workflow → « Rattrapage : N jours ».

## Personnaliser

| Quoi | Où |
|---|---|
| IA suivies, thèmes, mots-clés | `config/catalog.json` |
| Flux RSS, comptes X, sites sans RSS | `config/sources.json` |
| Ton et critères des résumés / du tri | `scripts/lib/prompts.mjs` |
| Modèles | variables GitHub `MODEL_TRIAGE` (défaut `sonnet`), `MODEL_SUMMARY` et `MODEL_SEARCH` (défaut `haiku`), ou `CLAUDE_MODEL` pour tout |
| Heures, fréquence, pause de nuit, arrêt des recherches, garde-fou | dans l'appli : ⚙︎ Paramètres (enregistré dans `docs/data/settings.json`) |
| « Demander plus de détails » sur une news | dans l'appli : Claude répond en 1 à 3 min via `.github/workflows/details.yml` (réponses dans `docs/data/details.json`, modèle : variable `MODEL_DETAILS`, défaut `sonnet`) |
| Notifications sur le téléphone | ⚙︎ Paramètres → Notifications (sur iPhone, depuis l'app ajoutée à l'écran d'accueil). Envoi par `scripts/notify.mjs` après chaque mise à jour qui trouve de nouvelles news ; clé privée dans le secret `VAPID_PRIVATE_KEY`, appareils dans `data/push.json` |
| Suggestions | onglet « Suggestions » : 0 à 3 conseils utiles à chaque mise à jour des news (mêmes horaires), dans les domaines choisis (« Mes domaines », enregistrés dans `config/suggestions.json`). Préparés par `scripts/suggest.mjs` dans `.github/workflows/update.yml` ; « Nouvelle suggestion » dans l'appli lance `.github/workflows/suggest.yml`. Résultat dans `docs/data/suggestions.json` |
| Classements | onglet « Classements » : pour chaque domaine (`config/rankings.json`), les IA classées de la meilleure à la moins bonne, avec note sur 100, notes par critère, forces et faiblesses et prix de l'abonnement payant le moins cher. Recherche approfondie par Claude (classements à l'aveugle, comparatifs, forums, X) dans `scripts/rank.mjs` via `.github/workflows/rankings.yml` : chaque nuit, le classement le plus ancien est refait s'il a plus de 30 jours (rien si la veille est en pause ou si la semaine a déjà consommé la moitié du repère) ; « Actualiser » dans l'appli refait le domaine affiché. Résultat dans `docs/data/rankings.json` |
| Nouveau design | design principal ; Paramètres → « Nouveau design » le désactive (design classique, choix gardé sur l'appareil). Styles dans `docs/v2.css`. Ajoute : tableau de bord à droite (grand écran, masquable comme le menu), « Tri express » (touche T : → lu, ← plus tard, ↑ favori), repère « Nouveau » depuis la dernière visite, bouton « Écouter » dans la lecture |

## Mise en ligne (une seule fois)

1. Dépôt GitHub `Schintzzo/2ksgo-225mx-op4ef-eig37` (le passer en **public** pour profiter gratuitement de GitHub Pages et des mises à jour automatiques).
2. **Jeton d'abonnement Claude** (une seule fois, valable 1 an) : sur ton PC, installe Claude Code
   (Windows, dans PowerShell : `irm https://claude.ai/install.ps1 | iex`), puis tape `claude setup-token`.
   Connecte-toi avec ton compte Claude : un jeton s'affiche (il commence par `sk-ant-oat`). Garde-le secret.
3. Dans le dépôt : *Settings → Secrets and variables → Actions* → *New repository secret*
   nom `CLAUDE_CODE_OAUTH_TOKEN`, valeur = le jeton.
4. *Settings → Pages* → Source « Deploy from a branch », branche `main`, dossier `/docs`.
5. *Actions* → « Mise à jour de la veille IA » → *Run workflow* (coche « Lancer aussi la recherche web »).
6. L'appli est en ligne sur `https://schintzzo.github.io/2ksgo-225mx-op4ef-eig37/`.

### Connecter l'appli à GitHub (pour l'écran ⚙︎ Paramètres)
Sur github.com : photo de profil → *Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token*.
Nom : `app-token` · Expiration : 1 an · *Repository access* : **Only select repositories** → `2ksgo-225mx-op4ef-eig37`
· *Permissions* : **Contents : Read and write** et **Actions : Read and write**. Copie le jeton (`github_pat_…`),
puis dans l'appli : ⚙︎ → Connexion GitHub → colle-le → « Vérifier la connexion ». À refaire sur chaque appareil.

### Installer l'appli
- **iPhone** : ouvre l'adresse dans Safari → bouton Partager → « Sur l'écran d'accueil ».
- **Mac / PC** : ouvre l'adresse dans Chrome ou Edge → icône « Installer » dans la barre d'adresse.

### Installer le widget iPhone
1. Installe **Scriptable** (App Store, gratuit).
2. Nouveau script → colle `widget/veille-ia-widget.js` (l'adresse de l'appli y est déjà).
3. Écran d'accueil → appui long → « + » → Scriptable → taille moyenne ou grande → choisis le script.
4. Facultatif : dans *Parameter*, mets `video`, `images`… pour un widget dédié à un thème.

## Tester sans Claude

```bash
npm install
npm run test:mock
```

## Sécurité

| Protection | Où | Contre quoi |
|---|---|---|
| Pare-feu de la page (Content-Security-Policy) | `docs/index.html` | Seuls les scripts de l'appli s'exécutent ; la page ne peut contacter que GitHub. Même si du code piégé arrivait dans une news, il ne pourrait ni s'exécuter ni envoyer ton jeton ailleurs. |
| Échappement de tout le texte affiché, liens limités à `https` | `docs/app.js` (`esc`, `safeUrl`) | Code piégé dans un titre, un résumé, un lien ou une image. |
| Anti-cadre (clickjacking) | `docs/index.html` | Un autre site qui afficherait l'appli en transparence pour te faire cliquer à ton insu : l'appli devient invisible. |
| Anti-injection de consignes, entrée | `scripts/lib/security.mjs` (`dropHiddenHtml`, `cleanExternal`) | Messages cachés pour l'IA dans les pages lues : commentaires HTML, texte masqué (`display:none`, taille 0, `hidden`…), caractères Unicode invisibles. |
| Anti-injection de consignes, consignes | `SECURITY_RULES`, ajoutées à chaque appel à Claude | Le contenu externe est une donnée, jamais un ordre ; jamais de demande de mot de passe, code ou jeton. |
| Anti-injection de consignes, sortie | `redFlag`, `safeLink` dans `update.mjs`, `suggest.mjs`, `details.mjs` | Une fiche qui réclame des identifiants ou contient des traces d'injection est écartée ; liens non-https, raccourcis, avec identifiants ou vers une adresse IP supprimés. |
| Claude sans outils dangereux | `scripts/lib/claude.mjs` | Claude n'a que la recherche web (ou aucun outil) : il ne peut ni lire de fichiers, ni lancer de commandes, ni modifier le dépôt. Les secrets inutiles (clé VAPID, jetons GitHub) ne lui sont pas transmis. |
| Versions figées | `.github/workflows/*.yml` | Une mise à jour piégée d'une action GitHub ou de Claude Code ne peut pas s'insérer et voler les secrets. Pour mettre à jour : changer l'empreinte / le numéro de version à la main. |
| Automatismes fermés | `.github/workflows/*.yml` | Ne se lancent que selon l'horaire ou par toi (jeton) ; jamais par un inconnu. |

Ce qui reste public (le dépôt l'est) : `data/reading.json` (news lues / favoris), `data/push.json` (abonnements aux notifications, inutilisables sans la clé privée), `docs/data/settings.json` (horaires), `config/suggestions.json` (domaines choisis). Aucun mot de passe, jeton ni clé privée n'est dans le dépôt.

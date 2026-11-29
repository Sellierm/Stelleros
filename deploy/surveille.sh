#!/usr/bin/env bash
# Surveille la prod et envoie un mail quand le site ne répond plus
# (GET /api/health : Caddy, certificat, serveur et base), puis quand il répond
# de nouveau. Un seul mail par changement d'état (état dans
# <projet>/.surveillance/).
#
# Lancé toutes les 5 minutes par la crontab de l'utilisateur server, depuis le
# dépôt de prod :
#   */5 * * * * export ALERTE_MAIL=… SITE_URL=https://…; f=$HOME/stacks/site/app/deploy/surveille.sh; [ ! -f "$f" ] || bash "$f" >>"$HOME/stacks/site/surveillance.log" 2>&1
#
# Variables :
#   ALERTE_MAIL     destinataire (sans elle : alertes écrites dans le journal seulement)
#   SITE_URL        adresse publique, jointe via le Caddy local (--resolve) ;
#                   par défaut http://127.0.0.1:$APP_PORT (sans Caddy)
#   PROJECT_DIR     dossier du projet (parent du dépôt par défaut)
#
# Usage : deploy/surveille.sh           vérification normale
#         deploy/surveille.sh --test    envoie un mail de test et quitte
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
project_dir=$(realpath "${PROJECT_DIR:-$(dirname "$repo")}")
etats="$project_dir/.surveillance"
mkdir -p "$etats"

compose() { (cd "$project_dir" && docker compose "$@"); }
log() { echo "$(date -u +%FT%TZ) $*"; }

# Envoie un mail (ou l'écrit seulement dans le journal sans ALERTE_MAIL).
# Échec d'envoi → code ≠ 0 : l'état n'est pas enregistré, on réessaiera.
alerte() {
  local sujet=$1 corps=$2
  log "ALERTE : $sujet"
  [ -n "${ALERTE_MAIL:-}" ] || return 0
  printf '%s\n\n-- \n%s sur %s\n' "$corps" "$0" "$(hostname)" |
    mail -a 'Content-Type: text/plain; charset=UTF-8' -s "[Stelleros] $sujet" "$ALERTE_MAIL"
}

# Renvoie 0 si l'état $1 diffère de $2. Un état absent (premier passage) est
# pris pour « ok ».
change_etat() {
  local fichier="$etats/$1" ancien
  ancien=$(cat "$fichier" 2>/dev/null || echo ok)
  [ "$ancien" != "$2" ]
}
note_etat() { echo "$2" >"$etats/$1"; }

if [ "${1:-}" = "--test" ]; then
  [ -n "${ALERTE_MAIL:-}" ] || { echo "ALERTE_MAIL non défini." >&2; exit 1; }
  alerte "mail de test" "La surveillance de la prod peut envoyer des mails."
  exit 0
fi

# Déploiement ou retour arrière en cours (même verrou que deploie.sh) : le
# conteneur est peut-être en cours de remplacement, on repassera.
exec 9>"$project_dir/.deploiement.lock"
flock -n 9 || exit 0

app_port=$(grep -E '^APP_PORT=' "$project_dir/.env" | cut -d= -f2- || true)
url=${SITE_URL:-http://127.0.0.1:$app_port}
url=${url%/}
resolve=()
if [[ $url == https://* ]]; then
  hote=${url#https://}
  hote=${hote%%/*}
  [[ $hote == *:* ]] || hote="$hote:443"
  resolve=(--resolve "$hote:127.0.0.1")
fi

sonde() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 15 "${resolve[@]}" "$url/api/health" || true
}

code=$(sonde)
if [ "$code" != 200 ]; then
  # Une seconde chance : un incident de quelques secondes ne mérite pas de mail.
  sleep 30
  code=$(sonde)
fi

if [ "$code" = 200 ]; then
  if change_etat site ok; then
    alerte "site de nouveau en service" "$url/api/health répond de nouveau." && note_etat site ok
  fi
else
  conteneur=$(compose ps -q site-app 2>/dev/null || true)
  if [ -n "$conteneur" ]; then
    sante=$(docker inspect --format '{{.State.Status}}{{if .State.Health}}, {{.State.Health.Status}}{{end}}' "$conteneur" 2>/dev/null || echo inconnu)
    journaux=$(docker logs --tail 20 "$conteneur" 2>&1 || true)
  else
    sante="aucun conteneur"
    journaux=""
  fi
  if change_etat site ko; then
    alerte "site hors service" "$(printf '%s/api/health ne répond pas (code HTTP : %s, 000 = pas de réponse).\nConteneur site-app : %s\n\nDerniers journaux :\n%s\n\nRetour arrière : %s/deploy/retour-arriere.sh' \
      "$url" "${code:-000}" "$sante" "$journaux" "$repo")" && note_etat site ko
  fi
fi

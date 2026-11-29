#!/usr/bin/env bash
# Surveille la prod et envoie un mail quand quelque chose change d'état :
#   - le site ne répond plus (GET /api/health : Caddy, certificat, serveur et
#     base), puis quand il répond de nouveau ;
#   - un engin n'a envoyé aucune position depuis SILENCE_JOURS jours, puis
#     quand il reprend.
# Un seul mail par changement d'état (états dans <projet>/.surveillance/) :
# un engin à l'arrêt tout l'hiver ne prévient qu'une fois.
#
# Lancé toutes les 5 minutes par la crontab de l'utilisateur server, depuis le
# dépôt de prod :
#   */5 * * * * ALERTE_MAIL=… SITE_URL=https://… f=$HOME/stacks/site/app/deploy/surveille.sh; [ ! -f "$f" ] || bash "$f" >>"$HOME/stacks/site/surveillance.log" 2>&1
#
# Variables :
#   ALERTE_MAIL     destinataire (sans elle : alertes écrites dans le journal seulement)
#   SITE_URL        adresse publique, jointe via le Caddy local (--resolve) ;
#                   par défaut http://127.0.0.1:$APP_PORT (sans Caddy)
#   SILENCE_JOURS   jours sans position avant alerte (3 par défaut)
#   PROJECT_DIR     dossier du projet (parent du dépôt par défaut)
#
# Usage : deploy/surveille.sh           vérification normale
#         deploy/surveille.sh --test    envoie un mail de test et quitte
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
project_dir=$(realpath "${PROJECT_DIR:-$(dirname "$repo")}")
etats="$project_dir/.surveillance"
silence_jours=${SILENCE_JOURS:-3}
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

# Change l'état $1 en $2 ; renvoie 0 seulement si l'état a changé. Un état
# absent (premier passage) est pris pour « ok ».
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

# --- Site -----------------------------------------------------------------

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

# --- Engins GPS -------------------------------------------------------------

# Engins autorisés (GPS_ALLOWED_IDS) ; sans liste, tous ceux de gps_latest.
autorises=$(grep -E '^GPS_ALLOWED_IDS=' "$repo/server/.env" 2>/dev/null | cut -d= -f2- | tr -d '"'"'"' ' || true)

base=$(compose ps -q site-db 2>/dev/null || true)
if [ -z "$base" ]; then
  log "Base introuvable : engins non vérifiés."
  exit 0
fi
# Âge en secondes de la dernière position de chaque engin.
if ! ages=$(docker exec "$base" sh -c 'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE" -N -B -e "SELECT device_id, UNIX_TIMESTAMP() - timestamp DIV 1000 FROM gps_latest"' 2>&1); then
  log "Lecture de gps_latest impossible : $ages"
  exit 0
fi

seuil=$((silence_jours * 86400))
while IFS=$'\t' read -r engin age; do
  [ -n "$engin" ] || continue
  if [ -n "$autorises" ] && ! tr ',' '\n' <<<"$autorises" | grep -qxF "$engin"; then
    continue
  fi
  # Nom de fichier sûr, quel que soit l'identifiant.
  cle="engin-$(printf '%s' "$engin" | tr -c 'A-Za-z0-9_-' '_')"
  derniere=$(date -d "@$(($(date +%s) - age))" '+%d/%m à %H:%M')
  if [ "$age" -gt "$seuil" ]; then
    if change_etat "$cle" silencieux; then
      alerte "engin $engin silencieux depuis $((age / 86400)) jours" \
        "$(printf 'Aucune position reçue de %s depuis le %s (seuil : %s jours).\nSi l’engin a travaillé depuis, vérifier la tablette (application GPS Sender lancée, réseau, version).' "$engin" "$derniere" "$silence_jours")" &&
        note_etat "$cle" silencieux
    fi
  elif change_etat "$cle" ok; then
    alerte "engin $engin de nouveau actif" "Positions de $engin de nouveau reçues (dernière : $derniere)." &&
      note_etat "$cle" ok
  fi
done <<<"$ages"

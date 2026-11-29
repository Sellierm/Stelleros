#!/usr/bin/env bash
# Met en service le code extrait dans ce dépôt (prod ou préprod).
#
# L'image est identifiée par l'arbre git du commit (stelleros:<arbre>), pas
# par le commit : une PR fusionnée en squash a un autre commit mais le même
# arbre que ce qui a tourné en préprod, et son image est alors réutilisée
# telle quelle au lieu d'être reconstruite. L'image est ensuite étiquetée
# stelleros:$APP_TAG (« prod », « preprod », lu dans le .env du projet) et
# chaque déploiement est noté dans deploiements.log, à côté du .env.
#
# Usage : app/deploy/deploie.sh (le dossier de projet est le parent du dépôt).
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
project_dir=$(dirname "$repo")
# Images stelleros:<arbre> conservées pour les retours arrière.
keep=10

compose() { (cd "$project_dir" && docker compose "$@"); }

# Un seul déploiement à la fois par projet ; arret-preprod.sh n'arrête pas
# la préprod pendant ce temps.
exec 9>"$project_dir/.deploiement.lock"
flock 9

# Compose ne recrée pas site-app quand seule la cible de l'étiquette change :
# on compare l'image du conteneur à celle voulue.
start() {
  compose up -d
  local running wanted
  running=$(docker inspect --format '{{.Image}}' "$(compose ps -q site-app)")
  wanted=$(docker image inspect --format '{{.Id}}' "$target")
  if [ "$running" != "$wanted" ]; then
    compose up -d --force-recreate site-app
  fi
}

# Une modification locale d'un fichier versionné rendrait l'arbre mensonger.
if ! git -C "$repo" diff --quiet HEAD; then
  echo "Modifications locales dans $repo : abandon." >&2
  exit 1
fi

tree=$(git -C "$repo" rev-parse --short=12 'HEAD^{tree}')
commit=$(git -C "$repo" rev-parse --short=12 HEAD)
target=$(compose config --images | grep '^stelleros:')

if docker image inspect "stelleros:$tree" >/dev/null 2>&1; then
  echo "Image stelleros:$tree déjà construite : réutilisée."
  origin=reutilisee
else
  docker build -t "stelleros:$tree" "$repo"
  origin=construite
fi

docker tag "stelleros:$tree" "$target"
mkdir -p "$project_dir/gps-sender"
start
echo "$(date -u +%FT%TZ) $tree $commit $origin" >>"$project_dir/deploiements.log"
echo "$target = stelleros:$tree (commit $commit, image $origin)."

# Attend que le healthcheck du conteneur (docker-compose.yml) le dise sain :
# sans cela, un serveur qui démarre mais ne joint pas la base passerait pour
# un déploiement réussi (job CI vert). Le conteneur reste en service.
container=$(compose ps -q site-app)
for _ in $(seq 60); do
  health=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}aucun{{end}}' "$container")
  [ "$health" = starting ] || break
  sleep 2
done
if [ "$health" != healthy ] && [ "$health" != aucun ]; then
  echo "site-app n'est pas sain après le déploiement (état : $health). Derniers journaux :" >&2
  docker logs --tail 30 "$container" >&2 || true
  echo "Retour arrière possible : app/deploy/retour-arriere.sh" >&2
  exit 1
fi
echo "site-app sain."

# Ménage : on garde les $keep derniers arbres déployés de chaque projet
# (prod et préprod partagent les images : ~/stacks/site*/deploiements.log). Les dates
# des images ne servent pas : les builds reproductibles les rendent identiques.
# Une image encore étiquetée prod/preprod ne perd que son étiquette d'arbre.
kept=$(for f in "$(dirname "$project_dir")"/*/deploiements.log; do
  tac "$f" | awk -v n="$keep" '!seen[$2]++ && kept++ < n { print $2 }'
done)
docker images stelleros --format '{{.Tag}}' |
  { grep -E '^[0-9a-f]{12}$' || true; } |
  { grep -vxF "$kept" || true; } |
  while read -r old; do docker rmi "stelleros:$old" >/dev/null 2>&1 || true; done

#!/bin/sh
# Puts Pitch In on AWS, or updates it there. Shows what would change and asks before changing it. See docs/HOSTING.md.
# It uses the AWS account you are signed in to. Settings go in deploy/aws/terraform.tfvars.
set -eu
from=$PWD
cd "$(dirname "$0")"
root=$(cd ../.. && pwd)
for tool in tofu aws docker; do command -v "$tool" >/dev/null || { echo "Install $tool first."; exit 1; }; done
out() { tofu output -raw "$1"; }
yes_or_stop() { printf '%s Type "%s" to go on: ' "$1" "$2"; read -r a; [ "$a" = "$2" ] || { echo "Stopped. Nothing was changed."; exit 1; }; }

# Runs a command once inside AWS and prints what it said. Takes a task, a container and the changes to it.
once() {
  region=$(out region); cluster=$(out cluster); name=$(out name)
  id=$(aws ecs run-task --region "$region" --cluster "$cluster" --launch-type FARGATE --task-definition "$name-$1" --query 'tasks[0].taskArn' --output text \
    --network-configuration "awsvpcConfiguration={subnets=[$(out subnets)],securityGroups=[$(out firewall)],assignPublicIp=ENABLED}" \
    --overrides "{\"containerOverrides\":[{\"name\":\"$2\",$3}]}")
  case "$id" in arn:*) ;; *) echo "AWS did not start it."; return 1 ;; esac
  aws ecs wait tasks-stopped --region "$region" --cluster "$cluster" --tasks "$id"
  sleep 5 # the log arrives a moment later
  aws logs get-log-events --region "$region" --log-group-name "/ecs/$name" --log-stream-name "pitchin/$2/${id##*/}" --query 'events[].message' --output text | tr '\t' '\n'
  [ "$(aws ecs describe-tasks --region "$region" --cluster "$cluster" --tasks "$id" --query "tasks[0].containers[?name=='$2'].exitCode | [0]" --output text)" = 0 ]
}
scale() { aws ecs update-service --region "$(out region)" --cluster "$(out cluster)" --service "$1" --desired-count "$2" --query 'service.desiredCount' --output text >/dev/null; }

case "${1:-}" in
  up)
    echo "This is AWS account $(aws sts get-caller-identity --query Account --output text). It costs money from the first run."
    tofu init -input=false >/dev/null
    docker build --platform linux/arm64 -t pitchin:aws "$root"
    tag=$(docker image inspect -f '{{.Id}}' pitchin:aws | cut -d: -f2 | cut -c1-12)
    # The image and web files need somewhere to go before the rest can start.
    tofu apply -var image_tag="$tag" -target=aws_ecr_repository.app -target=aws_s3_bucket_public_access_block.web
    image=$(out image); region=$(out region); bucket=$(out bucket)
    if ! aws ecr describe-images --region "$region" --repository-name "${image#*/}" --image-ids imageTag="$tag" >/dev/null 2>&1; then
      aws ecr get-login-password --region "$region" | docker login --username AWS --password-stdin "${image%%/*}" >/dev/null
      docker tag pitchin:aws "$image:$tag"; docker push "$image:$tag"
    fi
    # The web files come out of the same image. New ones go up first, and the page that uses them only once the app is updated.
    web=$(mktemp -d); trap 'rm -rf "$web"' EXIT
    box=$(docker create pitchin:aws); docker cp "$box:/app/dist/." "$web" >/dev/null; docker rm "$box" >/dev/null
    aws s3 cp --region "$region" --recursive --only-show-errors --cache-control 'public, max-age=31536000, immutable' "$web/assets" "s3://$bucket/assets"
    tofu apply -var image_tag="$tag"
    aws s3 cp --region "$region" --recursive --only-show-errors --cache-control no-cache --exclude 'assets/*' --exclude platform.html "$web" "s3://$bucket"
    echo "Pitch In is running at $(out address)"
    echo "With your own domain, point it at $(out cloudfront)" ;;
  super-admin)
    printf '%s' "${2:-}" | grep -Eqx '[A-Za-z0-9-]+' || { echo "Choose a name: super-admin alex"; exit 1; }
    once worker worker "\"command\":[\"node\",\"src/platform.ts\",\"admin\",\"$2\"]" ;;
  import)
    f=${2:?Name the backup file, for example: import backups/x.dump}; case "$f" in /*) ;; *) f=$from/$f ;; esac; [ -f "$f" ] || { echo "No such file: $f"; exit 1; }
    yes_or_stop "This fills the Pitch In on AWS with $f. It stops if any family is there already." import
    copies=$(aws ecs describe-services --region "$(out region)" --cluster "$(out cluster)" --services app --query 'services[0].desiredCount' --output text)
    [ "$copies" -gt 0 ] || copies=2
    key=$(openssl rand -hex 16).dump; at="s3://$(out import_bucket)/$key"
    trap 'aws s3 rm --region "$(out region)" --only-show-errors "$at" || true; scale app "$copies"; scale worker 1' EXIT
    aws s3 cp --region "$(out region)" --only-show-errors "$f" "$at"
    scale app 0; scale worker 0
    aws ecs wait services-stable --region "$(out region)" --cluster "$(out cluster)" --services app worker
    once import import "\"environment\":[{\"name\":\"DUMP_URL\",\"value\":\"$(aws s3 presign --region "$(out region)" --expires-in 1800 "$at")\"}]"
    echo "The app is starting again and brings the tables up to date." ;;
  *) echo "Use up, super-admin <name> or import <file>."; exit 1 ;;
esac

#!/usr/bin/env bash
# Applies the failover fixture against the AWS emulator, as a user's deploy job
# would, then checks the state with loadbeam run --state. The matching file
# must pass the check, a file with the wrong zone count must stop it with
# exit 3, and so must the stack applied again with a changed health check.
#
#   scripts/terraform-apply.sh <path to the aws-emulator binary>
#
# Needs terraform, openssl and node, and pnpm build:cli first. Writes a
# summary to $GITHUB_STEP_SUMMARY when it is set.
set -euo pipefail

emulator="${1:?Give the path to the aws-emulator binary}"
port="${EMULATOR_PORT:-9297}"
root="$(cd "$(dirname "$0")/.." && pwd)"
cli="$root/packages/cli/dist/loadbeam.mjs"
fixtures="$root/tests/fixtures/terraform"
work="$(mktemp -d)"
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
export CHECKPOINT_DISABLE=1 TF_IN_AUTOMATION=1

stop() {
  if [[ -n "${pid:-}" ]]; then kill "$pid" 2> /dev/null || true; fi
  rm -rf "$work"
}
trap stop EXIT

"$emulator" --auth off --telemetry off --port "$port" > "$work/emulator.log" 2>&1 &
pid=$!
for _ in $(seq 1 60); do
  curl -sfk --noproxy '*' "https://127.0.0.1:$port/__admin/health" > /dev/null && break
  sleep 1
done
curl -sfk --noproxy '*' "https://127.0.0.1:$port/__admin/health" > /dev/null
"$emulator" --version | head -1
terraform version | head -1

# The emulator's own certificate, for the AWS provider only: terraform init
# still reaches the registry with the system's.
ca="$HOME/.aws/emulator/$port/ca.pem"
endpoint="https://127.0.0.1:$port"
tf() { AWS_CA_BUNDLE="$ca" terraform -chdir="$1" "${@:2}" -input=false -no-color; }

# A throwaway certificate to import, made for this run and never kept.
mkdir "$work/certificate"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=app.example.com" \
  -addext "subjectAltName=DNS:app.example.com" \
  -keyout "$work/certificate/key.pem" -out "$work/certificate/cert.pem" 2> /dev/null

cp -R "$fixtures/apply/prereq" "$work/prereq"
terraform -chdir="$work/prereq" init -input=false -no-color > "$work/prereq-init.log"
tf "$work/prereq" apply -auto-approve -var "emulator=$endpoint" \
  -var "certificate=$work/certificate" > "$work/prereq.log"

mkdir "$work/stack"
cp "$fixtures/failover/main.tf" "$fixtures/apply/stack/"*.tf "$work/stack/"
terraform -chdir="$work/prereq" output -json |
  node -e 'const o = JSON.parse(require("fs").readFileSync(0, "utf8"));
    process.stdout.write(JSON.stringify(Object.fromEntries(
      Object.entries(o).map(([k, v]) => [k, v.value])), null, 2));' \
  > "$work/stack/terraform.tfvars.json"
terraform -chdir="$work/stack" init -input=false -no-color > "$work/stack-init.log"

apply() {
  if ! tf "$work/stack" apply -auto-approve -var "emulator=$endpoint" > "$work/apply.log"; then
    cat "$work/apply.log"
    exit 1
  fi
  terraform -chdir="$work/stack" show -json > "$work/state.json"
}

failed=0
# A stack file, and what the check must do with the state.
check() {
  local name="$1" stack="$2" want="$3" code
  set +e
  node "$cli" run -f "$stack" --state "$work/state.json" --no-color --no-pace \
    --summary "$summary" > "$work/run.log" 2>&1
  code=$?
  set -e
  if { [[ $want == passes ]] && [[ $code -eq 0 || $code -eq 1 ]]; } ||
    { [[ $want == drifts ]] && [[ $code -eq 3 ]]; }; then
    echo "ok    $name: exit $code ($want)"
  else
    echo "FAIL  $name: exit $code, but it should have $want the check"
    failed=1
  fi
  sed -n '1,4p' "$work/run.log" | sed 's/^/      /'
}

apply
# A second plan of what was just applied must find nothing to change.
set +e
tf "$work/stack" plan -detailed-exitcode -var "emulator=$endpoint" > "$work/replan.log"
replan=$?
set -e
if [[ $replan -eq 0 ]]; then echo "ok    a second plan changes nothing"; else
  echo "FAIL  a second plan exits $replan"
  grep -E '^  [#~+-]' "$work/replan.log" | head -20
  failed=1
fi

check "applied state" "$fixtures/failover/stack.yaml" passes
sed 's/^\(      zones: \)3$/\12/' "$fixtures/failover/stack.yaml" > "$work/wrong-zones.yaml"
check "wrong zone count" "$work/wrong-zones.yaml" drifts

# Change the us-east-1 health check after the fact, as a later pull request
# might, and apply it.
node -e 'const fs = require("fs"); const file = process.argv[1];
  const text = fs.readFileSync(file, "utf8");
  const start = text.indexOf("resource \"aws_lb_target_group\" \"us_east_1\"");
  const at = text.indexOf("interval", start);
  const end = text.indexOf("\n", at);
  fs.writeFileSync(file, text.slice(0, at) + "interval            = 10" + text.slice(end));' \
  "$work/stack/main.tf"
apply
check "changed health check" "$fixtures/failover/stack.yaml" drifts

exit "$failed"

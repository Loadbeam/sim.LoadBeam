#!/usr/bin/env bash
# Runs each Terraform fixture through the pipeline a user would have: init,
# plan, show -json, then loadbeam run --plan. A stack that matches its plan
# must get past the check (exit 0 or 1, the run's own result), and the
# drifted one must stop it with exit 3. Plans need no AWS account: the
# fixtures give the provider test keys and turn off its calls.
#
#   scripts/terraform-pipeline.sh            # with terraform
#   TERRAFORM=tofu scripts/terraform-pipeline.sh
#
# Writes a summary to $GITHUB_STEP_SUMMARY when it is set.
set -euo pipefail

terraform="${TERRAFORM:-terraform}"
root="$(cd "$(dirname "$0")/.." && pwd)"
cli="$root/packages/cli/dist/loadbeam.mjs"
fixtures="$root/tests/fixtures/terraform"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"

if [[ ! -f "$cli" ]]; then
  echo "Build the command line first: pnpm build:cli" >&2
  exit 2
fi
"$terraform" version | head -1

failed=0
# Folder, the stack file it is checked against, and what the check must do.
while read -r name stack want; do
  dir="$work/$name"
  # A copy, so the committed plans stay as they are and nothing of the
  # pipeline's lands in the repository.
  cp -R "$fixtures/$name" "$dir"
  rm -f "$dir/plan.json"
  "$terraform" -chdir="$dir" init -input=false -no-color > "$dir/init.log"
  "$terraform" -chdir="$dir" plan -input=false -no-color -out=tfplan > "$dir/plan.log"
  "$terraform" -chdir="$dir" show -json tfplan > "$dir/plan.json"

  set +e
  node "$cli" run -f "$fixtures/$stack" --plan "$dir/plan.json" --no-color --no-pace \
    --summary "$summary" > "$dir/run.log" 2>&1
  code=$?
  set -e

  case "$want" in
    passes) [[ $code -eq 0 || $code -eq 1 ]] && ok=1 || ok=0 ;;
    drifts) [[ $code -eq 3 ]] && ok=1 || ok=0 ;;
    *) echo "Unknown expectation $want" >&2; exit 2 ;;
  esac
  if [[ $ok -eq 1 ]]; then
    echo "ok    $name: exit $code ($want)"
  else
    echo "FAIL  $name: exit $code, but it should have $want the check"
    sed 's/^/      /' "$dir/run.log"
    failed=1
  fi
  head -1 "$dir/run.log" | sed 's/^/      /'
done <<'CASES'
failover failover/stack.yaml passes
drift failover/stack.yaml drifts
accelerator accelerator/stack.yaml passes
latency latency/stack.yaml passes
alias alias/stack.yaml passes
nlb nlb/stack.yaml passes
module alias/stack.yaml passes
cli-page cli-page/stack.yaml passes
cli-page-drift cli-page/stack.yaml drifts
CASES

exit "$failed"

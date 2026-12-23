#!/usr/bin/env bash
# Self-check for deploy-web.sh with a fake gh. Run: .github/scripts/test-deploy-web.sh
set -euo pipefail
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The first look at the run fails and the second finds it running, so both must keep the wait going.
cat > "$work/gh" <<'SH'
#!/usr/bin/env bash
echo "$*" >> "$CALLS"
case "$*" in
  *dispatches*) echo 42 ;;
  *runs/42/artifacts*) echo "$SAVED" ;;
  *runs/42*)
    looks=$(grep -c 'runs/42 ' "$CALLS")
    [ "$looks" != 1 ] || exit 1
    [ "$looks" = 2 ] || echo "$CONCLUSION" ;;
  'run download 42 '*) echo 'https://pr-7.preview.example.com' > "${*: -1}/address.txt" ;;
  *) exit 1 ;;
esac
SH
chmod +x "$work/gh"

# deploy CONCLUSION SAVED [pull request]: prints the script's output and exit code.
deploy() {
  : > "$work/calls"
  PATH="$work:$PATH" CALLS="$work/calls" CONCLUSION=$1 SAVED=$2 POLL_SECONDS=0 DEPLOY_REPOSITORY=example/ops \
    "$here/deploy-web.sh" "${3:-}" 2>/dev/null && echo 'exit 0' || echo "exit $?"
}
expect() { # name expected output
  [ "$3" = "$2" ] || { printf 'FAIL %s: want %q, got %q\n' "$1" "$2" "$3" >&2; exit 1; }
  printf 'ok: %s\n' "$1"
}
expect 'a preview gives its address' $'address=https://pr-7.preview.example.com\nexit 0' "$(deploy success 1 7)"
expect 'the pull request is passed on' 1 "$(grep -c 'inputs\[pr\]=7 ' "$work/calls")"
expect 'a removed preview gives no address' 'exit 0' "$(deploy success 0 7)"
expect 'a failed run fails' 'exit 1' "$(deploy failure 0 7)"

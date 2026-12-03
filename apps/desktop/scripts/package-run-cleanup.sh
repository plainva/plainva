# Sourced by check-package-entry.sh and package-start-linux.sh: ending what a
# start of a built package left running, and removing its scratch folder,
# without ever changing the verdict.
#
# A started app is more than one process. WebKitGTK runs a web and a network
# process under it, and a D-Bus session activates portals that are children of
# the session's daemon, not of the app; they all may still write under the
# start's own HOME (a shader cache, for example) after the verdict is in. The
# 0.9.1 rehearsal passed every check and then failed on `rm -rf` of that HOME
# ("Directory not empty") while such a process was still writing. So:
#   - a start's processes are found by the marker PLAINVA_START_RUN in their
#     environment (every process of the start inherits it, also the activated
#     ones), or as descendants of the start's command;
#   - they are asked to end, waited for up to $PLAINVA_END_WAIT seconds
#     (default 10), then killed and waited for again;
#   - only then is the folder removed, a few times; when that still fails, it is
#     a warning in the log, never a failure, and the caller keeps its status.
# Another Plainva on the same machine carries no marker and is not a descendant:
# it is never touched.
#
# Sourced on Linux and on macOS (bash 3.2 there): run_end_pids,
# run_remove_tree and run_marked_pids use nothing newer. The two readers of
# /proc ($PLAINVA_PROC_ROOT, for the tests) return at once and without a word
# on a system without it (macOS), and stay silent when a process ends between
# listing and reading. run_tree_pids needs bash 4 (an associative array) and
# runs on Linux only (package-start-linux.sh).
proc_root="${PLAINVA_PROC_ROOT:-/proc}"

# The processes whose environment names a start under $1 (a path prefix).
# Unreadable environments (another user's processes) are skipped.
run_marked_pids() {
  local prefix="$1" env_file p content
  [ -d "$proc_root" ] || return 0
  for env_file in "$proc_root"/[0-9]*/environ; do
    [ -e "$env_file" ] || continue
    p="${env_file#"$proc_root"/}"
    p="${p%/environ}"
    [ "$p" = "$$" ] && continue
    # Read whole, not piped into `grep -q`: under pipefail an early grep
    # would turn a match into a failure of tr. The redirection sits in a group
    # with its own 2>/dev/null: a process that ended meanwhile says nothing.
    content="$({ tr '\0' '\n' <"$env_file"; } 2>/dev/null)" || continue
    case $'\n'"$content" in *$'\n'"PLAINVA_START_RUN=$prefix"*) echo "$p" ;; esac
  done
  true
}

# $1 and all its descendants, the deepest first ($1 itself last). Read once:
# a child that loses its parent is still in the list.
run_tree_pids() {
  local root="$1" stat p q
  [ -d "$proc_root" ] || return 0
  local -A parent_of=()
  for stat in "$proc_root"/[0-9]*/stat; do
    [ -e "$stat" ] || continue
    p="${stat#"$proc_root"/}"
    p="${p%/stat}"
    q="$({ cat "$stat"; } 2>/dev/null)" || continue
    q="${q##*) }"
    set -- $q
    parent_of[$p]="${2:-}"
  done
  local -a found=()
  for p in "${!parent_of[@]}"; do
    q="${parent_of[$p]}"
    while [ -n "$q" ] && [ "$q" != 0 ] && [ "$q" != 1 ]; do
      if [ "$q" = "$root" ]; then found+=("$p"); break; fi
      q="${parent_of[$q]:-}"
    done
  done
  [ "${#found[@]}" -gt 0 ] && printf '%s\n' "${found[@]}"
  [ -d "$proc_root/$root" ] && echo "$root"
  true
}

# Ends the given PIDs: TERM, a bounded wait, KILL, a bounded wait. Never fails;
# a process that outlives both waits is named in the log.
run_end_pids() {
  local wait_s="${PLAINVA_END_WAIT:-10}" p alive i
  [ "$#" -gt 0 ] || return 0
  for p in "$@"; do kill -TERM "$p" 2>/dev/null || true; done
  for ((i = 0; i < wait_s * 10; i++)); do
    alive=""
    for p in "$@"; do kill -0 "$p" 2>/dev/null && alive="$alive $p"; done
    [ -z "$alive" ] && return 0
    sleep 0.1
  done
  for p in $alive; do kill -KILL "$p" 2>/dev/null || true; done
  for ((i = 0; i < 50; i++)); do
    alive=""
    for p in "$@"; do kill -0 "$p" 2>/dev/null && alive="$alive $p"; done
    [ -z "$alive" ] && return 0
    sleep 0.1
  done
  echo "::warning::processes of the start still run after the wait:$alive (the result stands)"
  return 0
}

# Removes a scratch folder, a few times. Never fails; what is left is named.
run_remove_tree() {
  local dir="$1" i
  [ -e "$dir" ] || return 0
  for i in 1 2 3; do
    rm -rf "$dir" 2>/dev/null && return 0
    [ -e "$dir" ] || return 0
    sleep 1
  done
  echo "::warning::could not remove $dir after three attempts (the result stands): $(rm -rf "$dir" 2>&1 | head -n 1)"
  return 0
}

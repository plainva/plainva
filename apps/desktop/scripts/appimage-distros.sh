#!/usr/bin/env bash
# Starts a freshly built AppImage on the distributions it has to run on
# (Sammelplan § 3.183 Nr. 1) and fails when one of them does not start it or
# spell checking does not do what that distribution's setup says.
#
# It must start everywhere it started before — also on a system without
# Enchant and on ones with a far newer Enchant and GLib than the build image —
# and spell checking must use the host's Hunspell dictionary. Each
# distribution is a container in which appimage-distro-probe.sh starts the
# AppImage under Xvfb twice: without a German dictionary (nothing may load)
# and with one (de_DE must load). The second run also installs the
# distribution's own Enchant (not on openSUSE), so a far newer host Enchant
# beside the bundled one is measured too. The base packages are what any
# desktop has and a minimal container lacks.
#
# Run by release.yml on the Linux leg right after the AppImage is built — on
# the tag path, in the rehearsal and in the manual test build — so the file
# never leaves the runner before the maintainer publishes the draft, and the
# containers see the AppImage and the probe, nothing else (no checkout, no
# token). The images float (:latest, :stable); the summary names the digest
# each one resolved to.
#
# Preparing a distribution (pulling its image, reading its package sources,
# installing what the probe needs) is tried several times with a growing
# pause: a package mirror that does not answer once is common. Where a
# distribution has an official second source, a step that keeps failing on the
# first is tried again from there. openSUSE Tumbleweed needs it: in the 0.9.1
# rehearsal download.opensuse.org sent the runner, for over an hour, to a
# mirror whose metadata lagged behind the index (a file it names was missing),
# and the CDN redirects to the same mirrors; downloadcontent.opensuse.org, the
# project's own server, answers without a redirect. The others have none to
# add: Debian and Ubuntu read from their CDN already, Fedora's metalink and
# Arch's mirror list move to the next mirror by themselves.
# When it still fails, the distribution counts as failed, but the log says
# what is true — "could not prepare …" — and never "the AppImage failed on
# …": what did not answer was the package source, not the AppImage. No
# distribution is skipped.
#
# Usage: appimage-distros.sh <file.AppImage>   (needs docker)
# Exit: 0 when every distribution passed, 1 otherwise (all are run).
# For its own test (appimageDistros.test.ts) the table can be replaced with a
# file of the same lines (PLAINVA_APPIMAGE_DISTROS) and the pause shortened
# (PLAINVA_PREPARE_PAUSE, seconds per attempt; default 20). A command in a
# table line never contains "|", which separates the columns.
set -uo pipefail

appimage="${1:?usage: appimage-distros.sh <file.AppImage>}"
here="$(cd "$(dirname "$0")" && pwd)"
summary="${GITHUB_STEP_SUMMARY:-/dev/stdout}"

apt_base='apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates xvfb xauth dbus procps libgtk-3-0t64 libgl1 libegl1 libgbm1 libgles2 libgpg-error0 fonts-dejavu-core'
apt_dictionary='DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends hunspell-de-de libenchant-2-2'

# name | image | base packages | dictionary (empty: the run without Enchant)
#   | second source: the command that switches the package sources to it
#   | what the second source is (for the log)
zypper_second='for f in /etc/zypp/repos.d/*.repo; do sed -i -e "s#http://download.opensuse.org/#https://downloadcontent.opensuse.org/#" -e "s#https://download.opensuse.org/#https://downloadcontent.opensuse.org/#" -e "s#http://cdn.opensuse.org/#https://downloadcontent.opensuse.org/#" -e "s#https://cdn.opensuse.org/#https://downloadcontent.opensuse.org/#" "$f"; done; grep -qs downloadcontent.opensuse.org /etc/zypp/repos.d/*.repo && zypper -n clean -a'
distributions=(
  "Debian stable|debian:stable|$apt_base|$apt_dictionary"
  "Ubuntu 24.04 LTS|ubuntu:24.04|$apt_base|$apt_dictionary"
  "Fedora|fedora:latest|dnf -y install --setopt=install_weak_deps=False xorg-x11-server-Xvfb xorg-x11-xauth dbus-daemon dbus-tools procps-ng gtk3 mesa-libGL mesa-libEGL mesa-libgbm mesa-libGLES libgpg-error dejavu-sans-fonts|dnf -y install --setopt=install_weak_deps=False hunspell-de enchant2"
  "Arch Linux|archlinux:latest|pacman -Syu --noconfirm xorg-server-xvfb xorg-xauth dbus procps-ng gtk3 mesa ttf-dejavu|pacman -S --noconfirm hunspell-de enchant"
  "openSUSE Tumbleweed|opensuse/tumbleweed:latest|zypper -n install --no-recommends xvfb-run xauth dbus-1 procps libgtk-3-0 Mesa-libGL1 Mesa-libEGL1 libgbm1 dejavu-fonts|zypper -n install --no-recommends myspell-de_DE|$zypper_second|downloadcontent.opensuse.org, the project's own server"
  # No Enchant and no dictionary at all: the bundled library must neither
  # break the start nor pretend to check.
  "Debian stable without Enchant|debian:stable|$apt_base|"
)

if [ -n "${PLAINVA_APPIMAGE_DISTROS:-}" ]; then
  mapfile -t distributions <"$PLAINVA_APPIMAGE_DISTROS"
fi
pause="${PLAINVA_PREPARE_PAUSE:-20}"
# Attempts per source.
attempts=3
# The exit status of the container script when a preparation step failed every
# time (EX_TEMPFAIL); the probe never ends with it.
not_prepared=75

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cp "$appimage" "$work/app.AppImage"
cp "$here/appimage-distro-probe.sh" "$work/probe.sh"

{
  echo "### AppImage on the distributions"
  echo
  echo "| Distribution | Image |"
  echo "|---|---|"
} >> "$summary"
pulled=()
for entry in "${distributions[@]}"; do
  IFS='|' read -r name image _ _ <<<"$entry"
  digest="(pull failed)"
  for ((try = 1; try <= attempts; try++)); do
    if docker pull -q "$image" >/dev/null; then
      digest="$(docker image inspect --format '{{index .RepoDigests 0}}' "$image")"
      pulled+=("$image")
      break
    fi
    [ "$try" -lt "$attempts" ] && sleep $((pause * try))
  done
  echo "| $name | \`$digest\` |" >> "$summary"
done
{
  echo
  echo "| Run | Starts | Languages loaded | Expected | Host Enchant | Host GLib |"
  echo "|---|---|---|---|---|---|"
} >> "$summary"

failed=()
unprepared=()
for entry in "${distributions[@]}"; do
  IFS='|' read -r name image base dictionary second second_name <<<"$entry"
  echo "::group::$name ($image)"
  : > "$work/summary"
  if [[ " ${pulled[*]} " != *" $image "* ]]; then
    unprepared+=("$name")
    echo "::error::could not prepare $name: its image $image could not be pulled ($attempts attempts)"
    echo "::endgroup::"
    echo "| $name | **not prepared** — image not pulled | | | | |" >> "$summary"
    continue
  fi
  {
    echo 'set -euo pipefail'
    # A preparation step: retried; then, where there is one, retried from the
    # second source (the switch stays for the later steps); when it fails
    # every time, the container ends with $not_prepared and the step is named.
    echo "second=$(printf '%q' "$second")"
    echo "second_name=$(printf '%q' "$second_name")"
    echo 'switched=0'
    echo 'attempt() {'
    echo '  local what="$1" command="$2" try'
    echo "  for ((try = 1; try <= $attempts; try++)); do"
    echo '    if bash -c "$command"; then return 0; fi'
    echo "    if [ \"\$try\" -lt $attempts ]; then echo \"::warning::$name: \$what failed (attempt \$try of $attempts), trying again\"; sleep \$(($pause * try)); fi"
    echo '  done'
    echo '  return 1'
    echo '}'
    echo 'prepare() {'
    echo '  attempt "$1" "$2" && return 0'
    echo '  if [ -n "$second" ] && [ "$switched" = 0 ]; then'
    echo "    echo \"::warning::$name: \$1 failed $attempts times; switching the package sources to \$second_name\""
    echo '    switched=1'
    echo '    if bash -c "$second"; then attempt "$1" "$2" && return 0; else echo "::warning::'"$name"': the package sources could not be switched"; fi'
    echo "    echo \"::error::could not prepare $name: \$1 failed $attempts times from its package source and from \$second_name (neither answered or both refused)\""
    echo "    exit $not_prepared"
    echo '  fi'
    echo "  echo \"::error::could not prepare $name: \$1 failed $attempts times (its package source did not answer or refused)\""
    echo "  exit $not_prepared"
    echo '}'
    echo "prepare 'reading the package sources and installing the base packages' $(printf '%q' "$base")"
    if [ -z "$dictionary" ]; then
      echo 'for so in libenchant-2.so.2 libhunspell-1.7.so.0; do'
      echo '  if ls /usr/lib*/"$so" /usr/lib/*/"$so" >/dev/null 2>&1; then echo "::error::$so is installed"; exit 1; fi'
      echo 'done'
    fi
    echo "bash /probe/probe.sh /probe/app.AppImage '$name, no dictionary' no"
    if [ -n "$dictionary" ]; then
      echo "prepare 'installing the dictionary' $(printf '%q' "$dictionary")"
      echo "bash /probe/probe.sh /probe/app.AppImage '$name, hunspell de_DE' yes"
    fi
  } > "$work/run.sh"
  status=0
  docker run --rm -v "$work:/probe" -e GITHUB_STEP_SUMMARY=/probe/summary "$image" bash /probe/run.sh || status=$?
  if [ "$status" -eq "$not_prepared" ]; then
    unprepared+=("$name")
  elif [ "$status" -ne 0 ]; then
    failed+=("$name")
    echo "::error::the AppImage failed on $name"
  fi
  cat "$work/summary" >> "$summary"
  echo "::endgroup::"
  if [ "$status" -eq "$not_prepared" ]; then
    echo "| $name | **not prepared** — a package source did not answer; see the log | | | | |" >> "$summary"
  elif [ "$status" -ne 0 ]; then
    echo "| $name | **failed** — see the log | | | | |" >> "$summary"
  fi
done

if [ "${#unprepared[@]}" -gt 0 ]; then
  echo "::error::could not prepare (not a verdict on the AppImage): ${unprepared[*]}"
fi
if [ "${#failed[@]}" -gt 0 ]; then
  echo "::error::the AppImage failed on: ${failed[*]}"
fi
if [ "${#failed[@]}" -gt 0 ] || [ "${#unprepared[@]}" -gt 0 ]; then
  exit 1
fi
echo "The AppImage started on all ${#distributions[@]} distributions."

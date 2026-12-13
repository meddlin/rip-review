#!/usr/bin/env bash
# Set up a VM for rip-review: the arm user, NAS mounts, Docker, ARM and rip-review itself.
# Run it on your own computer (not the VM); it connects to the VM over SSH with Ansible.
#
#   ./setup.sh                 first run: creates inventory.ini and settings.yml for you to fill in
#   ./setup.sh                 then: checks everything and sets up the VM (safe to re-run)
#   ./setup.sh --tags arm      re-run one part (base, nas, docker, arm, rip_review)
#   ./setup.sh --check --diff  show what would change, without changing anything
set -euo pipefail
cd "$(dirname "$0")"

bold=$'\e[1m'; red=$'\e[31m'; yellow=$'\e[33m'; green=$'\e[32m'; reset=$'\e[0m'
[ -t 1 ] || { bold=; red=; yellow=; green=; reset=; }
step() { printf '\n%s==> %s%s\n' "$bold" "$*" "$reset"; }
todo() { printf '  %s-%s %s\n' "$yellow" "$reset" "$*"; }
die()  { printf '\n%sStopped:%s %s\n' "$red" "$reset" "$*" >&2; exit 1; }

before_you_start() {
  cat <<TXT
Before the first run you need (setup.sh can't do these for you):
  - A Debian or Ubuntu VM (Ubuntu Server 24.04 is tested) with enough disk for staging:
    about 50 GB per Blu-ray while it rips, 100 GB for 4K; 250 GB or more is comfortable.
  - SSH access to it with your key (ssh youruser@<vm-address> works without a password),
    and a user that can sudo.
  - The USB Blu-ray/DVD/CD drive passed through to the VM (Proxmox: VM > Hardware > Add >
    USB Device, by vendor/device ID). Check on the VM with: lsscsi -g
  - Four shares on the NAS (FLAC library, MP3 copy, movies, TV) that UID/GID 1001 can write,
    and a fifth for PlayStation 2 games if you want to save those.
  - A TMDb API key (free: https://www.themoviedb.org/settings/api).
TXT
}

step "Checking the tools on this computer"
if ! command -v ansible-playbook >/dev/null; then
  todo "Ansible is not installed. Install it, then re-run ./setup.sh:"
  todo "  macOS: brew install ansible      Linux: pipx install --include-deps ansible"
  die "ansible-playbook not found."
fi
echo "  $(ansible-playbook --version | head -n1)"
ansible-galaxy collection install -r requirements.yml >/dev/null \
  || die "Couldn't install the Ansible collections (ansible-galaxy collection install -r requirements.yml)."
echo "  Ansible collections are installed."

step "Checking inventory.ini and settings.yml"
created=()
if [ ! -f inventory.ini ]; then cp inventory.ini.example inventory.ini; created+=(inventory.ini); fi
if [ ! -f settings.yml ]; then
  (umask 077; cp settings.example.yml settings.yml); created+=(settings.yml)
fi
if [ ${#created[@]} -gt 0 ]; then
  echo "  Created ${created[*]} in $(pwd). Fill in:"
  todo "inventory.ini: the VM's address (ansible_host) and your login user on it (ansible_user)."
  todo "settings.yml: the four NAS shares (nas_shares; a fifth for games is optional), app_password,"
  echo "    tmdb_api_key, timezone,"
  echo "    and the optical drive if it isn't /dev/sr0. Every setting is explained in the file."
  echo
  before_you_start
  echo
  echo "Then run ./setup.sh again."
  exit 0
fi
grep -Eq 'ansible_host=192\.168\.1\.50|ansible_user=youruser' inventory.ini \
  && die "inventory.ini still has the example address or user. Set the VM's address and your login user."
vault_args=()
# shellcheck disable=SC2016 # a literal $ANSIBLE_VAULT header
if head -n1 settings.yml | grep -q '^\$ANSIBLE_VAULT'; then
  vault_args=(--ask-vault-pass)
  echo "  settings.yml is encrypted; you'll be asked for the vault password."
else
  grep -q 'nas.example' settings.yml \
    && die "settings.yml still has the example NAS address (nas.example). Set your four NAS shares in nas_shares."
  echo "  settings.yml is filled in (the playbook checks the rest before changing anything)."
fi

step "Checking SSH to the VM"
if ! ansible ripper -m ansible.builtin.ping -o >/dev/null 2>&1; then
  ansible ripper -m ansible.builtin.ping -o || true
  todo "Check you can run: ssh <ansible_user>@<ansible_host> (as set in inventory.ini) without a password prompt."
  todo "If not: ssh-copy-id <ansible_user>@<ansible_host>"
  die "Couldn't reach the VM over SSH."
fi
echo "  The VM answers."

step "Setting up the VM"
echo "  Ansible asks for the BECOME password: your sudo password on the VM (press Enter if sudo needs none)."
ansible-playbook site.yml -e @settings.yml --ask-become-pass ${vault_args[@]+"${vault_args[@]}"} "$@" \
  || die "The playbook failed; the message above says what to fix. Fix it and re-run ./setup.sh (it's safe to re-run)."
printf '\n%sThe VM is set up.%s The playbook output above lists the addresses and what is left to do by hand.\n' "$green" "$reset"

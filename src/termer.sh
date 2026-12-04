#!/usr/bin/env bash
__HEADER__

#: This file is a template. The Worker fills in the header above and the settings
#: below from termer.config.js, and drops these #: lines. To see the finished
#: script, run: npm run preview

set -u

__CONFIG__

TTY="${TERMER_TTY:-/dev/tty}"

if ! { : < "$TTY"; } 2>/dev/null; then
  echo "This needs an interactive terminal. Run: $RUN"
  exit 1
fi
if ! command -v curl >/dev/null 2>&1; then
  echo "This needs curl. Install it and run again."
  exit 1
fi

if [ -t 1 ]; then
  B=$'\033[1m'; D=$'\033[2m'; N=$'\033[0m'
  A=$'\033[38;5;'"$ACCENT"'m'; R=$'\033[38;5;'"$ERROR"'m'; G=$'\033[38;5;'"$SUCCESS"'m'
else
  B=""; D=""; A=""; R=""; G=""; N=""
fi

START=$(date +%s)
CMDS=""
EGGS=""
MODE=""
SID=""
STOKEN=""
CODE=""
BODY=""
POW=""
TOTAL=${#KEYS[@]}
ANSWERS=()
NL=$'\n'

say()  { printf '%s\n' "$*"; }
err()  { printf '%s%s%s\n' "$R" "$*" "$N"; }
dim()  { printf '%s%s%s\n' "$D" "$*" "$N"; }
trim() { local s="$1"; s="${s#"${s%%[![:space:]]*}"}"; s="${s%"${s##*[![:space:]]}"}"; printf '%s' "$s"; }
clip() { local s="$1" n="$2"; if [ "${#s}" -gt "$n" ]; then printf '%s…' "${s:0:$((n-1))}"; else printf '%s' "$s"; fi; }
add_egg() { case " $EGGS " in *" $1 "*) ;; *) EGGS="${EGGS:+$EGGS }$1" ;; esac; }
valid_email() { case "$1" in *" "*) return 1 ;; ?*@?*.?*) return 0 ;; *) return 1 ;; esac; }
lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }
words() { printf '%s' "$1" | wc -w | tr -d ' '; }
is_ascii() { ! printf '%s' "$1" | LC_ALL=C grep -q '[^ -~]'; }
stop() { printf '\n%s%s%s\n' "$D" "$MSG_STOPPED" "$N"; exit 130; }

banner() {
  printf '%s' "$A"; logo; printf '%s\n' "$N"
  printf '%s%s%s\n' "$B" "$TITLE" "$N"
  [ -n "$DETAILS" ] && dim "$DETAILS"
  [ -n "$WEBSITE" ] && printf '%s%s%s\n' "$A" "$WEBSITE" "$N"
  echo
  intro
  echo
  begin_line
  echo
}

shell_loop() {
  local raw cmd lc
  while :; do
    raw=""
    IFS= read -r -e -p "$PS_NAME ~ \$ " raw || exit 0
    cmd=$(trim "$raw")
    [ -z "$cmd" ] && continue
    [ "${#CMDS}" -lt 1500 ] && CMDS="${CMDS:+$CMDS | }$cmd"
    lc=$(printf '%s' "$cmd" | tr '[:upper:]' '[:lower:]' | tr -s ' ')
    case "$lc" in
      challenge|start|./challenge) MODE=hiring; return ;;
      practice)
        if [ "$PRACTICE" = 1 ]; then MODE=practice; return; fi
        say "$MSG_NOT_FOUND" ;;
      clear) clear 2>/dev/null || printf '\n\n' ;;
      exit|quit|logout|:q|:wq) say "$MSG_GOODBYE"; exit 0 ;;
      site|web|website) if [ -n "$WEBSITE" ]; then say "$WEBSITE"; else say "$MSG_NOT_FOUND"; fi; echo ;;
      *)
        case "$PAGES" in
          *" $lc "*) page "$lc"; echo ;;
          *) hidden "$lc" || say "$MSG_NOT_FOUND" ;;
        esac ;;
    esac
  done
}

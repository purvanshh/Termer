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
APIKEY=""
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

# Prints why an answer was refused (and how to fix it), and returns 1 if it looks like junk.
check_answer() {
  local i=$1 v="$2" what lv n w letters vowels nonspace j t count domain m
  [ -z "$v" ] && return 0
  what=$(lower "${LABEL[$i]}")
  lv=$(lower "$v")
  n=${#v}
  if [ "$n" -lt "${MIN[$i]}" ]; then
    echo "Too short: that's $n character$([ "$n" = 1 ] || echo s), and this one needs at least ${MIN[$i]}. Tell us a bit more."; return 1
  fi
  w=$(words "$v")
  if [ "$w" -lt "${MINW[$i]}" ]; then
    echo "Too short: that's $w word$([ "$w" = 1 ] || echo s), and this one needs at least ${MINW[$i]}."; return 1
  fi

  case "${TYPE[$i]}" in
    name)
      if case "$JUNK" in *" $lv "*) true ;; *) false ;; esac; then
        echo "\"$v\" looks like a placeholder, not a real $what."; return 1
      fi
      if ! printf '%s' "$v" | grep -q '[[:alpha:]]'; then echo "A $what needs letters. \"$v\" has none."; return 1; fi
      if printf '%s' "$v" | grep -Eq '@|https?:'; then echo "Just your $what here, without emails or links."; return 1; fi
      if printf '%s' "$v" | grep -Eq '[0-9]{3,}'; then echo "A $what shouldn't contain long numbers."; return 1; fi ;;
    email)
      if ! valid_email "$v"; then echo "That isn't a valid email address. It should look like name@example.com, with no spaces."; return 1; fi
      domain=$(lower "${v##*@}")
      case "$DISPOSABLE" in *" $domain "*)
        echo "Temporary inboxes like $domain aren't accepted. Use an email you'll check, because that's where we'll reply."; return 1 ;;
      esac ;;
    links)
      set -f; count=0
      for t in $v; do
        count=$((count+1))
        if ! printf '%s' "$t" | grep -Eq '^(@[A-Za-z0-9_.-]{1,40}|(https?://)?[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(/[^[:space:]]*)?)$'; then
          set +f
          echo "\"$(clip "$t" 30)\" isn't a link or @handle. Use links like github.com/you or handles like @you, separated by spaces."; return 1
        fi
      done
      set +f
      if [ "$count" -gt "$MAX_LINKS" ]; then echo "That's $count links, and the limit is $MAX_LINKS. Keep your best ones."; return 1; fi ;;
  esac

  if [ "${PROSE[$i]}" = 1 ]; then
    if case "$JUNK" in *" $lv "*) true ;; *) false ;; esac; then
      echo "\"$v\" reads like a placeholder, not an answer. Short is fine, but tell us something real."; return 1
    fi
    if printf '%s' "$v" | grep -q '\(.\)\1\{4,\}'; then
      echo "The same character is repeated 5 or more times in a row, which looks like filler. Try again?"; return 1
    fi
    m=$(printf '%s' "$lv" | grep -Eo 'asdf|qwert|zxcv|hjkl|lorem ipsum' | head -1)
    if [ -n "$m" ]; then echo "\"$m\" looks like keyboard mashing or placeholder text. Give us a real answer."; return 1; fi
    if is_ascii "$v"; then
      letters=$(printf '%s' "$v" | tr -cd 'A-Za-z' | wc -c | tr -d ' ')
      nonspace=$(printf '%s' "$v" | tr -d ' \t' | wc -c | tr -d ' ')
      if [ $((letters * 2)) -lt "$nonspace" ]; then
        echo "That's mostly symbols or numbers. Answer in words, please."; return 1
      fi
      if [ "$letters" -ge 20 ]; then
        vowels=$(printf '%s' "$v" | tr -cd 'AEIOUaeiou' | wc -c | tr -d ' ')
        if [ $((vowels * 100)) -lt $((letters * 15)) ] || [ $((vowels * 100)) -gt $((letters * 70)) ]; then
          echo "That doesn't read like real words (the mix of letters looks random). If it's full of technical terms, add a few plain words around them."; return 1
        fi
      fi
    fi
    for ((j = 0; j < TOTAL; j++)); do
      [ "$j" = "$i" ] && continue
      [ "${PROSE[$j]}" = 1 ] || continue
      if [ -n "${ANSWERS[$j]:-}" ] && [ "$(lower "${ANSWERS[$j]}")" = "$lv" ]; then
        echo "That's the same answer you gave for \"${LABEL[$j]}\". Each question needs its own answer."; return 1
      fi
    done
  fi
  return 0
}

# ── Intake ───────────────────────────────────────────────────────
ask_step() {
  local i=$1 val key len k o msg
  local opts=()
  echo
  dim "$(printf '%d of %d' $((i+1)) "$TOTAL")"
  printf '%s%s%s\n' "$B" "${PROMPT[$i]}" "$N"
  [ -n "${HINT[$i]}" ] && dim "${HINT[$i]}"

  if [ "${TYPE[$i]}" = choice ]; then
    IFS='|' read -r -a opts <<< "${OPT[$i]}"
    k=1
    for o in "${opts[@]}"; do
      printf '  %s%d%s  %s\n' "$A" "$k" "$N" "$o"
      k=$((k+1))
    done
    while :; do
      key=""
      printf '%s›%s ' "$A" "$N"
      IFS= read -r -n 1 key || stop
      echo
      case "$key" in
        [1-9]) if [ "$key" -le "${#opts[@]}" ]; then val="${opts[$((key-1))]}"; break; fi ;;
      esac
      err "That key isn't one of the options. Press a number from 1 to ${#opts[@]}."
    done
  else
    while :; do
      val=""
      IFS= read -r -e -p "› " val || stop
      val=$(trim "$val")
      len=${#val}
      if [ -z "$val" ]; then
        [ "${REQ[$i]}" = 1 ] && { err "This one needs an answer."; continue; }
        break
      fi
      if [ "$len" -gt "${LIMIT[$i]}" ]; then err "Too long: that's $len characters, and the limit is ${LIMIT[$i]}. Trim it down."; continue; fi
      if ! msg=$(check_answer "$i" "$val"); then err "$msg"; continue; fi
      break
    done
  fi
  ANSWERS[$i]="$val"
}

review() {
  local i v choice
  while :; do
    echo
    printf '%s%s%s\n\n' "$B" "$MSG_REVIEW_TITLE" "$N"
    for ((i = 0; i < TOTAL; i++)); do
      v="${ANSWERS[$i]:-}"
      if [ -z "$v" ]; then v="${D}(skipped)${N}"; else v=$(clip "$v" 48); fi
      printf '  %s%2d%s  %-18s %s\n' "$A" $((i+1)) "$N" "$(clip "${LABEL[$i]}" 18)" "$v"
    done
    echo
    dim "$MSG_REVIEW_HINT"
    choice=""
    IFS= read -r -p "› " choice || stop
    choice=$(trim "$choice")
    [ -z "$choice" ] && return
    case "$choice" in
      *[!0-9]*) err "Type a number, or just press Enter to continue." ;;
      *) if [ "$choice" -ge 1 ] && [ "$choice" -le "$TOTAL" ]; then ask_step $((choice-1)); else err "Pick a number from 1 to $TOTAL."; fi ;;
    esac
  done
}

consent() {
  local yn=""
  echo
  printf '%sBefore you start%s\n' "$B" "$N"
  consent_text
  echo
  printf 'Do you agree and want to start? [y/N] '
  IFS= read -r -n 1 yn || stop
  echo
  case "$yn" in y|Y) return 0 ;; esac
  say "No problem. Nothing was recorded."
  exit 0
}

# ── Talking to the server ────────────────────────────────────────
# Sets CODE (HTTP status, 000 if unreachable) and BODY.
http() {
  local resp
  resp=$(curl -sS -m "$1" -A "termer/1" -w "${NL}%{http_code}" "${@:2}" 2>/dev/null) || true
  [ -z "$resp" ] && resp="${NL}000"
  CODE="${resp##*$NL}"
  BODY="${resp%$NL*}"
  case "$CODE" in [0-9][0-9][0-9]) ;; *) CODE=000 ;; esac
}

sha_hex() {
  if command -v openssl >/dev/null 2>&1; then printf '%s' "$1" | openssl dgst -sha256 2>/dev/null | sed 's/^.*= *//'
  elif command -v sha256sum >/dev/null 2>&1; then printf '%s' "$1" | sha256sum | cut -d' ' -f1
  else printf '%s' "$1" | shasum -a 256 | cut -d' ' -f1; fi
}

# A small proof of work before a session is created, so scripts can't mass-provision sessions.
solve_pow() {
  local nonce digits zeros i h
  http 15 "$API/arena/pow"
  [ "$CODE" = 200 ] || return 1
  nonce=${BODY%% *}; digits=${BODY##* }
  case "$digits" in ''|*[!0-9]*) return 1 ;; esac
  zeros=""
  i=0; while [ "$i" -lt "$digits" ]; do zeros="${zeros}0"; i=$((i+1)); done
  i=0
  while :; do
    h=$(sha_hex "$nonce:$i")
    case "$h" in "$zeros"*) POW="$nonce:$i"; return 0 ;; esac
    i=$((i+1))
    [ "$i" -gt 500000 ] && return 1
  done
}

# Bring your own key: an optional Anthropic API key powers `ask` and the judge for this session only.
# Typed hidden, sent once over HTTPS on stdin (never on curl's command line, where ps would show it),
# and deleted by the server once the session is scored. Without one the session runs deterministic.
ask_key() {
  local yn k
  APIKEY=""
  [ "$BYOK" = 1 ] || return 0
  echo
  if [ -n "${ANTHROPIC_API_KEY:-}" ]; then
    printf 'Use the ANTHROPIC_API_KEY in your environment for Claude as the assistant and judge? (at most about $0.40) [y/N] '
    yn=""; IFS= read -r -n 1 yn || stop; echo
    case "$yn" in y|Y) APIKEY="$ANTHROPIC_API_KEY"; return 0 ;; esac
  fi
  dim "Optional: your Anthropic API key, for Claude as the assistant and judge (at most about \$0.40)."
  dim "Used for this session only, deleted once you're scored. Press Enter to skip: the session runs deterministic."
  k=""
  IFS= read -r -s -p "key › " k || stop
  echo
  APIKEY=$(trim "$k")
  [ -n "$APIKEY" ] && dim "Got it (not shown)."
  return 0
}

create_session() {
  local args=() i first tag
  for ((i = 0; i < TOTAL; i++)); do args+=(--data-urlencode "${KEYS[$i]}=${ANSWERS[$i]:-}"); done
  args+=(
    --data-urlencode "mode=$MODE"
    --data-urlencode "role=$ROLE"
    --data-urlencode "idem=$IDEM"
    --data-urlencode "pow=$POW"
    --data-urlencode "consent=1"
    --data-urlencode "commands=$CMDS"
    --data-urlencode "eggs=$EGGS"
    --data-urlencode "total=$(( $(date +%s) - START ))"
    --data-urlencode "os=$(uname -s 2>/dev/null)"
    --data-urlencode "term=${TERM:-}"
    --data-urlencode "cols=$(tput cols 2>/dev/null || echo)"
  )
  if [ -n "$APIKEY" ]; then
    args+=(--data-urlencode "api_key@-")
    http 30 -X POST "$API/arena/session" "${args[@]}" <<< "$APIKEY"
  else
    http 30 -X POST "$API/arena/session" "${args[@]}"
  fi
  [ "$CODE" = 200 ] || return 1
  first=${BODY%%"$NL"*}
  read -r tag SID STOKEN <<< "$first"
  [ "$tag" = SESSION ] && [ -n "$SID" ] && [ -n "$STOKEN" ] || { CODE=500; BODY="The server sent something unexpected."; return 1; }
  BODY=${BODY#*"$NL"}
  return 0
}

send() {
  http 120 -X POST "$API/arena/s/$SID/cmd" -H "authorization: Bearer $STOKEN" --data-urlencode "input=$1" --data-urlencode "cseq=$2"
}

show() {
  case "$1" in
    PASS*) printf '%s%s%s\n' "$G$B" "$1" "$N" ;;
    FAIL*) printf '%s%s%s\n' "$R" "$1" "$N" ;;
    "") ;;
    *) printf '%s\n' "$1" ;;
  esac
}

arena_loop() {
  local raw cmd lc payload line yn tries cseq=0
  set -o history 2>/dev/null || true
  trap 'printf "\n%s(Ctrl-C does nothing here. Type quit to end the session.)%s\n" "$D" "$N"' INT
  while :; do
    raw=""
    IFS= read -r -e -p "${A}arena${N} \$ " raw || raw="quit"
    cmd=$(trim "$raw")
    [ -z "$cmd" ] && continue
    history -s "$cmd" 2>/dev/null || true
    lc=$(lower "${cmd%% *}")
    payload="$cmd"
    case "$lc" in
      clear) clear 2>/dev/null || printf '\n\n'; continue ;;
      write|explain)
        dim "Type the content. Finish with a line containing just a period (.)"
        while IFS= read -r -p "  > " line; do
          [ "$line" = "." ] && break
          payload="$payload$NL$line"
        done ;;
      quit|exit)
        printf 'End the session now? [y/N] '
        yn=""; IFS= read -r -n 1 yn || yn=y; echo
        case "$yn" in y|Y) payload=quit ;; *) continue ;; esac ;;
      ask) dim "asking the assistant…" ;;
    esac
    cseq=$((cseq+1))
    tries=0
    while :; do
      send "$payload" "$cseq"
      case "$CODE" in
        200) show "$BODY"; break ;;
        410) show "$BODY"; return 0 ;;
        401|403|404) err "$(clip "$BODY" 300)"; return 1 ;;
        000|5*)
          tries=$((tries+1))
          if [ "$tries" -ge 3 ]; then
            err "Can't reach Termer right now. Your session is saved on the server."
            printf 'Press Enter to retry, or q to leave (you can resume within the time limit). '
            yn=""; IFS= read -r -n 1 yn || yn=q; echo
            case "$yn" in q|Q) exit 1 ;; esac
            tries=0
          else
            sleep 1
          fi ;;
        *) err "$(clip "$BODY" 300)"; break ;;
      esac
    done
  done
}

start_arena() {
  consent
  if [ "$MODE" = hiring ]; then
    dim "$MSG_FIRST"
    local s
    for ((s = 0; s < TOTAL; s++)); do ask_step "$s"; done
  else
    local e=""
    echo
    dim "$MSG_PRACTICE_EMAIL"
    while :; do
      e=""
      IFS= read -r -e -p "› " e || stop
      e=$(trim "$e")
      if [ -z "$e" ] || valid_email "$e"; then break; fi
      err "That isn't a valid email address. Press Enter to skip."
    done
    local i
    for ((i = 0; i < TOTAL; i++)); do [ "${TYPE[$i]}" = email ] && ANSWERS[$i]="$e"; done
  fi
  IDEM="$(date +%s)-$$-$RANDOM$RANDOM"
  ask_key
  while :; do
    [ "$MODE" = hiring ] && review
    echo
    dim "Starting a session…"
    POW=""
    solve_pow || true
    if create_session; then APIKEY=""; break; fi
    case "$CODE" in
      422) err "$(clip "$BODY" 300)"; [ "$MODE" = hiring ] || exit 1 ;;
      000) err "Couldn't reach $API. Check your connection, then run the command again."; exit 1 ;;
      *) err "$(clip "$(trim "$BODY")" 400)"; exit 1 ;;
    esac
  done
  echo
  printf '%s\n' "$BODY"
  echo
  arena_loop
  if [ "$MODE" = hiring ]; then
    printf '%sWhat happens next%s\n' "$B" "$N"
    next_steps
    echo
    closing
  fi
  echo
}

# ── Run ──────────────────────────────────────────────────────────
# Everything runs inside main, and the call sits on the last line, so bash has
# read the whole script before stdin is switched to your keyboard.
main() {
  exec 0<"$TTY"
  trap stop INT
  banner
  shell_loop
  start_arena
}

main "$@"; exit $?

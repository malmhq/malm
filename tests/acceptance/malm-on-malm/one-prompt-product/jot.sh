#!/bin/sh
# Items are lines of "<0 or 1><tab><text>"; 1 means done.
file=${JOT_FILE:-.jot}
tab=$(printf '\t')

case "$1" in
  --version) echo 1.0.0 ;;
  add)
    shift
    [ $# -gt 0 ] || exec "$0"
    printf '0\t%s\n' "$*" >> "$file"
    echo "Added $(($(wc -l < "$file")))"
    ;;
  list)
    [ ! -f "$file" ] ||
      awk -F "$tab" '{ printf "%d. [%s] %s\n", NR, ($1 == 1 ? "x" : " "), $2 }' "$file"
    ;;
  done)
    awk -F "$tab" -v n="$2" 'BEGIN { OFS = FS } NR == n { $1 = 1; found = 1 } { print } END { exit !found }' \
      "$file" > "$file.new" 2>/dev/null && mv "$file.new" "$file" && echo "Done $2" && exit 0
    rm -f "$file.new"
    echo "jot: no item $2" >&2
    exit 1
    ;;
  *)
    echo 'Usage: jot add <text> | jot list | jot done <number> | jot --version' >&2
    [ "$1" = --help ] || exit 2
    ;;
esac

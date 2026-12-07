#!/usr/bin/env bash
# Prints Safari's total memory: the Safari process plus all WebKit helper processes
# (one WebContent process per site or tab group, plus Networking and GPU).
#
#   scripts/measure-memory.sh            # one snapshot
#   scripts/measure-memory.sh > before.txt; ...; scripts/measure-memory.sh > after.txt
#
# Uses `footprint` (phys_footprint, what Activity Monitor calls "Memory") when available,
# and also prints the plain RSS sum from ps as a cross-check.
set -euo pipefail
[[ "$(uname)" == "Darwin" ]] || { echo "error: needs macOS" >&2; exit 1; }

PIDS="$( { pgrep -x Safari || true; pgrep -f 'com.apple.WebKit.(WebContent|Networking|GPU)' || true; } | sort -u | tr '\n' ' ')"
[[ -n "${PIDS// }" ]] || { echo "Safari is not running"; exit 1; }

echo "Safari memory snapshot $(date '+%Y-%m-%d %H:%M:%S')"
echo "Processes: $(wc -w <<<"$PIDS" | tr -d ' ')  WebContent: $(pgrep -f com.apple.WebKit.WebContent | wc -l | tr -d ' ')"

if command -v footprint >/dev/null 2>&1; then
  total_kb=0
  for pid in $PIDS; do
    line="$(footprint "$pid" 2>/dev/null | grep -m1 -E 'Footprint:' || true)"
    [[ -n "$line" ]] || continue
    # e.g. "Safari [1234]: 64-bit    Footprint: 512 MB (16384 bytes per page)"
    val="$(sed -E 's/.*Footprint: *([0-9.]+) *([KMG]?B).*/\1 \2/' <<<"$line")"
    kb="$(awk '{v=$1; u=$2; if(u=="GB")v*=1048576; else if(u=="MB")v*=1024; else if(u=="B")v/=1024; printf "%d", v}' <<<"$val")"
    total_kb=$((total_kb + kb))
  done
  printf 'footprint total: %.1f MB\n' "$(bc -l <<<"$total_kb/1024")"
fi

rss_kb="$(ps -o rss= -p ${PIDS// /,} | awk '{s+=$1} END {print s}')"
printf 'RSS total:       %.1f MB\n' "$(bc -l <<<"$rss_kb/1024")"

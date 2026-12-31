#!/bin/bash
# Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
#
# Makes a test card without a real card: an ExFAT disk image laid out like a
# Sony camera card (PRIVATE/M4ROOT/CLIP with MP4 and XML sidecars, DCIM
# stills), with clips on two days, one of them shot at 01:30 (the 04:00
# rollover files it under the day before), and an empty folder. The camera
# card holds random bytes, so the damage check calls its clips and its photo
# damaged.
#
#   bash scripts/offload-test-card.sh NAME DIR [sound|sound-days|sounddevices]
#     NAME   volume name (TESTCARD_A, A003R2VJ, ZOOM_F6 ...)
#     DIR    where the .dmg goes (it is attached, so it mounts as /Volumes/NAME)
#     sound         lay it out like a Zoom recorder instead (WAV files)
#     sound-days    a Zoom F-series card with three recording dates (5 days ago,
#                   3 days ago, today): a folder per take with a sidecar, a
#                   settings file at the root, an empty folder and a folder
#                   with sound of two dates. The WAV files carry a bext header.
#     sounddevices  a Sound Devices 7-series card (SOUNDDEV, TRASH, FALSETAKES,
#                   a daily folder per date with takes and a report), two dates
#
# Detach with: hdiutil detach /Volumes/NAME
set -e
NAME="${1:-TESTCARD_A}"
DIR="${2:-/tmp}"
KIND="${3:-camera}"
IMG="$DIR/$NAME.dmg"
mkdir -p "$DIR"
rm -f "$IMG"
hdiutil create -quiet -size 200m -fs ExFAT -volname "$NAME" "$IMG"
hdiutil attach -quiet -nobrowse "$IMG"
V="/Volumes/$NAME"
[ -d "$V" ] || { echo "not mounted: $V"; exit 1; }
rnd() { head -c "$2" /dev/urandom > "$1"; }
# Yesterday and today, local time (BSD date).
D1=$(date -v-1d +%Y%m%d)
D2=$(date +%Y%m%d)
# WAV files with a real header (bext, iXML), made by the helper the tests use too.
HERE="$(cd "$(dirname "$0")" && pwd)"
wav() { node "$HERE/lib/wav.js" "$@"; }
if [ "$KIND" = "sound-days" ]; then
  command -v node >/dev/null || { echo "node is needed for the WAV headers"; exit 1; }
  # Three dates, local time (BSD date).
  DA=$(date -v-5d +%Y%m%d); DB=$(date -v-3d +%Y%m%d); DC=$(date +%Y%m%d)
  take() {   # take DATE TAKE HOUR: its folder, one track, a sidecar
    local d="$1" n="$2" h="$3" f="$V/${1:2}/${1:2}-T$2.TAKE"
    mkdir -p "$f"
    wav "$f/${d:2}-T${n}_Tr1.WAV" --originator "ZOOM F6" --description $'zSPEED=023.976-ND\r\nzTAKE='"${n#0}"$'\r\nzTRK1=Mic 1' --date "${d:0:4}-${d:4:2}-${d:6:2}" --data 600000 --random
    printf 'take note %s\n' "$n" > "$f/${d:2}-T$n.TXT"
    touch -t "${d}${h}" "$f/${d:2}-T${n}_Tr1.WAV"
    touch -t "${DC}0900" "$f/${d:2}-T$n.TXT"
  }
  take "$DA" 001 1100; take "$DA" 002 1130
  take "$DB" 001 1000
  take "$DC" 001 0930; take "$DC" 002 1015
  printf 'ZOOM F6 settings\n' > "$V/F6_SETTINGS.ZSF"; touch -t "${DC}0800" "$V/F6_SETTINGS.ZSF"
  mkdir -p "$V/FALSE TAKE"
  # One folder with the sound of two dates.
  mkdir -p "$V/MIX"
  wav "$V/MIX/MIX_A.WAV" --originator "ZOOM F6" --description $'zSPEED=023.976-ND\r\nzTAKE=1' --data 400000 --random; touch -t "${DB}1400" "$V/MIX/MIX_A.WAV"
  wav "$V/MIX/MIX_B.WAV" --originator "ZOOM F6" --description $'zSPEED=023.976-ND\r\nzTAKE=2' --data 400000 --random; touch -t "${DC}1400" "$V/MIX/MIX_B.WAV"
elif [ "$KIND" = "sounddevices" ]; then
  command -v node >/dev/null || { echo "node is needed for the WAV headers"; exit 1; }
  # Two daily folders named for their dates, as the 7-series makes them (26Y12M19).
  mkdir -p "$V/SOUNDDEV" "$V/TRASH" "$V/FALSETAKES"
  printf 'user setup\n' > "$V/SOUNDDEV/788T.SUP"
  for back in 2 1; do
    day=$(date -v-${back}d +%Y%m%d); dir=$(date -v-${back}d +%yY%mM%d)
    mkdir -p "$V/$dir"
    for t in 01 02; do
      wav "$V/$dir/S01T$t.WAV" --originator "Sound Dev: 788T S#ABC12345" --description $'sSPEED=023.976-ND\r\nsTAKE='"${t#0}"$'\r\nsSCENE=S01' --date "${day:0:4}-${day:4:2}-${day:6:2}" --data 500000 --random
      touch -t "${day}1${t}0" "$V/$dir/S01T$t.WAV"
    done
    # The report: the last six characters of the folder name, then _REPORT.CSV.
    printf 'Scene,Take,Date\nS01,1,%s\nS01,2,%s\n' "$day" "$day" > "$V/$dir/${dir: -6}_REPORT.CSV"
    touch -t "${day}1800" "$V/$dir/${dir: -6}_REPORT.CSV"
  done
elif [ "$KIND" = "sound" ]; then
  mkdir -p "$V/FOLDER01"
  for i in 1 2 3; do rnd "$V/FOLDER01/ZOOM000$i.WAV" 3000000; touch -t "${D2}1${i}00" "$V/FOLDER01/ZOOM000$i.WAV"; done
  printf 'ZOOM F6 settings\n' > "$V/F6_SETTINGS.TXT"
else
  mkdir -p "$V/PRIVATE/M4ROOT/CLIP" "$V/PRIVATE/M4ROOT/THMBNL" "$V/DCIM/100MSDCF" "$V/PRIVATE/M4ROOT/SUB"
  printf '<?xml version="1.0"?><MediaProfile/>\n' > "$V/PRIVATE/M4ROOT/MEDIAPRO.XML"
  n=0
  for t in "${D1}1400" "${D1}1630" "${D2}0130" "${D2}1015" "${D2}1120"; do
    n=$((n+1)); c=$(printf 'C%04d' $n)
    rnd "$V/PRIVATE/M4ROOT/CLIP/$c.MP4" $((4000000 + n * 1000000))
    printf '<?xml version="1.0"?><NonRealTimeMeta><Device manufacturer="Sony" modelName="ILME-FX3"/></NonRealTimeMeta>\n' > "$V/PRIVATE/M4ROOT/CLIP/${c}M01.XML"
    touch -t "$t" "$V/PRIVATE/M4ROOT/CLIP/$c.MP4" "$V/PRIVATE/M4ROOT/CLIP/${c}M01.XML"
  done
  rnd "$V/DCIM/100MSDCF/DSC00001.JPG" 300000; touch -t "${D2}1200" "$V/DCIM/100MSDCF/DSC00001.JPG"
fi
echo "mounted $V"

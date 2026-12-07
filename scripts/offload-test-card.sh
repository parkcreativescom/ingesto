#!/bin/bash
# Offload, a fork of ingesto (Copyright (C) 2026 Just Edit). Fork code Copyright (C) 2026 Park Creatives. GPL-3.0-or-later, see LICENSE.
#
# Makes a test card without a real card: an ExFAT disk image laid out like a
# Sony camera card (PRIVATE/M4ROOT/CLIP with MP4 and XML sidecars, DCIM
# stills), with clips on two days, one of them shot at 01:30 (the 04:00
# rollover files it under the day before), and an empty folder.
#
#   bash scripts/offload-test-card.sh NAME DIR [sound]
#     NAME   volume name (TESTCARD_A, A003R2VJ, ZOOM_F6 ...)
#     DIR    where the .dmg goes (it is attached, so it mounts as /Volumes/NAME)
#     sound  lay it out like a Zoom recorder instead (WAV files)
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
if [ "$KIND" = "sound" ]; then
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

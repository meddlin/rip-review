#!/bin/sh
# Started by the base image as the app user (USER_ID); started again whenever VLC is closed.
set -u

# libaacs and libbdplus read their keys from $XDG_CONFIG_HOME/aacs and .../bdplus. Keep them in
# /config, the folder mounted from the host, where they are easy to find: /config/aacs/KEYDB.cfg.
config_home="${XDG_CONFIG_HOME:-$HOME/.config}"
mkdir -p "$config_home" /config/aacs /config/bdplus
for d in aacs bdplus; do
    [ -L "$config_home/$d" ] || { rm -rf "${config_home:?}/$d"; ln -s "/config/$d" "$config_home/$d"; }
done

# One watcher at a time: it opens a disc in VLC when one is inserted.
if [ -f /tmp/disc-watcher.pid ]; then
    kill "$(cat /tmp/disc-watcher.pid)" 2>/dev/null
fi
/usr/local/bin/disc-watcher &
echo $! > /tmp/disc-watcher.pid

# --extraintf oldrc: a control socket, which the watcher uses to open the disc
# --vout gl: OpenGL output, drawn by Mesa on the CPU (the virtual display has no GPU). It draws a
#   Blu-ray Java menu's graphics as their own layer. Plain X11 output (VLC_VOUT=xcb_x11) needs VLC
#   to blend them into the video, which fails for Java menus (BGRA graphics): the menu runs, but
#   its buttons don't show.
# --no-spdif, --avcodec-hw none: decode the audio (no pass-through) and video (no GPU) in software
# --bluray-region: the region the player claims to be. VLC's default is B (Europe); a disc for
#   another region shows a "region mismatch" screen instead of its menu.
# No deinterlacing: VLC's deinterlace filter stops DVD menu buttons answering clicks and arrow keys.
# Its output reaches the container log through squash-repeats, which writes a line repeated back
# to back once, with a count: a Blu-ray VLC can't decrypt makes it print the same error for every
# block. (A fifo, not a pipe, so that VLC is still this script's process, which the base image
# watches.) The reader ends when VLC closes the fifo.
fifo=/tmp/vlc-output
rm -f "$fifo" && mkfifo "$fifo"
/usr/local/bin/squash-repeats < "$fifo" &
exec vlc \
    --no-qt-privacy-ask --no-metadata-network-access --no-qt-video-autoresize \
    --vout "${VLC_VOUT:-gl}" --no-spdif --avcodec-hw none \
    --bluray-region "${BLURAY_REGION:-A}" \
    --extraintf oldrc --rc-unix /tmp/vlc.sock --rc-fake-tty \
    > "$fifo" 2>&1

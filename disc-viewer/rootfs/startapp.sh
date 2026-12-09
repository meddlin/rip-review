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
# --vout xcb_x11: plain X11 output; the virtual display has no GPU
# --no-spdif, --avcodec-hw none: decode the audio (no pass-through) and video (no GPU) in software
# No deinterlacing: VLC's deinterlace filter stops DVD menu buttons answering clicks and arrow keys.
exec vlc \
    --no-qt-privacy-ask --no-metadata-network-access --no-qt-video-autoresize \
    --vout xcb_x11 --no-spdif --avcodec-hw none \
    --extraintf oldrc --rc-unix /tmp/vlc.sock --rc-fake-tty

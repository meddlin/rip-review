# disc-viewer: VLC in the browser (noVNC), for browsing a DVD's or Blu-ray's menus in the drive.
# It shows which menu item plays which title, so ripped files can be matched to special features.
# Runs next to ARM and rip-review (deploy/compose.yaml, profile "disc-viewer"). Setup: docs/deploy.md

# libdvdcss (reads encrypted DVDs) is not in Debian's archive. Debian's libdvd-pkg downloads its
# source from VideoLAN, checks it against a checksum, and builds a .deb. Only the library is kept:
# the .deb depends on libdvd-pkg and its build tools, which stay in this stage.
FROM debian:bookworm-slim AS libdvdcss
RUN sed -i 's/^Components: main$/Components: main contrib/' /etc/apt/sources.list.d/debian.sources \
 && apt-get update \
 && echo 'libdvd-pkg libdvd-pkg/build boolean true' | debconf-set-selections \
 && echo 'libdvd-pkg libdvd-pkg/post-invoke_hook-install boolean false' | debconf-set-selections \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates libdvd-pkg \
 && DEBIAN_FRONTEND=noninteractive dpkg-reconfigure libdvd-pkg \
 && dpkg-deb -x /usr/src/libdvd-pkg/libdvdcss2_*.deb /pkg \
 && mkdir /out && cp -a /pkg/usr/lib/*/libdvdcss.so.2* /out/

# Debian 12: its libbluray (1.3.4) runs Blu-ray Java (BD-J) menus on Java 17. Newer Javas drop the
# SecurityManager that BD-J depends on.
FROM jlesage/baseimage-gui:debian-12-v4.15
COPY --from=libdvdcss /out/ /usr/local/lib/
# vlc: the player (DVD menus through libdvdnav, Blu-ray through libbluray)
# libbluray-bdj + default-jre (Java 17): Blu-ray Java menus (most commercial Blu-rays). Not the
#   headless Java: with a display, Java loads its X11 graphics library (libawt_xawt.so), which only
#   the full one has, and without it no Java menu starts.
# libaacs0, libbdplus0: Blu-ray decryption, with the keys file you supply (see docs/deploy.md)
# libbluray-bin: bd_info, to tell a Blu-ray from a DVD and report whether it can be decrypted
# util-linux (blkid): whether a disc is in the drive, and its label
# netcat-openbsd: talks to VLC's control socket
# curl, jq: read ARM's job list, to leave the drive alone while ARM rips
# libgl1-mesa-dri: OpenGL drawn on the CPU (Mesa's software renderer), for VLC's OpenGL output
# add-pkg is the base image's apt-get: it works around the base image's trimmed users and groups,
# which packages' install scripts expect. (Java's also needs the man page folder slim images drop.)
RUN mkdir -p /usr/share/man/man1 \
 && add-pkg \
      vlc vlc-plugin-access-extra libbluray-bdj default-jre libaacs0 libbdplus0 libbluray-bin \
      util-linux netcat-openbsd curl jq fonts-dejavu-core libgl1-mesa-dri \
 && ldconfig
ENV JAVA_HOME=/usr/lib/jvm/default-java
COPY rootfs/ /
RUN set-cont-env APP_NAME "Disc viewer" \
 && set-cont-env APP_VERSION "$(dpkg-query -W -f='${Version}' vlc)"
# VLC plays through PulseAudio, which the base image streams to the browser
ENV WEB_AUDIO=1 \
    KEEP_APP_RUNNING=1 \
    DISPLAY_WIDTH=1280 \
    DISPLAY_HEIGHT=720 \
    DISC_DEVICE=/dev/sr0 \
    BLURAY_REGION=A \
    VLC_VOUT=gl \
    LIBGL_ALWAYS_SOFTWARE=1

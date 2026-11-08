ARG PROBE_BASE_IMAGE=ubuntu@sha256:5ec03bb3441e8b0bf3b4f9cd4629a1ae763010dc3035bb8da3ae6cf026486401
FROM ${PROBE_BASE_IMAGE} AS toolchain
ARG PROBE_MINIMUM_RUNTIME=false
ENV PROBE_MINIMUM_RUNTIME=${PROBE_MINIMUM_RUNTIME}
ARG PROBE_PHYSICAL_RECOVERY_ONLY=false
ENV PROBE_PHYSICAL_RECOVERY_ONLY=${PROBE_PHYSICAL_RECOVERY_ONLY}
ARG PROBE_DATABASE_RESOURCES_ONLY=false
ENV PROBE_DATABASE_RESOURCES_ONLY=${PROBE_DATABASE_RESOURCES_ONLY}

# Disposable arm64/x64 feasibility environment; this is not a product container.
RUN case "$(uname -m)" in aarch64|x86_64) ;; *) exit 2 ;; esac \
    && if command -v dnf >/dev/null; then \
       test "$PROBE_DATABASE_RESOURCES_ONLY" = true \
       && dnf --enablerepo=crb -y --setopt=install_weak_deps=False install \
       gcc gcc-c++ make bison flex perl curl-minimal ca-certificates gzip bzip2 xz unzip tar \
       python3.12 pkgconf-pkg-config file binutils zlib-devel shadow-utils libsecret-devel \
       && ln -s /usr/bin/python3.12 /usr/local/bin/python3 \
       && test "$(getconf GNU_LIBC_VERSION)" = 'glibc 2.34' \
       && dnf clean all; \
    elif command -v apt-get >/dev/null; then \
       apt-get update \
       && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
       build-essential bison flex perl curl ca-certificates bzip2 xz-utils unzip \
       python3 pkg-config patchelf file binutils zlib1g-dev libssl-dev libsecret-1-dev \
       libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev \
       xvfb xauth dbus-x11 fonts-dejavu-core \
       && rm -rf /var/lib/apt/lists/*; \
    else \
       zypper --non-interactive removerepo --all \
       && zypper addrepo https://download.opensuse.org/distribution/leap/15.5/repo/oss/ probe-base \
       && zypper addrepo https://download.opensuse.org/update/leap/15.5/sle/ probe-sle-updates \
       && zypper --non-interactive --gpg-auto-import-keys refresh \
       && zypper --non-interactive install --no-recommends \
          gcc gcc-c++ make bison flex perl curl ca-certificates gzip bzip2 xz unzip tar \
          python311 pkg-config patchelf file binutils zlib-devel libopenssl-devel libsecret-devel \
          webkit2gtk3-devel gtk3-devel libayatana-appindicator3-devel librsvg-devel \
          xvfb-run xorg-x11-server-Xvfb xauth which dbus-1-x11 dejavu-fonts dpkg shadow \
       && ln -s /usr/bin/python3.11 /usr/local/bin/python3 \
       && zypper clean --all; \
    fi

WORKDIR /tmp/toolchains
# Pin the ELF editor: distro 0.17.2 corrupts this older-ABI PostgreSQL build.
RUN case "$(uname -m)" in \
      aarch64) arch=aarch64; checksum=ba6850c1a6f4cbdb050e1cc22fa5239159ad31c43606846e49c408d335f594ff ;; \
      x86_64) arch=x86_64; checksum=2abdc34fbe949c995a1baa4ec310896a085588a45a99cd0d726851bdfac2a4bb ;; \
      *) exit 2 ;; \
    esac \
    && curl --fail --silent --show-error --location "https://github.com/NixOS/patchelf/releases/download/0.19.2/patchelf-0.19.2-$arch.tar.gz" -o patchelf.tar.gz \
    && printf '%s  %s\n' "$checksum" patchelf.tar.gz | sha256sum --check \
    && tar -xf patchelf.tar.gz \
    && install -m 755 bin/patchelf /usr/local/bin/patchelf \
    && patchelf --version \
    && rm -rf ./*
RUN case "$(uname -m)" in \
      aarch64) arch=aarch64; checksum=be340c296bd18ad50a8af4f6c22fc744018f269f94474bdaf705da946803d64a ;; \
      x86_64) arch=x86_64; checksum=db178028da493a663b2e344a142076fb0f72adea4120043983f488de9cf95214 ;; \
      *) exit 2 ;; \
    esac \
    && curl --fail --silent --show-error --location "https://static.rust-lang.org/dist/rust-1.91.1-$arch-unknown-linux-gnu.tar.xz" -o rust.tar.xz \
    && printf '%s  %s\n' "$checksum" rust.tar.xz | sha256sum --check \
    && tar -xf rust.tar.xz \
    && ./rust-1.91.1-$arch-unknown-linux-gnu/install.sh --prefix=/usr/local --components=rustc,cargo,rust-std-$arch-unknown-linux-gnu,rustfmt-preview,clippy-preview --disable-ldconfig \
    && rm -rf ./*
RUN if [ "$PROBE_DATABASE_RESOURCES_ONLY" = true ]; then exit 0; fi; \
    case "$(uname -m)" in \
      aarch64) arch=arm64; checksum=1c4a9933a5e45bc88f54f70b5f91232c127ec49f1a5989d23fb85824c7adf9b7 ;; \
      x86_64) arch=x64; checksum=2e5d13569282d016861fae7c8f935e741693c269101a5bebcf761a5376d1f99f ;; \
      *) exit 2 ;; \
    esac \
    && curl --fail --silent --show-error --location "https://nodejs.org/dist/v22.22.3/node-v22.22.3-linux-$arch.tar.xz" -o node.tar.xz \
    && printf '%s  %s\n' "$checksum" node.tar.xz | sha256sum --check \
    && tar -xf node.tar.xz --strip-components=1 -C /usr/local \
    && rm node.tar.xz
RUN if [ "$PROBE_DATABASE_RESOURCES_ONLY" = true ]; then exit 0; fi; \
    case "$(uname -m)" in \
      aarch64) arch=aarch64; checksum=70bae41b3908b0a120e1e58c5c8af30e74afae3b8d11b0d3fdd8e787ddfb4b22 ;; \
      x86_64) arch=x64; checksum=79c0771fa8b92c33aae41e15a0e0d307ea99d0e2f00317c71c6c53237a78e25a ;; \
      *) exit 2 ;; \
    esac \
    && curl --fail --silent --show-error --location "https://github.com/oven-sh/bun/releases/download/bun-v1.3.13/bun-linux-$arch.zip" -o bun.zip \
    && printf '%s  %s\n' "$checksum" bun.zip | sha256sum --check \
    && unzip -q bun.zip \
    && install -m 755 bun-linux-$arch/bun /usr/local/bin/bun \
    && rm -rf ./*

RUN useradd --create-home --user-group --uid 1000 probe \
    && mkdir -p /work /opt/cargo /tmp/probe-runtime \
    && chown probe:probe /work /opt/cargo /tmp/probe-runtime \
    && chmod 700 /tmp/probe-runtime
ENV CARGO_HOME=/opt/cargo CARGO_BUILD_JOBS=2 XDG_RUNTIME_DIR=/tmp/probe-runtime
WORKDIR /work
USER probe
FROM toolchain AS probe
RUN test "$PROBE_DATABASE_RESOURCES_ONLY" != true
COPY --chown=probe:probe packages/native-probe/prepare-postgres-linux.sh packages/native-probe/prepare-postgres-linux.sh
RUN bash packages/native-probe/prepare-postgres-linux.sh
COPY --chown=probe:probe . .
RUN bun install --frozen-lockfile
RUN if [ "$PROBE_PHYSICAL_RECOVERY_ONLY" != true ]; then bun run build:probe; fi
RUN if [ "$PROBE_PHYSICAL_RECOVERY_ONLY" != true ]; then bun run --cwd packages/native-probe build:probe:release; fi
CMD ["dbus-run-session", "--", "xvfb-run", "-a", "bash", "-c", "if [ \"$PROBE_PHYSICAL_RECOVERY_ONLY\" = true ]; then bash packages/native-probe/verify-postgres-linux.sh && for iteration in 1 2 3; do bun run probe:physical-recovery || exit 1; done; else python3 packages/native-probe/verify-linux-runtime.py && bash packages/native-probe/verify-linux-packages.sh && bun run probe:native && bun run probe:physical-recovery; fi"]

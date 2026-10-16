#!/bin/bash
set -euo pipefail
test "$(uname -s)" = Linux
cd "$(dirname "$0")/../.."
mkdir -p .local
build_root=$(mktemp -d "$PWD/.local/native-linux-build.XXXXXX")
resource_root="$PWD/packages/native-probe/src-tauri/resources/postgres"
test ! -e "$resource_root"
curl --fail --silent --show-error --location \
  https://ftp.postgresql.org/pub/source/v17.11/postgresql-17.11.tar.bz2 \
  -o "$build_root/source.tar.bz2"
cd "$build_root"
printf '%s  %s\n' dd27f2b3c59e73ed14aa3324901242bf69a032a6347805f274e6260322d42979 source.tar.bz2 | sha256sum --check
tar -xjf source.tar.bz2
cd postgresql-17.11
install_prefix=/usr/local/essential-budget
install_root="$build_root/install$install_prefix"
export CFLAGS='-O2'
export CPPFLAGS=''
export LDFLAGS=''
./configure --prefix="$install_prefix" --without-icu --without-readline \
  --without-openssl --without-libxml --without-gssapi --without-ldap \
  --without-pam --without-lz4 --without-zstd --with-zlib --disable-rpath > "$build_root/configure.log" 2>&1
make -j2 > "$build_root/build.log" 2>&1
make install DESTDIR="$build_root/install" > "$build_root/install.log" 2>&1
make -C contrib/pg_trgm install DESTDIR="$build_root/install" >> "$build_root/install.log" 2>&1
mkdir -p "$resource_root/bin" "$resource_root/lib/postgresql"
for program in postgres initdb pg_ctl pg_controldata pg_basebackup pg_combinebackup pg_verifybackup pg_waldump pg_dump pg_restore psql; do
  cp "$install_root/bin/$program" "$resource_root/bin/"
done
cp -R "$install_root/share" "$resource_root/"
cp -L "$install_root/lib/libpq.so.5" "$resource_root/lib/"
module_dir=$("$install_root/bin/pg_config" --pkglibdir)
test "$module_dir" = "$install_root/lib/postgresql"
cp "$module_dir/"*_and_*.so "$resource_root/lib/postgresql/"
for module in plpgsql pg_trgm dict_snowball libpqwalreceiver; do
  cp "$module_dir/$module.so" "$resource_root/lib/postgresql/"
done
cp COPYRIGHT "$resource_root/COPYRIGHT"
while IFS= read -r -d '' binary; do
  # Toolchain startup objects can carry upstream build-directory DWARF.
  # Remove debug sections only; retain executable code and dynamic symbols.
  strip --strip-debug "$binary"
  case "$binary" in
    "$resource_root/lib/postgresql/"*) patchelf --set-rpath '$ORIGIN/..' "$binary" ;;
    *) patchelf --set-rpath '$ORIGIN/../lib' "$binary" ;;
  esac
done < <(find "$resource_root/bin" "$resource_root/lib" -type f -print0)

# Inspectors cannot replace an executable smoke check after ELF rewriting.
"$resource_root/bin/postgres" --version
"$resource_root/bin/initdb" --version
"$resource_root/bin/pg_ctl" --version
"$resource_root/bin/psql" --version

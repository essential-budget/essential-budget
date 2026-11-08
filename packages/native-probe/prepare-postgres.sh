#!/bin/bash
set -euo pipefail

# macOS feasibility build only; other targets remain independent phase 00 gates.
test "$(uname -s)" = Darwin
cd "$(dirname "$0")/../.."
mkdir -p .local
build_root=$(mktemp -d "$PWD/.local/native-build.XXXXXX")
resource_root="$PWD/packages/native-probe/src-tauri/resources/postgres"
verification_script="$PWD/packages/native-probe/verify-postgres.sh"
test ! -e "$resource_root"
source_url=https://ftp.postgresql.org/pub/source/v17.11/postgresql-17.11.tar.bz2
curl --fail --silent --show-error --location "$source_url" -o "$build_root/source.tar.bz2"
cd "$build_root"
printf '%s  %s\n' dd27f2b3c59e73ed14aa3324901242bf69a032a6347805f274e6260322d42979 source.tar.bz2 | shasum -a 256 --check
tar -xjf source.tar.bz2
cd postgresql-17.11

# Apply the deployment target during compilation as well as configuration.
export MACOSX_DEPLOYMENT_TARGET=13.0
export CFLAGS='-O2 -mmacosx-version-min=13.0'
export CPPFLAGS=''
export LDFLAGS=''
install_prefix=/usr/local/essential-budget
install_root="$build_root/install$install_prefix"
./configure --prefix="$install_prefix" --without-icu --without-readline \
  --without-openssl --without-libxml --without-gssapi --without-ldap \
  --without-pam --without-lz4 --without-zstd --with-zlib --disable-rpath > "$build_root/configure.log" 2>&1
make -j4 > "$build_root/build.log" 2>&1
make install DESTDIR="$build_root/install" > "$build_root/install.log" 2>&1
make -C contrib/pg_trgm install DESTDIR="$build_root/install" >> "$build_root/install.log" 2>&1

mkdir -p "$resource_root/bin" "$resource_root/lib"
for program in postgres initdb pg_ctl pg_controldata pg_basebackup pg_combinebackup pg_verifybackup pg_waldump pg_dump pg_restore psql; do
  cp "$install_root/bin/$program" "$resource_root/bin/"
done
cp -R "$install_root/share" "$resource_root/"
cp "$install_root/lib/libpq.5.dylib" "$resource_root/lib/"
module_dir=$("$install_root/bin/pg_config" --pkglibdir)
module_target="$resource_root/${module_dir#"$install_root/"}"
mkdir -p "$module_target"
cp "$module_dir/"*_and_*.dylib "$module_target/"
for module in plpgsql pg_trgm dict_snowball libpqwalreceiver; do
  cp "$module_dir/$module.dylib" "$module_target/"
done
cp COPYRIGHT "$resource_root/COPYRIGHT"
install_name_tool -id '@rpath/libpq.5.dylib' "$resource_root/lib/libpq.5.dylib"
while IFS= read -r -d '' binary; do
  install_name_tool -change "$install_prefix/lib/libpq.5.dylib" '@rpath/libpq.5.dylib' "$binary"
  case "$binary" in
    "$resource_root/lib/postgresql/"*) install_name_tool -add_rpath '@loader_path/..' "$binary" ;;
    *) install_name_tool -add_rpath '@loader_path/../lib' "$binary" ;;
  esac
  codesign --force --sign - "$binary" 2>> "$build_root/signing.log"
done < <(find "$resource_root/bin" "$resource_root/lib" -type f -print0)
bash "$verification_script"

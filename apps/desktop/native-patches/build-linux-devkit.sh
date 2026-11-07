#!/usr/bin/env bash
# Builds an Electrobun devkit for Linux whose system-webview wrapper emits `file-drop` (apps/desktop/SPEC.md
# "Native file drops"). Usage: build-linux-devkit.sh <work-dir>; then build with the printed HUTCH_ELECTROBUN_DEVKIT_ROOT.
set -euo pipefail

electrobun_version=2.0.8
electrobun_commit=3a618ef823e6d7755326b8783ca5b9e14b94a209
cef_version=156.0.7+g47dbc1d+chromium-156.0.8078.17
dawn_version=0.2.7

here="$(cd "$(dirname "$0")" && pwd)"
patch="$here/electrobun-$electrobun_version-linux-file-drop.patch"
work="$(mkdir -p "${1:?usage: build-linux-devkit.sh <work-dir>}" && cd "$1" && pwd)"
# Pinned digests of the header archives (CEF publishes SHA-1); the headers are compiled into the wrapper.
case "$(uname -m)" in
	x86_64)
		arch=x64 cef_arch=linux64
		cef_sha1=c8c8055f9ad040a42691be6f04fb6107e2309c8d
		dawn_sha256=8caf413b6c452ad42d1bb814cf2474ecb2f205564fb45440833d98128d4a2097
		;;
	aarch64)
		arch=arm64 cef_arch=linuxarm64
		cef_sha1=e6eb1644e8929409bdd9abf34c553c3c9ed0b4f7
		dawn_sha256=b819eba24374ca55e86610cb2c2b1ae71629c1f02930a411eb758e85a7071fd1
		;;
	*) echo "unsupported architecture $(uname -m)" >&2; exit 1 ;;
esac
release="${HUTCH_HOME:-$HOME/.hutch}/releases/electrobun/$electrobun_version/linux-$arch"
if [ ! -f "$release/native-devkit.json" ]; then
	echo "missing $release: run 'bun run desktop:build' once so Hutch downloads the release devkit" >&2
	exit 1
fi
src="$work/electrobun-$electrobun_version"
vendors="$work/vendors"
build="$work/build"
out="$work/devkit-linux-$arch"
mkdir -p "$vendors" "$build"

if [ ! -d "$src/.git" ]; then
	git clone --quiet --depth 1 --branch "v$electrobun_version" https://github.com/blackboardsh/electrobun "$src"
fi
if [ "$(git -C "$src" rev-parse HEAD)" != "$electrobun_commit" ]; then
	echo "$src is not Electrobun v$electrobun_version ($electrobun_commit)" >&2
	exit 1
fi
git -C "$src" reset --quiet --hard
git -C "$src" clean -fdq
git -C "$src" apply --index "$patch"

cef_dir="$vendors/cef-$cef_version-$cef_arch"
if [ ! -d "$cef_dir/include" ]; then
	cef_url="https://cef-builds.spotifycdn.com/cef_binary_${cef_version//+/%2B}_${cef_arch}_minimal.tar.bz2"
	curl -fsSL --retry 3 -o "$vendors/cef.tar.bz2" "$cef_url"
	echo "$cef_sha1  $vendors/cef.tar.bz2" | sha1sum -c --quiet -
	mkdir -p "$cef_dir"
	tar -xjf "$vendors/cef.tar.bz2" -C "$cef_dir" --strip-components=1 \
		"cef_binary_${cef_version}_${cef_arch}_minimal/include"
	rm "$vendors/cef.tar.bz2"
fi

dawn_dir="$vendors/electrobun-dawn-$dawn_version-linux-$arch"
if [ ! -d "$dawn_dir/include" ]; then
	dawn_url="https://electrobun-artifacts.blackboard.sh/electrobun-dawn/releases/$dawn_version/electrobun-dawn-linux-$arch.tar.gz"
	curl -fsSL --retry 3 -o "$vendors/dawn.tar.gz" "$dawn_url"
	echo "$dawn_sha256  $vendors/dawn.tar.gz" | sha256sum -c --quiet -
	mkdir -p "$dawn_dir"
	tar -xzf "$vendors/dawn.tar.gz" -C "$dawn_dir" --strip-components=1
	rm "$vendors/dawn.tar.gz"
fi

# Same units, flags and link line as package/build.ts buildNative() for the GTK-only libNativeWrapper.so.
native="$src/package/src/native"
read -ra gtk_cflags <<<"$(pkg-config --cflags webkit2gtk-4.1 gtk+-3.0 ayatana-appindicator3-0.1)"
read -ra pipewire_cflags <<<"$(pkg-config --cflags libpipewire-0.3)"
read -ra gtk_libs <<<"$(pkg-config --libs webkit2gtk-4.1 gtk+-3.0 ayatana-appindicator3-0.1)"
flags=(-std=c++20 -fPIC "${gtk_cflags[@]}" "${pipewire_cflags[@]}" "-I$cef_dir" "-I$dawn_dir/include"
	-DELECTROBUN_ENABLE_WAYLAND_SCREEN_CAPTURE)
objects=()
for unit in nativeWrapper wayland_screen_capture wayland_pipewire_capture; do
	g++ -c "${flags[@]}" -o "$build/$unit.o" "$native/linux/$unit.cpp"
	objects+=("$build/$unit.o")
done
g++ -shared -o "$build/libNativeWrapper.so" "${objects[@]}" "$release/libasar.so" "${gtk_libs[@]}" -ldl -lpthread
g++ -std=c++20 -o "$build/file-drop-test" "$native/shared/file_drop_test.cpp"
"$build/file-drop-test"

rm -rf "$out"
cp -a "$release" "$out"
install -m 0755 "$build/libNativeWrapper.so" "$out/libNativeWrapper.so"
git -C "$src" diff --cached --name-only -- package/src/sdks package/src/shared | while read -r file; do
	cp "$src/$file" "$out/api/${file#package/src/}"
done
echo "HUTCH_ELECTROBUN_DEVKIT_ROOT=$out"

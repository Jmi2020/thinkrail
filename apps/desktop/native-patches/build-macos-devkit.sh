#!/usr/bin/env bash
# Builds an Electrobun devkit for macOS whose system-webview wrapper emits `file-drop` (apps/desktop/SPEC.md
# "Native file drops"). Usage: build-macos-devkit.sh <work-dir> [--stock]; then build with the printed
# HUTCH_ELECTROBUN_DEVKIT_ROOT. --stock builds the unpatched library and compares it with the release one.
set -euo pipefail

electrobun_version=2.0.8
electrobun_commit=3a618ef823e6d7755326b8783ca5b9e14b94a209
cef_version=156.0.7+g47dbc1d+chromium-156.0.8078.17
dawn_version=0.2.7
deployment_target=14.0

here="$(cd "$(dirname "$0")" && pwd)"
patches=(
	"$here/electrobun-$electrobun_version-linux-file-drop.patch"
	"$here/electrobun-$electrobun_version-macos-file-drop.patch"
)
work="$(mkdir -p "${1:?usage: build-macos-devkit.sh <work-dir> [--stock]}" && cd "$1" && pwd)"
stock=false
case "${2:-}" in
	"") ;;
	--stock) stock=true ;;
	*) echo "usage: build-macos-devkit.sh <work-dir> [--stock]" >&2; exit 1 ;;
esac
# Pinned digests of the vendor archives (CEF publishes SHA-1); their headers and the CEF wrapper are compiled in.
case "$(uname -m)" in
	arm64)
		arch=arm64 cef_arch=macosarm64
		cef_sha1=038a6ce70a814181f6a507d40155c81e80b328e3
		dawn_sha256=6095e40893717d0ca80b4c6f1420bf8683bbce3576efe6180a803be92dd0ad12
		;;
	*) echo "unsupported architecture $(uname -m): only macos-arm64 is pinned" >&2; exit 1 ;;
esac
release="${HUTCH_HOME:-$HOME/.hutch}/releases/electrobun/$electrobun_version/macos-$arch"
if [ ! -f "$release/native-devkit.json" ]; then
	echo "missing $release: run 'bun run desktop:build' once so Hutch downloads the release devkit" >&2
	exit 1
fi
if [ "$(otool -D "$release/libasar.dylib" | tail -n 1)" != "@rpath/libasar.dylib" ]; then
	echo "$release/libasar.dylib is not installed as @rpath/libasar.dylib" >&2
	exit 1
fi
src="$work/electrobun-$electrobun_version"
vendors="$work/vendors"
if $stock; then build="$work/build-stock"; else build="$work/build"; fi
out="$work/devkit-macos-$arch"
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
if ! $stock; then
	for patch in "${patches[@]}"; do
		if [ ! -f "$patch" ]; then
			echo "missing $patch" >&2
			exit 1
		fi
	done
	for patch in "${patches[@]}"; do
		git -C "$src" apply --index "$patch"
	done
fi

cef_dir="$vendors/cef-$cef_sha1"
if [ ! -f "$cef_dir/.complete" ]; then
	rm -rf "$cef_dir"
	cef_name="cef_binary_${cef_version}_${cef_arch}_minimal"
	cef_url="https://cef-builds.spotifycdn.com/cef_binary_${cef_version//+/%2B}_${cef_arch}_minimal.tar.bz2"
	curl -fsSL --retry 3 -o "$vendors/cef.tar.bz2" "$cef_url"
	echo "$cef_sha1  $vendors/cef.tar.bz2" | shasum -a 1 -c --quiet -
	mkdir -p "$cef_dir"
	tar -xjf "$vendors/cef.tar.bz2" -C "$cef_dir" --strip-components=1 \
		"$cef_name/CMakeLists.txt" "$cef_name/cmake" "$cef_name/include" "$cef_name/libcef_dll" \
		"$cef_name/Release/Chromium Embedded Framework.framework"
	rm "$vendors/cef.tar.bz2"
	touch "$cef_dir/.complete"
fi

dawn_dir="$vendors/electrobun-dawn-$dawn_sha256"
if [ ! -d "$dawn_dir/include" ]; then
	dawn_url="https://electrobun-artifacts.blackboard.sh/electrobun-dawn/releases/$dawn_version/electrobun-dawn-darwin-$arch.tar.gz"
	curl -fsSL --retry 3 -o "$vendors/dawn.tar.gz" "$dawn_url"
	echo "$dawn_sha256  $vendors/dawn.tar.gz" | shasum -a 256 -c --quiet -
	mkdir -p "$dawn_dir"
	tar -xzf "$vendors/dawn.tar.gz" -C "$dawn_dir" --strip-components=1
	rm "$vendors/dawn.tar.gz"
fi

# package/build.ts buildMacCefWrapper(), keyed like its deployment-target stamp.
wrapper_dir="$vendors/cef-wrapper-$cef_sha1-$arch-$deployment_target"
wrapper="$wrapper_dir/libcef_dll_wrapper/libcef_dll_wrapper.a"
if [ ! -f "$wrapper" ]; then
	rm -rf "$wrapper_dir"
	cmake -S "$cef_dir" -B "$wrapper_dir" -DPROJECT_ARCH="$arch" -DCMAKE_OSX_ARCHITECTURES="$arch" \
		-DCMAKE_BUILD_TYPE=Release -DCMAKE_OSX_DEPLOYMENT_TARGET="$deployment_target" >/dev/null
	make -C "$wrapper_dir" -j4 libcef_dll_wrapper >/dev/null
fi

# Same unit, flags and link line as package/build.ts buildNative() for libNativeWrapper.dylib.
native="$src/package/src/native"
target_flags=(-arch "$arch" "-mmacosx-version-min=$deployment_target")
sdk="$(xcrun --sdk macosx --show-sdk-path)"
xcrun --sdk macosx clang++ -c "$native/macos/nativeWrapper.mm" -o "$build/nativeWrapper.o" \
	"${target_flags[@]}" -fobjc-arc -fno-objc-msgsend-selector-stubs "-I$cef_dir" "-I$dawn_dir/include" \
	-std=c++20 -isysroot "$sdk"
xcrun --sdk macosx clang++ "${target_flags[@]}" -o "$build/libNativeWrapper.dylib" "$build/nativeWrapper.o" \
	"$release/libasar.dylib" -framework Cocoa -framework WebKit -framework QuartzCore -framework Metal \
	-framework MetalKit -framework UserNotifications -framework Carbon -F "$cef_dir/Release" \
	-weak_framework "Chromium Embedded Framework" -L "$wrapper_dir/libcef_dll_wrapper" -lcef_dll_wrapper \
	-stdlib=libc++ -shared -install_name @executable_path/libNativeWrapper.dylib -Wl,-rpath,@executable_path

if $stock; then
	# libc++'s own template instantiations carry the toolchain's libc++ version in their mangled names.
	libcxx='^__(ZZ?NK?|ZT[VIS]N)St3__1'
	for library in release built; do
		if [ "$library" = release ]; then dylib="$release/libNativeWrapper.dylib"; else dylib="$build/libNativeWrapper.dylib"; fi
		nm -gUj "$dylib" | sort >"$build/$library-symbols.txt"
		grep -vE "$libcxx" "$build/$library-symbols.txt" >"$build/$library-abi.txt" || true
		otool -L "$dylib" | tail -n +2 >"$build/$library-libs.txt"
		echo "$library: $(stat -f %z "$dylib") bytes, $(wc -l <"$build/$library-symbols.txt" | tr -d ' ') exported symbols" \
			"($(wc -l <"$build/$library-abi.txt" | tr -d ' ') outside libc++ instantiations)," \
			"$(otool -l "$dylib" | awk '/LC_BUILD_VERSION/ { found = 1 } found && $1 == "sdk" { print "SDK " $2; exit }')"
	done
	echo "linked libraries (release < > built):"
	diff "$build/release-libs.txt" "$build/built-libs.txt" || true
	if ! diff "$build/release-abi.txt" "$build/built-abi.txt"; then
		echo "the stock build exports different symbols from the release library" >&2
		exit 1
	fi
	echo "the stock build exports the release library's symbols outside libc++ instantiations"
	exit 0
fi

xcrun --sdk macosx clang++ -std=c++20 -o "$build/file-drop-test" "$native/shared/file_drop_test.cpp"
"$build/file-drop-test"
xcrun --sdk macosx clang++ -std=c++20 -fobjc-arc "-I$native" -framework Cocoa \
	-o "$build/file-drop-mac-test" "$native/macos/file_drop_mac.test.mm"
"$build/file-drop-mac-test"

rm -rf "$out"
cp -a "$release" "$out"
install -m 0755 "$build/libNativeWrapper.dylib" "$out/libNativeWrapper.dylib"
git -C "$src" diff --cached --name-only -- package/src/sdks package/src/shared | while read -r file; do
	cp "$src/$file" "$out/api/${file#package/src/}"
done
echo "HUTCH_ELECTROBUN_DEVKIT_ROOT=$out"

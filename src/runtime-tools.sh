# Invoked by the Android launcher inside Ubuntu, with fixed arguments from APK assets.
# First pass reports only missing payloads (41, 42, 43). The second installs them.
set -eu
umask 077
base=$1
links=$2
version=$3
host_sha=$4
py_version=$5
py_sha=$6
host_file=$7
py_file=$8
bin="$base/bin"
host="$bin/codex-code-mode-host"
py="$base/python-$py_version"

matches() {
    local result
    result=$(sha256sum -- "$1") && [[ ${result%% *} == "$2" ]]
}

current=$("$bin/codex" --version) || exit 10
# Never replace the companion of a manually upgraded CLI.
[[ $current == "codex-cli $version" ]] || exit 20
[[ ! -L $host && ( ! -e $host || -f $host ) ]] || exit 11
missing=0
if [[ ! -f $host ]] || ! matches "$host" "$host_sha"; then
    missing=1
fi
if ! command -v python3 >/dev/null && [[ ! -x $py/bin/python3 ]]; then
    missing=$((missing + 2))
fi
if (( missing )) && [[ -z $host_file && -z $py_file ]]; then
    exit $((40 + missing))
fi
if (( missing & 1 )); then
    matches "$host_file" "$host_sha" || exit 12
    chmod 700 "$host_file" && mv -fT -- "$host_file" "$host" || exit 12
fi
[[ -x $host ]] || chmod 700 "$host" || exit 12
"$host" --help >/dev/null || exit 13

if (( missing & 2 )); then
    [[ ! -e $py && ! -L $py ]] && matches "$py_file" "$py_sha" || exit 14
    stage=$(mktemp -d "$base/.python-XXXXXXXX") || exit 14
    trap 'rm -rf -- "$stage"' EXIT
    tar --no-same-owner -xzf "$py_file" -C "$stage" || exit 14
    "$stage/python/bin/python3" -IB -c 'import pathlib, ssl, sqlite3' || exit 15
    mv -T -- "$stage/python" "$py" || exit 14
fi
# Login shells reset PATH to include /usr/local/bin. Leave user installations intact.
if [[ -x $py/bin/python3 ]]; then
    mkdir -p "$links" || exit 16
    for cmd in python3 python pip3 pip; do
        if ! command -v "$cmd" >/dev/null && [[ ! -e $links/$cmd && ! -L $links/$cmd ]]; then
            ln -s "$py/bin/$cmd" "$links/$cmd" || exit 16
        fi
    done
fi
python3 -IB -c 'import pathlib, tempfile' || exit 15
exit 0

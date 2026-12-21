# Run a TeeWare room

[Project home](../README.md) · **English** · [简体中文](quickstart.zh-CN.md)

## Linux

Use a fresh checkout of [TeeWare at 9ad12dc](https://github.com/headshot2017/teeware-mod/tree/9ad12dcb34edb83fbbb850708595e323a18631f1), including its original `maps/WarioWare.map`. The controller checks the map before starting. You also need Bash, GCC/G++, GNU patch, Python 3, [bam 0.4.0](https://github.com/teeworlds/bam/tree/4bffc62aa4bb184dfcd338d15d63903e561dcbed) and Node.js 24. Build bam with `sh make_unix.sh` in its own source folder. The room controller uses Node built-ins.

From this repository's root, set the two absolute paths below. The build and room each get a separate temporary directory.

```bash
set -euo pipefail
kit="$PWD"
src="/absolute/path/to/teeware-mod"
export BAM="/absolute/path/to/bam"
server=$(bash "$kit/server/companions/build.sh" "$src" | tail -n 1)
test -x "$server"
room=$(mktemp -d)
mkdir "$room/maps"
cp "$src/maps/WarioWare.map" "$room/maps/"
cp "$kit/server/companions/local.cfg" "$room/autoexec_server.cfg"
echo 'add_path $CURRENTDIR' > "$room/storage.cfg"
cd "$room"
node "$kit/server/companions/run.cjs" "$server" 5
```

Connect to `127.0.0.1:8313` in DDNet. Look for a `ready` event and a `room` event when you join. Change the final argument to set a total of 2–6 participants. With the default five seats, the first player should see four bots. Switch to spectator mode or leave and check that the room returns to idle. Stop with Ctrl+C. The sample binds to loopback with registration off. Keep diagnostic and test options out of public rooms.

## Startup checks

Set `sv_max_clients` to 58 or less. Starting the game binary directly without `TEEWARE_COMPANIONS` leaves the bots disabled. Check the `ready` event for map, seat or pipe issues even if the process is running.

## Windows build notes

Use a separate copy of the upstream sources. Follow the [build script](../server/companions/build.sh) to replace files and apply patches in order, including both `room_companions.cpp` and `room_companions.h` in `src/game/server/`. From the room directory containing the map and configuration, run `node <kit>/server/companions/run.cjs <server>/TeeWare.exe 5` using absolute paths.

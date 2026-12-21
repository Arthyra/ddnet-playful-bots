# 运行 TeeWare 房间

[项目首页](../README.zh-CN.md) · [English](quickstart.md) · **简体中文**

## Linux

准备 Bash、GCC/G++、GNU patch、Python 3、Node.js 24 和下面两份源码。房间控制器只用 Node 内置模块。

1. 取 [TeeWare 的固定版本](https://github.com/headshot2017/teeware-mod/tree/9ad12dcb34edb83fbbb850708595e323a18631f1)，保留其中的 `maps/WarioWare.map`。控制器启动时会校验这张地图。
2. 取 [bam 0.4.0](https://github.com/teeworlds/bam/tree/4bffc62aa4bb184dfcd338d15d63903e561dcbed)，在它的目录中运行 `sh make_unix.sh`。
3. 回到本仓库根目录，改好 `src` 和 `BAM` 两个绝对路径后运行下面这段。脚本会分别创建构建目录和房间目录，保留原始源码。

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

看到 `ready` 后，用 DDNet 加入 `127.0.0.1:8313`。最后一个参数是**目标总人数**，可选 2 到 6。示例只在本机监听，关闭了公网注册。默认 5 人房中，第一名玩家加入后应看到四个 bot。切到旁观或退出后，检查房间能否恢复空闲。按 Ctrl+C 结束。请勿在公开房间启用诊断或测试选项。

## 启动检查

网络名额 `sv_max_clients` 必须不大于 58。直接启动游戏二进制时不传 `TEEWARE_COMPANIONS`，不会启用陪玩。地图 CRC、座位条件或管道不满足时，检查启动后的 `ready` 记录，不要只检查进程是否存在。

## Windows 构建提示

Windows 可用相同的 Node 入口。按 [构建脚本](../server/companions/build.sh) 的次序在独立源码副本中替换文件、打补丁并把 `room_companions.cpp` 和 `.h` 复制到 `src/game/server/` 参与编译。进入含有地图和配置的实例目录，把程序的绝对路径传给 `node <kit>/server/companions/run.cjs <server>/TeeWare.exe 5`。

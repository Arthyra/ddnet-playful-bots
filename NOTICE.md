# Source and license notes · 来源与许可

**ddnet-playful-bots** is an independent modification for self-hosted TeeWare rooms. The project has no official affiliation with DDNet, Teeworlds or TeeWare.

The [zlib License](LICENSE) covers the original code in this project. Upstream code and game assets retain their respective licenses. The [Fair Play statement](README.md#fair-play) expresses our community values and adds no license restrictions.

本项目的原创代码采用 [zlib 许可](LICENSE)。上游代码和游戏素材保留各自的许可。[公平游戏声明](README.zh-CN.md#公平游戏)表达项目立场，不增加许可限制。

## Gameplay footage · 实机画面

The [README GIF](docs/assets/teeware.gif) combines two playtests on TeeWare’s original WarioWare map. The demos were replayed in [DDNet](https://ddnet.org/) 19.3 with player names, chat and the HUD hidden. See the [TeeWare](third_party/bot-policies/teeware/license.txt) and [DDNet](third_party/ddnet/license.txt) notices for game asset credits and terms.

[实机演示](docs/assets/teeware.gif)剪自两场使用 TeeWare 原版 WarioWare 地图的对局。回放时使用 DDNet 19.3，隐藏了昵称、聊天和游戏界面信息。

## Server changes

The files and patches in [server](server/) modify [TeeWare by Headshotnoby](https://github.com/headshot2017/teeware-mod/tree/9ad12dcb34edb83fbbb850708595e323a18631f1), itself derived from Teeworlds, DDRace and DDNet. The changes add in-world seats, an input pipe, round and score handling, practice-room controls and aggregate measurements. The native server and map are built or obtained separately.

- [TeeWare source notice](third_party/bot-policies/teeware/license.txt)
- [DDNet source notice](third_party/ddnet/license.txt)

## Movement and behavior

The local controller uses rules for the supported TeeWare map. The community work that informed the project includes [DDNetPP hook handling](https://github.com/DDNetPP/DDNetPP/blob/master/src/game/server/entities/dummy/chillblock5_blocker.cpp) and [survival behavior](https://github.com/DDNetPP/DDNetPP/blob/master/src/game/server/entities/dummy/survival.cpp).

Earlier movement experiments drew on [TeeWare FakeTee, LordSk's zombie mod and F-DDrace](third_party/bot-policies/provenance.json) and [nheir's Teeworlds bot engine](https://github.com/nheir/teeworlds/tree/48376914d4f7fc292c27fbf9176426143736e450). The general client navigator and its source excerpts are excluded from this server distribution. Original credits and license notices are retained for reference.

- [Zombie Survival](third_party/bot-policies/zombie-survival/license.txt)
- [F-DDrace](third_party/bot-policies/ddrace-recovery/license.txt)
- [nheir's bot engine](third_party/rand-bot/license.txt)

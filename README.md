# ddnet-playful-bots

**English** · [简体中文](README.zh-CN.md)

![One player and four bots trade hooks, exchange hearts, juggle the cow and escape rising acid in TeeWare](docs/assets/teeware.gif)

Server-side bots for self-hosted TeeWare rooms. With the default five seats, a solo player joining from DDNet gets four opponents. Bots make room for new players between minigames and leave when the last player disconnects.

**Compatibility** · Linux server, Node.js 24 and the original `maps/WarioWare.map` from [TeeWare 9ad12dc](https://github.com/headshot2017/teeware-mod/tree/9ad12dcb34edb83fbbb850708595e323a18631f1). The controller checks the map contents at startup. Other maps with the same filename may be incompatible.

## Bot behavior

The controller uses game prompts, terrain and recent interactions to choose actions. A bot you hooked in one round may come back for a rematch in the next. TeeWare awards the points. The bots choose their moves independently of the standings.

| Bot | Playing style |
| --- | --- |
| Mochi | Holds a hook longer and jumps after the cow for a second swing. |
| Rex | Closes in with the hammer and tries to pull opponents off ledges. |
| Echo | Responds to gestures, mirrors jumps and sometimes apologizes after a scuffle. |
| Nova | Jumps between platforms and lets go early to dodge danger. |
| Potato | Reacts more slowly and occasionally misses a cue. |

The five bots rotate through the available seats. Each bot uses normal in-game inputs and stays out of public player counts and votes. No external model or remote-console password is required.

## Player interactions

- A heart or apology pauses optional attacks for up to 35 seconds. A fresh attack can restart the exchange. A sleeping face asks for a shorter break.
- After a correct answer or grenade jump, a nearby scorer may start a game of tag with a single extra hook.
- In rising acid, a bot may pull you sideways mid-jump. An early exclamation mark asks for a lift if there is a clear path.
- A question mark during the cow hunt asks for directions. A bot that has seen the cow can return to guide you.
- In BlockFight, a devil face challenges a bot and a sleeping face asks for a break. Wait for a reply to confirm the gesture.

## Room moderation

With the [local configuration](server/companions/local.cfg), the [idle and advertising rules](server/companions/moderation.md) stay in effect even after all bots have given up their seats. Players receive a private warning after 20 playable seconds without movement and are kicked at 30. Moving the cursor alone does not reset the timer. Spectators and authenticated admins are exempt from idle checks.

A public or team message matching the known obfuscated ad pattern is suppressed and the sender is kicked. Neither kick bans the address. The optional `ww_blocked_clan` setting rejects one exact clan tag at entry or on profile change. The default empty string disables this filter. Different players can share a tag.

## Tests and diagnostics

Run the tests from the repository root with Node.js 24. The tests require no server, map or npm packages.

```sh
node --test tests/teeware-companions.cjs
```

For paired runs in an unregistered test room, enable the last three commented settings in the local configuration before copying it. IDs 11 and 14 select rising acid and bomb rain. A positive seed resets the random sequence for each scripted minigame. In bomb rain, the server also rotates starting positions for up to six players. Collisions and timing can still vary.

Pipe a saved log into `node scripts/analyze-companions.cjs`. A `counter-hook` records an attempted response. A `counter-attached` records contact with the intended target. Neither proves that the hook caused a later death. Keep raw logs private and share only aggregates.

- `motion` separates the lobby from each minigame. The older `break` counter covers only the start of the results screen.
- `health` counts invitations, celebrations and replies after the server sends the icon.
- In the analyzer output, `hookFrames / trackedFrames` gives the fraction of samples with an active hook, including flight and retraction. `250 × aimTurns / trackedFrames` estimates turns over 45° per ten character-seconds at 25 Hz. Skip missing or zero denominators.

## Documentation and code

[Room setup guide](docs/quickstart.md)

| Area | Source |
| --- | --- |
| Personalities, hooks and gestures | [Social behavior](server/companions/social.cjs) |
| Routes and dodges | [Terrain decisions](server/companions/terrain.cjs) |
| Minigame objectives | [Policies](policy/microgame-policy.cjs) |
| Playtest metrics | [Log analyzer](scripts/analyze-companions.cjs) · [Room guide in Chinese](server/companions/README.md) |

## Fair Play

This project brings playful companions to TeeWare servers, encouraging interaction and bringing otherwise empty rooms to life.

Please use these bots only on servers you own or have permission to operate, and respect the rules of your community.

We oppose the use of this project or its techniques for client-side cheating, artificially inflating player counts, or any other activity that undermines fair play.

**We built this project to make the game more fun.**

## Scope and credits

This project is independently maintained. The [native server and Node.js controller](server/) communicate through an inherited pipe. Obtain the upstream sources, map and build tools separately. The project's original code is available under the [zlib License](LICENSE). See [NOTICE](NOTICE.md) for credits and upstream terms.

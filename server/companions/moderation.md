# Idle and advertising rules

[Room moderation](../../README.md#room-moderation) · **English** · [简体中文](README.md#挂机与广告)

These rules stay active while the companion system is running, even when human players occupy every seat. Kicks affect only the matching connection. They do not ban the IP address or disconnect other players who share it.

## Idle players

The server sends a private warning after **20 seconds** of inactivity and kicks the player at **30 seconds**. Only playable time counts. The timer pauses while the game is paused, the player is out of the round or the player has no character. It carries over across respawns and clears on disconnect. Voluntary spectators, authenticated admins and built-in game characters are exempt.

Pressing a direction, jump or hook resets the timer. Holding a direction keeps resetting it while the character moves that way. Holding against a wall, moving the cursor, chatting, sending emotes, being pushed or teleporting between rounds cannot keep a player active.

## Advertising

The server checks public and team chat for a known advertising pattern that uses invisible characters. On the first match, it drops the message before delivery and kicks the sender. The filter skips slash commands, including whispers. Ordinary mentions do not trigger it. Other ad formats may get through.

## Optional clan filter

Set `ww_blocked_clan` in the [server configuration](local.cfg) to block one clan tag. Leave it empty to disable the filter. The server checks the full tag before entry and again on profile changes. It ignores surrounding whitespace in the player's tag and ASCII letter case. Players can change tags, and unrelated players may share one.

## Moderation counts

Pass the native server log to the [log analyzer](../../scripts/analyze-companions.cjs). Keeping only lines prefixed with `[companions]` drops the moderation events. The analyzer counts events per connection, so a returning player can count again.

| Counter | Event |
| --- | --- |
| `moderation.promotionsBlocked` | Promotional messages suppressed |
| `moderation.adKicks` | Advertising kicks |
| `moderation.idleKicks` | Idle kicks |
| `moderation.clanRejections` | Clan tag rejections |

The filter logs `promotion suppressed (kick)` without the message text. Idle kicks appear as `idle kick`.

## Local checks

Use an unregistered local room only. Schedule consecutive arithmetic rounds so players can move throughout the test.

1. Leave one client idle, move only the cursor on a second, and jump once on a third after the warning. The first two should be kicked after about 30 playable seconds. The jump should give the third client another 30 seconds.
2. Keep another player moving on the same machine. That player should stay connected.
3. Test public and team chat with separate clients. The plain message `ddnet - @friend` should arrive. Inserting U+200B or U+2060 before the hyphen should suppress the first message and kick its sender.

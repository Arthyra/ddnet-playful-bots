// WarioWare mod by Headshotnoby

#include <cstdlib>
#include <engine/server.h>
#include <engine/shared/config.h>
#include <game/mapitems.h>
#include <game/server/entities/character.h>
#include <game/server/entities/projectile.h>
#include <game/server/player.h>
#include <game/server/gamecontext.h>
#include "WarioWare.h"
#include "gamemode.h"

// microgames
#include "microgames/kamikaze.h"
#include "microgames/math.h"
#include "microgames/hitenemy.h"
#include "microgames/dontmove.h"
#include "microgames/grenadejump.h"
#include "microgames/simon.h"
#include "microgames/gettoend.h"
#include "microgames/blockfight.h"
#include "microgames/train.h"
#include "microgames/superjump.h"
#include "microgames/parachute.h"
#include "microgames/flood.h"
#include "microgames/target.h"
#include "microgames/tilecolors.h"
#include "microgames/bombrain.h"
#include "microgames/cow.h"
#include "microgames/luckydoor.h"
#include "microgames/reachendnade1.h"
#include "microgames/reachendnade2.h"
#include "microgames/piggyback.h"

// bosses
#include "microgames/passball.h"
#include "microgames/ninjasurvival.h"


CGameControllerWarioWare::CGameControllerWarioWare(class CGameContext *pGameServer) :
		IGameController(pGameServer), m_Teams(pGameServer)
{
	m_pGameType = "TeeWare";
	m_diagFile = 0;
	m_TestEmoteTick = -1;
	m_PrivateAnswers = g_Config.m_WwTestPrivateAnswers and not g_Config.m_SvRegister;
	if (g_Config.m_WwDiagFile[0] and not g_Config.m_SvRegister)
	{
		m_diagFile = fopen(g_Config.m_WwDiagFile, "a");
	}
	InitTeleporter();

	srand(time(0));
	m_microgame = -1;
	for (int i=0; i<5; i++) m_last_microgame[i] = -1;

	// add all microgames here
	m_microgames.push_back(new MGKamikaze(pGameServer, this));
	m_microgames.push_back(new MGMath(pGameServer, this));
	m_microgames.push_back(new MGHitEnemy(pGameServer, this));
	m_microgames.push_back(new MGDontMove(pGameServer, this));
	m_microgames.push_back(new MGGrenadeJump(pGameServer, this));
	m_microgames.push_back(new MGSimon(pGameServer, this));
	m_microgames.push_back(new MGGetToEnd(pGameServer, this));
	m_microgames.push_back(new MGBlockFight(pGameServer, this));
	m_microgames.push_back(new MGTrain(pGameServer, this));
	m_microgames.push_back(new MGSuperJump(pGameServer, this));
	m_microgames.push_back(new MGParachute(pGameServer, this));
	m_microgames.push_back(new MGFlood(pGameServer, this));
	m_microgames.push_back(new MGTarget(pGameServer, this));
	m_microgames.push_back(new MGTileColors(pGameServer, this));
	m_microgames.push_back(new MGBombRain(pGameServer, this));
	m_microgames.push_back(new MGHitCow(pGameServer, this));
	m_microgames.push_back(new MGPassBall(pGameServer, this));
	m_microgames.push_back(new MGLuckyDoor(pGameServer, this));
	m_microgames.push_back(new MGNinjaSurvival(pGameServer, this));
	m_microgames.push_back(new MGReachEndNade1(pGameServer, this));
	m_microgames.push_back(new MGReachEndNade2(pGameServer, this));
	m_microgames.push_back(new MGPiggyback(pGameServer, this));

	// Test-only selection, parsed once. An invalid list never applies a
	// partial prefix and never indexes outside the registered games.
	const char *p = g_Config.m_SvRegister ? "" : g_Config.m_WwTestRounds;
	while (*p)
	{
		char *end;
		long id = std::strtol(p, &end, 10);
		if (*p < '0' or *p > '9' or id < 0 or id >= (long)m_microgames.size() or (*end and (*end != ',' or not end[1])))
		{
			m_TestRounds.clear();
			dbg_msg("TeeWare", "Ignoring invalid ww_test_rounds");
			break;
		}
		m_TestRounds.push_back((int)id);
		p = *end ? end + 1 : end;
	}
}

CGameControllerWarioWare::~CGameControllerWarioWare()
{
	if (m_diagFile) fclose(m_diagFile);

	while (not m_microgames.empty())
	{
		delete m_microgames.back();
		m_microgames.pop_back();
	}
	m_microgames.clear();
}

void CGameControllerWarioWare::StartRound()
{
	int online = 0;
	for (int i=0; i<MAX_CLIENTS-1; i++)
	{
		if (not GameServer()->m_apPlayers[i]) continue;
		GameServer()->m_apPlayers[i]->m_Score = 0;
		if (GameServer()->m_apPlayers[i]->IsVoluntarySpectator()) continue;
		else if (GameServer()->m_apPlayers[i]->GetTeam() == TEAM_SPECTATORS)
			GameServer()->m_apPlayers[i]->SetTeam(0, false);

		++online;
	}

	m_state = (online < 2) ? WW_WAITING : WW_INGAME;
	m_warioState = WW_JINGLING;
	m_round = 0;
	m_speedUp = false;
	finalWinners.clear();

	if (m_state == WW_WAITING)
	{
		GameServer()->SendBroadcast("Waiting for players...", -1);
		int songs1[2] = {g_Config.m_WwSndWaiting1_Offset, g_Config.m_WwSndWaiting2_Offset};
		int songs2[2] = {g_Config.m_WwSndWaiting1_Length, g_Config.m_WwSndWaiting2_Length};
		int ind = rand() % 2;
		setPlayerTimers(songs1[ind], songs2[ind]);
	}
	else
	{
		GameServer()->SendBroadcast("", -1);
		setPlayerTimers(g_Config.m_WwSndJingle_Offset, g_Config.m_WwSndJingle_Length);
	}
}

void CGameControllerWarioWare::setPlayerTimers(float offset, float length)
{
	for (int i=0; i<MAX_CLIENTS; i++)
	{
		if (not GameServer()->m_apPlayers[i]) continue;
		CCharacter *Char = GameServer()->m_apPlayers[i]->GetCharacter();

		if (Char)
			Char->setTimer(offset-60);
		else
			GameServer()->m_apPlayers[i]->SetSpawnTimer(offset-60);
	}

	setTimer(offset-60);
	warioTimeLength = offset+length;
}

void CGameControllerWarioWare::teleportPlayer(int client, int tele_id)
{
	CCharacter *Char = GameServer()->GetPlayerChar(client);

	if (not Char) return;

	const std::vector<vec2> &Exits = m_TeleOuts[tele_id-1];
	if (Exits.empty())
	{
		printf("not num???\n");
		return;
	}

	// BlockFight teleports players in client order. A shared exit can
	// launch a player into the ceiling before anyone has pressed a key.
	std::vector<vec2> Free;
	if (tele_id == 2 and m_microgame == 7 and not g_Config.m_SvRegister and
		str_comp(g_Config.m_SvMap, "WarioWare") == 0)
	{
		for (const vec2 &Pos : Exits)
		{
			bool Occupied = false;
			for (int i = 0; i < client; ++i)
			{
				CCharacter *Other = GameServer()->GetPlayerChar(i);
				if (Other and distance(Other->m_Pos, Pos) < CCharacter::ms_PhysSize * 1.25f)
				{
					Occupied = true;
					break;
				}
			}
			if (not Occupied) Free.push_back(Pos);
		}
	}
	const std::vector<vec2> &Choices = Free.empty() ? Exits : Free;
	vec2 outPos = Choices[rand() % Choices.size()];
	Char->m_Pos = Char->Core()->m_Pos = Char->m_PrevPos = outPos;

	Char->Core()->m_HookedPlayer = -1;
	Char->Core()->m_HookState = HOOK_RETRACTED;
	Char->Core()->m_TriggeredEvents |= COREEVENT_HOOK_RETRACT;
	GameServer()->m_World.ReleaseHooked(client);
	Char->Core()->m_Vel = vec2(0,0);
	Char->Core()->m_HookPos = Char->Core()->m_Pos;
}

void CGameControllerWarioWare::teleportPlayerToSpawn(int client)
{
	CPlayer *Player = GameServer()->m_apPlayers[client];
	CCharacter *Char = (Player) ? Player->GetCharacter() : 0;
	if (not Char) return;

	vec2 SpawnPos;
	if(CanSpawn(Player->GetTeam(), &SpawnPos))
	{
		Char->Core()->m_HookedPlayer = -1;
		Char->Core()->m_HookState = HOOK_RETRACTED;
		Char->Core()->m_TriggeredEvents |= COREEVENT_HOOK_RETRACT;
		Char->m_Pos = Char->Core()->m_Pos = Char->m_PrevPos = SpawnPos;
		GameServer()->m_World.ReleaseHooked(client);
		Char->Core()->m_Vel = vec2(0,0);
		Char->Core()->m_HookPos = Char->Core()->m_Pos;
	}
}

void CGameControllerWarioWare::nextWarioState()
{
	char aBuf[128];

	switch(m_warioState)
	{
		case WW_JINGLING:
			rollMicroGame();
			m_warioState = WW_MICROGAME;
			break;

		case WW_MICROGAME: // microgame finished
			m_round++;

			onMicroGameEnd();
			if (not m_speedUp)
				setPlayerTimers(g_Config.m_WwSndLose_Offset, g_Config.m_WwSndLose_Length);
			else
				setPlayerTimers(g_Config.m_WwSndLoseFast_Offset, g_Config.m_WwSndLoseFast_Length);

			for (int i=0; i<MAX_CLIENTS-1; i++)
			{
				if (not GameServer()->m_apPlayers[i] or GameServer()->m_apPlayers[i]->IsVoluntarySpectator()) continue;

				GameServer()->SendBroadcast((g_Complete[i]) ? "You win!" : "You failed...", i);
				CCharacter *Char = GameServer()->GetPlayerChar(i);

				if (g_Complete[i])
				{
					GameServer()->m_apPlayers[i]->m_Score += (m_round == g_Config.m_WwMaxRounds) ? 5 : 1;
					if (Char) Char->setTimer((not m_speedUp) ? g_Config.m_WwSndWin_Offset : g_Config.m_WwSndWinFast_Offset);
					else GameServer()->m_apPlayers[i]->SetSpawnTimer((not m_speedUp) ? g_Config.m_WwSndWin_Offset : g_Config.m_WwSndWinFast_Offset);
				}
			}
			if (m_diagFile)
			{
				char aBuf[1280];
				str_format(aBuf, sizeof(aBuf), "{\"tick\":%d,\"event\":\"microgame_end\",\"round\":%d,\"microgame\":\"%s\",\"complete\":[",
					Server()->Tick(), m_round, m_microgames[m_microgame]->m_microgameName);
				int first = 1;
				for (int i = 0; i < MAX_CLIENTS-1; i++)
				{
					if (not GameServer()->m_apPlayers[i] or GameServer()->m_apPlayers[i]->IsVoluntarySpectator()) continue;
					char one[48];
					str_format(one, sizeof(one), "%s{\"cid\":%d,\"win\":%s}", first?"":",", i, g_Complete[i]?"true":"false");
					str_append(aBuf, one, sizeof(aBuf));
					first = 0;
				}
				str_append(aBuf, "]}", sizeof(aBuf));
				fwrite(aBuf, 1, str_length(aBuf), m_diagFile);
				fputc('\n', m_diagFile);
				fflush(m_diagFile);
			}
			m_warioState = WW_WINLOSE;
			break;

		case WW_WINLOSE: // finished showing win/lose text
			if (m_round+1 == g_Config.m_WwMaxRounds/2) // speedup
			{
				GameServer()->SendBroadcast("Speed up!", -1);
				setPlayerTimers(g_Config.m_WwSndSpeedUp_Offset, g_Config.m_WwSndSpeedUp_Length);
				m_warioState = WW_SPEEDUP;
				m_speedUp = true;
				break;
			}
			else if (m_round+1 == g_Config.m_WwMaxRounds) // boss
			{
				GameServer()->SendBroadcast("   Boss time!\nWorth 5 points", -1);
				setPlayerTimers(g_Config.m_WwSndBoss_Offset, g_Config.m_WwSndBoss_Length);
				m_warioState = WW_BOSSWARN;
				m_speedUp = false;
				break;
			}
			else if (m_round+1 > g_Config.m_WwMaxRounds)
			{
				doGameOver();
				break;
			}
			// go to jingle
		case WW_SPEEDUP:
		case WW_BOSSWARN:
			str_format(aBuf, sizeof(aBuf), "Round %d", m_round+1);
			GameServer()->SendBroadcast(aBuf, -1); // clear win/lose message

			if (not m_speedUp)
				setPlayerTimers(g_Config.m_WwSndJingle_Offset, g_Config.m_WwSndJingle_Length);
			else
				setPlayerTimers(g_Config.m_WwSndJingleFast_Offset, g_Config.m_WwSndJingleFast_Length);

			m_warioState = WW_JINGLING;
			break;

		case WW_GAMEOVER:
			for (int i=0; i<MAX_CLIENTS; i++)
				if (GameServer()->m_apPlayers[i]) GameServer()->m_apPlayers[i]->m_Score = 0;

			IGameController::StartRound();
			GameServer()->SendBroadcast("", -1);
			break;
	}
}

void CGameControllerWarioWare::onMicroGameEnd()
{
	m_microgames[m_microgame]->End();
	for (int i=0; i<MAX_CLIENTS-1; i++)
	{
		CPlayer *Player = GameServer()->m_apPlayers[i];
		CCharacter *Char = GameServer()->GetPlayerChar(i);

		if (Player and Player->IsOut())
		{
			Player->SetTeam(0, false);
			if (not Char) Player->Respawn();
		}

		if (not Char) continue;

		Char->SetHookOthers(true);
		Char->SetHitOthers(true);
		Char->SetCollideOthers(true);
		Char->SetSuperJump(false);
	}
}

// Test-instance diagnostics: one JSON line per event. Read-only observation;
// never changes gameplay, physics or outcomes.
void CGameControllerWarioWare::diagEvent(const char* event, const char* jsonFields)
{
	if (not m_diagFile) return;
	char aBuf[1024];
	str_format(aBuf, sizeof(aBuf), "{\"tick\":%d,\"event\":\"%s\"%s}\n", Server()->Tick(), event, jsonFields);
	fwrite(aBuf, 1, str_length(aBuf), m_diagFile);
	fflush(m_diagFile);
}

void CGameControllerWarioWare::positionsDiag()
{
	if (not m_diagFile) return;
	char aBuf[288 * MAX_CLIENTS + 48 * 64 + 128];
	int n = 0;
	aBuf[0] = 0;
	str_format(aBuf, sizeof(aBuf), "{\"tick\":%d,\"ms\":%lld,\"event\":\"positions\",\"players\":[", Server()->Tick(), (long long)(time_get() / (time_freq() / 1000)));
	for (int i = 0; i < MAX_CLIENTS; i++)
	{
		CCharacter *Char = GameServer()->GetPlayerChar(i);
		if (not Char) continue;
		char one[288];
		str_format(one, sizeof(one), "%s{\"cid\":%d,\"w\":%d,\"dir\":%d,\"jump\":%d,\"hook\":%d,\"fire\":%d,\"tx\":%d,\"ty\":%d,\"x\":%d,\"y\":%d,\"vx\":%d,\"vy\":%d,\"hooked\":%d,\"hookState\":%d,\"freeze\":%d,\"lastEmote\":%d}",
			n ? "," : "", i, (int)Char->GetCore().m_ActiveWeapon,
			Char->GetInput()->m_Direction, Char->GetInput()->m_Jump, Char->GetInput()->m_Hook, Char->GetInput()->m_Fire & 1,
			Char->GetInput()->m_TargetX, Char->GetInput()->m_TargetY, (int)Char->m_Pos.x, (int)Char->m_Pos.y,
			(int)(Char->Core()->m_Vel.x*50), (int)(Char->Core()->m_Vel.y*50), Char->Core()->m_HookedPlayer, Char->Core()->m_HookState, Char->m_FreezeTime, GameServer()->m_apPlayers[i]->m_LastEmote);
		str_append(aBuf, one, sizeof(aBuf));
		n++;
	}
	// Sparse ground truth for the same projectile positions exported by the
	// normal snapshot. No destination or hidden state goes to the client.
	const bool Shotguns = m_microgame == 6;
	if (Server()->Tick() % 4 == 0 and (Shotguns or m_microgame == 14 or m_microgame == 16 or m_microgame == 19 or m_microgame == 20))
	{
		str_append(aBuf, Shotguns ? "],\"shotguns\":[" : "],\"grenades\":[", sizeof(aBuf));
		n = 0;
		CProjectile *p = (CProjectile *)GameServer()->m_World.FindFirst(CGameWorld::ENTTYPE_PROJECTILE);
		for (; p and n < 48; p = (CProjectile *)p->TypeNext())
		{
			CNetObj_Projectile Info;
			p->FillInfo(&Info);
			if (Info.m_Type != (Shotguns ? WEAPON_SHOTGUN : WEAPON_GRENADE)) continue;
			vec2 Pos = p->GetPos((Server()->Tick() - Info.m_StartTick) / (float)Server()->TickSpeed());
			char one[64];
			str_format(one, sizeof(one), "%s[%d,%d]", n ? "," : "", (int)Pos.x, (int)Pos.y);
			str_append(aBuf, one, sizeof(aBuf));
			n++;
		}
	}
	str_append(aBuf, "]}", sizeof(aBuf));
	fwrite(aBuf, 1, str_length(aBuf), m_diagFile);
	fputc('\n', m_diagFile);
	fflush(m_diagFile);
}

void CGameControllerWarioWare::rollMicroGame()
{
	const bool scripted = g_Config.m_WwForceMicrogame < 0 and not m_TestRounds.empty();
	if (scripted)
		m_microgame = m_TestRounds[m_round % m_TestRounds.size()];
	else if (g_Config.m_WwForceMicrogame < 0)
	{
		if (m_round+1 < g_Config.m_WwMaxRounds)
		{
			do m_microgame = rand() % m_microgames.size();
			while (((m_microgame == m_last_microgame[0] or
					 m_microgame == m_last_microgame[1] or
					 m_microgame == m_last_microgame[2] or
					 m_microgame == m_last_microgame[3] or
					 m_microgame == m_last_microgame[4]) and m_microgames.size() > 5) or m_microgames[m_microgame]->m_boss);
		}
		else
		{
			do m_microgame = rand() % m_microgames.size();
			while (not m_microgames[m_microgame]->m_boss);
		}

		for (int i=4; i>=1; i--)
			m_last_microgame[i] = m_last_microgame[i-1];
		m_last_microgame[0] = m_microgame;
	}
	else
		m_microgame = g_Config.m_WwForceMicrogame;

	{
		char aBuf[128];
		str_format(aBuf, sizeof(aBuf), ",\"round\":%d,\"microgame\":\"%s\",\"forced\":%s,\"scripted\":%s",
			m_round+1, m_microgames[m_microgame]->m_microgameName,
			g_Config.m_WwForceMicrogame >= 0 or scripted ? "true" : "false", scripted ? "true" : "false");
		diagEvent("microgame_start", aBuf);
	}

	int online = 0;
	for (int i=0; i<MAX_CLIENTS-1; i++)
	{
		if (not GameServer()->m_apPlayers[i] or GameServer()->m_apPlayers[i]->IsVoluntarySpectator()) continue;
		g_Complete[i] = false;
		++online;
	}

	char aBuf[128];
	const bool PrivateQuiz = m_microgame == 1 and m_diagFile and m_PrivateAnswers and not g_Config.m_SvRegister;
	str_format(aBuf, sizeof(aBuf), "round %d: '%s'%s", m_round+1, m_microgames[m_microgame]->m_microgameName,
		PrivateQuiz ? " private-answers" : "");
	GameServer()->Console()->Print(IConsole::OUTPUT_LEVEL_DEBUG, "TeeWare", aBuf);
	// Keep paired lab starts independent of deaths and respawns in
	// earlier rounds. Never seed from test settings on a registered room.
	if (scripted and not g_Config.m_SvRegister and g_Config.m_WwTestSeed > 0)
	{
		const unsigned Seed = (unsigned)g_Config.m_WwTestSeed + (unsigned)m_round * 17713u;
		srand(Seed);
		// Bomb rain uses the previous round's lobby positions. Rotate
		// the same six real starting spots for a paired comparison.
		if (m_microgame == 14 and online <= 6 and str_comp(g_Config.m_SvMap, "WarioWare") == 0)
		{
			const vec2 aSpots[] = {vec2(432, 6289), vec2(528, 5841), vec2(816, 6289),
				vec2(1104, 5841), vec2(1200, 6097), vec2(816, 6097)};
			unsigned Start = (Seed / 2) % 6;
			for (int i = 0; i < MAX_CLIENTS-1; ++i)
			{
				CCharacter *pChar = GameServer()->GetPlayerChar(i);
				if (not pChar) continue;
				GameServer()->m_World.ReleaseHooked(i);
				pChar->Core()->m_HookedPlayer = -1;
				pChar->Core()->m_HookState = HOOK_RETRACTED;
				pChar->Core()->m_Vel = vec2(0,0);
				pChar->Core()->m_Jumped = 0;
				pChar->m_Pos = pChar->m_PrevPos = pChar->Core()->m_Pos = pChar->Core()->m_HookPos = aSpots[Start++ % 6];
			}
		}
	}
	m_microgames[m_microgame]->Start();

	// The normal BlockFight teleport already reset velocity and hooks.
	// Two clients mirror every round. A three-client comparison keeps
	// each start for two rounds before rotating all roles and reflecting.
	const bool trio = g_Config.m_WwTestDuel == 2;
	const int seats = trio ? 3 : 2;
	if (g_Config.m_WwTestDuel and g_Config.m_WwForceMicrogame == 7 and
		m_diagFile and not g_Config.m_SvRegister and online == seats and
		str_comp(g_Config.m_SvMap, "WarioWare") == 0)
	{
		int ids[3], n = 0;
		for (int i = 0; i < MAX_CLIENTS-1 and n < seats; ++i)
			if (GameServer()->GetPlayerChar(i)) ids[n++] = i;
		if (n == seats)
		{
			// Floor top y=9280. Death walls at x=288 and x=1312.
			const int duels[][2] = {{770,830}, {352,412}, {412,352}, {400,660}};
			const int trios[][3] = {{740,800,860}, {380,440,625}, {608,800,992}, {370,495,555}};
			const int layout = trio ? m_round / 2 : m_round;
			const int scene = (layout / 2) % 4;
			const int mirror = layout % 2;
			int players[3];
			for (int slot = 0; slot < seats; ++slot)
			{
				players[slot] = ids[(slot + layout) % seats];
				CCharacter *pChar = GameServer()->GetPlayerChar(players[slot]);
				const int x = trio ? trios[scene][slot] : duels[scene][slot];
				const vec2 pos(mirror ? 1600 - x : x, 9265);
				pChar->m_Pos = pChar->m_PrevPos = pChar->Core()->m_Pos = pChar->Core()->m_HookPos = pos;
				// A respawn picks the gun, survivors can still hold the hammer.
				// Remove that carry-over only in an explicitly staged fight.
				if (pChar->GetWeaponGot(WEAPON_HAMMER))
					pChar->SetWeapon(WEAPON_HAMMER);
			}
			str_format(aBuf, sizeof(aBuf), ",\"scene\":%d,\"mirror\":%d,\"first\":%d,\"second\":%d",
				scene, mirror, players[0], players[1]);
			if (trio)
			{
				char aThird[24];
				str_format(aThird, sizeof(aThird), ",\"third\":%d", players[2]);
				str_append(aBuf, aThird, sizeof(aBuf));
			}
			diagEvent("test_duel", aBuf);
		}
	}
	m_TestEmoteTick = scripted and m_microgame == 3 ? Server()->Tick() + Server()->TickSpeed() : -1;
}

void CGameControllerWarioWare::doGameOver()
{
	int highest = 0;
	std::vector<CPlayer*> winners;

	setPlayerTimers(g_Config.m_WwSndFinalLose_Offset, g_Config.m_WwSndFinalLose_Length);

	for (int i=0; i<MAX_CLIENTS-1; i++)
	{
		if (GameServer()->m_apPlayers[i] and not GameServer()->m_apPlayers[i]->IsVoluntarySpectator())
		{
			CPlayer *Player = GameServer()->m_apPlayers[i];
			if (Player->m_Score > highest)
				highest = Player->m_Score;
		}
	}

	// again but get players with the same score.
	for (int i=0; i<MAX_CLIENTS-1; i++)
	{
		if (GameServer()->m_apPlayers[i] and not GameServer()->m_apPlayers[i]->IsVoluntarySpectator())
		{
			CPlayer *Player = GameServer()->m_apPlayers[i];
			if (Player->m_Score == highest)
				finalWinners.push_back(i);
		}
	}

	char aBuf[128];

	std::string winStr;
	for (unsigned i=0; i<finalWinners.size(); i++)
	{
		char name[128];

		str_format(name, sizeof(name), "%s'%s'%s",
			(finalWinners.size() > 1 and i == finalWinners.size()-1) ? "and " : "",
			Server()->ClientName(finalWinners[i]),
			(finalWinners.size() > 1 and i < finalWinners.size()-2) ? ", " : " "
		);

		winStr += name;

		CPlayer *Player = GameServer()->m_apPlayers[finalWinners[i]];
		if (Player->GetCharacter())
			Player->GetCharacter()->setTimer(g_Config.m_WwSndFinalWin_Offset);
		else
			Player->SetSpawnTimer(g_Config.m_WwSndFinalWin_Offset);
	}

	str_format(aBuf, sizeof(aBuf), "%s%s!", winStr.c_str(), (finalWinners.size() > 1) ? "win" : "wins");

	GameServer()->SendBroadcast(aBuf, -1);
	m_warioState = WW_GAMEOVER;
}

bool CGameControllerWarioWare::onChat(int client, const char *msg)
{
	// Privacy must outlive the question. In this opt-in lab, even a late
	// or incorrect numeric answer cannot fall through to ordinary chat.
	const int Len = str_length(msg);
	bool Private = m_PrivateAnswers and Len >= 1 and Len <= 3;
	for (int i = 0; Private and i < Len; i++)
		Private = msg[i] >= '0' and msg[i] <= '9';
	if (m_state == WW_WAITING or m_warioState != WW_MICROGAME or not GameServer()->m_apPlayers[client]->GetCharacter()) return Private;
	if (Private and m_microgame != 1) return true;

	// The original math handler is the only judge. Never log the text.
	const bool Accepted = m_microgames[m_microgame]->onChat(client, msg);
	if (Private and m_diagFile)
	{
		char aBuf[64];
		str_format(aBuf, sizeof(aBuf), ",\"cid\":%d,\"accepted\":%s", client, Accepted ? "true" : "false");
		diagEvent("quiz_input", aBuf);
	}
	return Accepted or Private;
}

void CGameControllerWarioWare::winMicroGame(int client)
{
	CCharacter *Char = GameServer()->GetPlayerChar(client);
	if (g_Complete[client] or not Char) return;

	g_Complete[client] = true;
	if (m_diagFile)
	{
		char aBuf[80];
		str_format(aBuf, sizeof(aBuf), ",\"cid\":%d,\"x\":%d,\"y\":%d", client, (int)Char->m_Pos.x, (int)Char->m_Pos.y);
		diagEvent("capture", aBuf);
	}
	GameServer()->CreateSound(Char->m_Pos, SOUND_HIT);
	GameServer()->CreateSoundGlobal(SOUND_CTF_CAPTURE, client);
	GameServer()->CreateDeath(Char->m_Pos, client);
}

void CGameControllerWarioWare::killPlayer(int client, int killer, int weapon)
{
	CCharacter *Char = GameServer()->GetPlayerChar(client);
	if (not Char) return;

	float timeLeft = getTimeLength() - getTimer();
	Char->Die(killer, weapon, timeLeft/1000.0f);
}

void CGameControllerWarioWare::killAndLoseMicroGame(int client, int killer, int weapon)
{
	killPlayer(client, killer, weapon);
	g_Complete[client] = false;
}

int CGameControllerWarioWare::OnCharacterDeath(class CCharacter *pVictim, class CPlayer *pKiller, int Weapon)
{
	if (m_diagFile)
	{
		char aBuf[160];
		str_format(aBuf, sizeof(aBuf), ",\"victim\":%d,\"killer\":%d,\"weapon\":%d,\"x\":%d,\"y\":%d",
			pVictim->GetPlayer()->GetCID(), pKiller?pKiller->GetCID():-1, Weapon,
			(int)pVictim->m_Pos.x, (int)pVictim->m_Pos.y);
		diagEvent("death", aBuf);
	}

	if (isInGame() and inMicroGame())
	{
		return m_microgames[m_microgame]->OnCharacterDeath(pVictim, pKiller, Weapon);
	}

	return 0;
}

void CGameControllerWarioWare::OnCharacterDamage(int Victim, int Killer, int Dmg, int Weapon)
{
	if (isInGame() and inMicroGame())
		m_microgames[m_microgame]->OnCharacterDamage(Victim, Killer, Dmg, Weapon);
}

void CGameControllerWarioWare::Tick()
{
	IGameController::Tick();
	if (getTimer() < 500) return;
	else if (getTimer() == 500) StartRound();
	if (m_diagFile and m_warioState == WW_MICROGAME) positionsDiag();
	const int Sender = g_Config.m_WwTestEmote;
	if (Server()->Tick() == m_TestEmoteTick and m_warioState == WW_MICROGAME and m_microgame == 3 and
		m_diagFile and not g_Config.m_SvRegister and Sender >= 0 and Sender < MAX_CLIENTS-1 and GameServer()->GetPlayerChar(Sender))
	{
		GameServer()->SendEmoticon(Sender, EMOTICON_HEARTS);
		char aBuf[64];
		str_format(aBuf, sizeof(aBuf), ",\"cid\":%d", Sender);
		diagEvent("test_emote", aBuf);
	}

	int online = 0;
	for (int i=0; i<MAX_CLIENTS-1; i++)
	{
		if (not Server()->ClientIngame(i) or GameServer()->m_apPlayers[i]->IsVoluntarySpectator()) continue;
		CPlayer *Player = GameServer()->m_apPlayers[i];
		CCharacter *Char = Player->GetCharacter();
		++online;
		if (not Char) continue;

		// locally (for each player)
		switch(m_state)
		{
			case WW_WAITING:
				{
					float first_song = g_Config.m_WwSndWaiting1_Offset + g_Config.m_WwSndWaiting1_Length;
					float offsettime = (Char->getTimer() < first_song+10) ? g_Config.m_WwSndWaiting1_Offset : g_Config.m_WwSndWaiting2_Offset;
					float lengthtime = (Char->getTimer() < first_song+10) ? g_Config.m_WwSndWaiting1_Length : g_Config.m_WwSndWaiting2_Length;

					if (Char->getTimer() >= offsettime + lengthtime)
					{
						Char->setTimer(offsettime-5);
					}
				}
				break;
		}
	}

	// globally (for everyone)
	switch(m_state)
	{
		case WW_WAITING:
			if (online < 2)
			{
				if (GameServer()->Server()->Tick() % 150 == 0) GameServer()->SendBroadcast("Waiting for players...", -1);
			}
			else
			{
				if (not m_Warmup) DoWarmup(5);
			}
			break;

		case WW_INGAME:
			if (online < 2)
			{
				GameServer()->SendBroadcast("Waiting for players...", -1);
				int songs1[2] = {g_Config.m_WwSndWaiting1_Offset, g_Config.m_WwSndWaiting2_Offset};
				int songs2[2] = {g_Config.m_WwSndWaiting1_Length, g_Config.m_WwSndWaiting2_Length};
				int ind = rand() % 2;
				setPlayerTimers(songs1[ind], songs2[ind]);

				if (inMicroGame())
					m_microgames[m_microgame]->End();

				m_state = WW_WAITING;
				IGameController::StartRound();
				StartRound();
			}
			else
			{
				if (inMicroGame())
				{
					m_microgames[m_microgame]->Tick();
				}

				if (getTimer() > warioTimeLength)
					nextWarioState();
			}
			break;
	}
}

void CGameControllerWarioWare::InitTeleporter()
{
	if (!GameServer()->Collision()->Layers()->TeleLayer())
		return;
	int Width = GameServer()->Collision()->Layers()->TeleLayer()->m_Width;
	int Height = GameServer()->Collision()->Layers()->TeleLayer()->m_Height;

	for (int i = 0; i < Width * Height; i++)
	{
		if (GameServer()->Collision()->TeleLayer()[i].m_Number > 0)
		{
			if (GameServer()->Collision()->TeleLayer()[i].m_Type
					== TILE_TELEOUT)
			{
				m_TeleOuts[GameServer()->Collision()->TeleLayer()[i].m_Number
						- 1].push_back(
						vec2(i % Width * 32 + 16, i / Width * 32 + 16));
			}
			else if (GameServer()->Collision()->TeleLayer()[i].m_Type
					== TILE_TELECHECKOUT)
			{
				m_TeleCheckOuts[GameServer()->Collision()->TeleLayer()[i].m_Number
						- 1].push_back(
						vec2(i % Width * 32 + 16, i / Width * 32 + 16));
			}
		}
	}
}

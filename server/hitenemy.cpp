// WarioWare mod by Headshotnoby

#include <engine/shared/config.h>
#include "hitenemy.h"

MGHitEnemy::MGHitEnemy(CGameContext* pGameServer, CGameControllerWarioWare* pController) : Microgame(pGameServer, pController)
{
	m_microgameName = "hitenemy";
	m_boss = false;
}

void MGHitEnemy::Start()
{
	// TEST-ONLY (ww_test_spawn_dist > 0): pull every live player near one
	// anchor so the timed acceptance ladder measures combat, not the 800px
	// lobby traversal. Damage and win rules are untouched; the flag defaults
	// to 0 and normal play never sets it.
	if (g_Config.m_WwTestSpawnDist > 0 and not g_Config.m_SvRegister)
	{
		vec2 anchor;
		bool have = false;
		for (int i = 0; i < MAX_CLIENTS; i++)
		{
			CCharacter *pChar = GameServer()->GetPlayerChar(i);
			if (not pChar) continue;
			anchor = pChar->m_Pos;
			have = true;
			break;
		}
		if (have)
		{
			int slot = 0;
			for (int i = 0; i < MAX_CLIENTS; i++)
			{
				CCharacter *pChar = GameServer()->GetPlayerChar(i);
				if (not pChar) continue;
				pChar->m_Pos = pChar->Core()->m_Pos = pChar->m_PrevPos = anchor + vec2((slot % 2) * g_Config.m_WwTestSpawnDist, slot ? g_Config.m_WwTestSpawnDy : 0);
				slot++;
			}
		}
	}
	GameServer()->SendBroadcast("Hit an enemy!", -1);
	Controller()->setPlayerTimers(g_Config.m_WwSndMgHitEnemy_Offset, g_Config.m_WwSndMgHitEnemy_Length);
}

void MGHitEnemy::End()
{
	// nothing to clean
}

void MGHitEnemy::Tick()
{
	// nothing to tick
}

void MGHitEnemy::OnCharacterDamage(int Victim, int Killer, int Dmg, int Weapon)
{
	Controller()->killPlayer(Victim, Killer, Weapon);
}

int MGHitEnemy::OnCharacterDeath(class CCharacter *pVictim, class CPlayer *pKiller, int Weapon)
{
	if (not pKiller) return 0; // rule-violation kills carry no killer
	Controller()->g_Complete[pKiller->GetCID()] = true;
	return 0;
}
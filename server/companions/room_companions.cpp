#include "room_companions.h"
#include "gamecontext.h"
#include "gamemodes/WarioWare.h"
#include "entities/character.h"
#include "entities/projectile.h"
#include <engine/server/server.h>
#include <engine/shared/config.h>
#include <game/generated/server_data.h>
#include <cstdlib>
#include <cstring>
#include <sstream>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <io.h>
#else
#include <sys/socket.h>
#include <errno.h>
#endif

namespace
{
struct CLook
{
	const char *m_pName, *m_pSkin;
	int m_Body, m_Feet;
};
const CLook s_aLooks[] = {
	{"Mochi", "coala", 0xE5B69A, 0x164CB5},
	{"Rex", "warpaint", 0x04C363, 0x11926C},
	{"Echo", "bluekitty", 0x78A88E, 0x7353B2},
	{"Nova", "bluestripe", 0x9ABA7B, 0xBD6EAC},
	{"Potato", "brownbear", 0x19AF73, 0x369174},
};

// Node supplies an inherited, duplex pipe at fd 3. Permit only one
// observation in flight, including when the controller stops responding.
int ReadPipe(unsigned char *pBuf, int Size)
{
#ifdef _WIN32
	HANDLE Pipe = (HANDLE)_get_osfhandle(3);
	DWORD Available = 0, Read = 0;
	if(!PeekNamedPipe(Pipe, 0, 0, 0, &Available, 0))
		return -1;
	if(!Available)
		return 0;
	return ReadFile(Pipe, pBuf, Size, &Read, 0) ? (int)Read : -1;
#else
	int n = recv(3, pBuf, Size, MSG_DONTWAIT);
	if(n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR))
		return 0;
	return n > 0 ? n : -1;
#endif
}

bool WritePipe(const std::string &Line)
{
#ifdef _WIN32
	DWORD Sent = 0;
	return WriteFile((HANDLE)_get_osfhandle(3), Line.data(), Line.size(), &Sent, 0) && Sent == Line.size();
#else
	return send(3, Line.data(), Line.size(), MSG_NOSIGNAL | MSG_DONTWAIT) == (int)Line.size();
#endif
}

int ReadShort(const unsigned char *p)
{
	return (short)(p[0] | (p[1] << 8));
}

// Isolate the ordinary prediction core from the live world. Only the
// observing tee and the static collision map exist in a forecast. No
// future inputs, other characters, teleport randomization or game logic.
void Forecast(std::ostringstream &Out, CGameContext *pGame, CCharacter *pChr, int ID)
{
	CWorldCore World;
	World.m_Tuning[0] = World.m_Tuning[1] = *pGame->Tuning();
	CGameControllerWarioWare *pCtrl = (CGameControllerWarioWare *)pGame->m_pController;
	const CCharacterCore &Here = *pChr->Core();
	bool CanJump = !(Here.m_Jumped & 1) && (!(Here.m_Jumped & 2) || pChr->IsGrounded());
	Out << '[' << ID;
	for(int Jump = 0; Jump <= (int)CanJump; ++Jump)
	{
		for(int Dir = -1; Dir <= 1; ++Dir)
		{
			CCharacterCore Copy = Here;
			Copy.Init(&World, pGame->Collision(), &pCtrl->m_Teams.m_Core);
			Copy.m_Id = ID;
			Copy.m_Jumps = Here.m_Jumps;
			Copy.m_JumpedTotal = Here.m_JumpedTotal;
			Copy.m_Input = CNetObj_PlayerInput();
			Copy.m_Input.m_Direction = Dir;
			Copy.m_Input.m_TargetX = 1;
			Out << ",[" << Dir << ',' << Jump;
			for(int Step = 1; Step <= 24; ++Step)
			{
				Copy.m_Input.m_Jump = Jump && Step == 1;
				Copy.Tick(true, true);
				Copy.Move();
				Copy.Quantize();
				if(Step % 4 == 0)
					Out << ',' << (int)Copy.m_Pos.x << ',' << (int)Copy.m_Pos.y;
			}
			const vec2 &Pos = Copy.m_Pos;
			bool Grounded = pGame->Collision()->CheckPoint(Pos.x+14, Pos.y+19) ||
				pGame->Collision()->CheckPoint(Pos.x-14, Pos.y+19);
			Out << ',' << (int)Grounded << ']';
		}
	}
	Out << ']';
}

int Skin(const char *pSkin)
{
	if(str_comp(pSkin, "giraffe") == 0) return 4;
	if(str_comp(pSkin, "bomb") == 0) return 1;
	if(str_comp(pSkin, "pinky") == 0) return 2;
	if(str_comp(pSkin, "twintri") == 0) return 3;
	return 0;
}
}

CRoomCompanions *CRoomCompanions::Open(CGameContext *pGame)
{
	const char *pTarget = std::getenv("TEEWARE_COMPANIONS");
	if(!pTarget || pTarget[0] < '2' || pTarget[0] > '6' || pTarget[1] ||
		pGame->Server()->MaxClients() > FIRST || g_Config.m_SvMaxClients > FIRST ||
		(int)((CServer *)pGame->Server())->m_CurrentMapCrc != -1594595859)
		return 0;
	return new CRoomCompanions(pGame, pTarget[0]-'0');
}

CRoomCompanions::CRoomCompanions(CGameContext *pGame, int Target) :
	m_pGame(pGame), m_Target(Target), m_Humans(0), m_First(0), m_Mask(0), m_Received(0),
	m_Requested(-1), m_LastReply(pGame->Server()->Tick()), m_ControlTick(-1),
	m_Phase(-1), m_Since(0), m_Tag(0), m_Valid(false), m_Offline(false)
{
	ResetScores();
	mem_zero(m_aSeats, sizeof(m_aSeats));
	mem_zero(m_aEvents, sizeof(m_aEvents));
}

CRoomCompanions::~CRoomCompanions()
{
	// CGameContext owns all players on shutdown, including our five slots.
	for(int i = 0; i < SLOTS; i++)
		((CServer *)m_pGame->Server())->m_aCompanion[FIRST+i] = false;
}

void CRoomCompanions::ResetScores()
{
	mem_zero(m_aScores, sizeof(m_aScores));
}

void CRoomCompanions::Fill(int Wanted)
{
	CServer *pServer = (CServer *)m_pGame->Server();
	int OldMask = m_Mask;
	for(int n = 0; n < SLOTS; n++)
	{
		int i = (m_First+n)%SLOTS;
		int ID = FIRST+i;
		if((n < Wanted) == pServer->m_aCompanion[ID])
			continue;
		mem_zero(&m_aSeats[i], sizeof(CSeat));
		if(n >= Wanted)
		{
			m_aScores[i] = m_pGame->m_apPlayers[ID]->m_Score;
			pServer->m_aCompanion[ID] = false;
			m_pGame->OnClientDrop(ID, "");
			pServer->m_aClients[ID].m_aName[0] = 0;
			m_Mask &= ~(1 << i);
			continue;
		}
		if(m_pGame->m_apPlayers[ID])
			continue;
		const CLook &Look = s_aLooks[i];
		pServer->m_aCompanion[ID] = true;
		CPlayer *p = new(ID) CPlayer(m_pGame, ID, TEAM_RED);
		m_pGame->m_apPlayers[ID] = p;
		p->m_IsReady = true;
		p->setVoluntarySpectator(false);
		p->m_Score = m_aScores[i];
		pServer->SetClientName(ID, Look.m_pName);
		str_copy(p->m_TeeInfos.m_SkinName, Look.m_pSkin, sizeof(p->m_TeeInfos.m_SkinName));
		str_copy(p->original_skin, Look.m_pSkin, sizeof(p->original_skin));
		p->m_TeeInfos.m_UseCustomColor = p->original_color = 1;
		p->m_TeeInfos.m_ColorBody = Look.m_Body;
		p->m_TeeInfos.m_ColorFeet = Look.m_Feet;
		p->Respawn();
		m_Mask |= 1 << i;
	}
	if(OldMask != m_Mask)
	{
		m_Valid = false;
		m_ControlTick = -1;
		if(!m_Humans)
			m_First = (m_First+1)%SLOTS;
	}
}

void CRoomCompanions::LostPipe()
{
	// A broken inherited pipe cannot reconnect. Use the native emptiness
	// check (includes spectators and connecting clients). The launcher
	// treats the eventual unrequested exit as a failure for systemd.
	m_Offline = true;
	g_Config.m_SvShutdownWhenEmpty = 1;
	dbg_msg("room_companions", "Lost control pipe, shutting down when empty");
}

void CRoomCompanions::Read(int Tick)
{
	if(m_Requested < 0 || m_Offline)
		return;
	int n = ReadPipe(m_aReply+m_Received, REPLY-m_Received);
	if(n < 0)
	{
		LostPipe();
		return;
	}
	m_Received += n;
	if(m_Received != REPLY)
		return;
	m_Received = 0;
	unsigned Tag = (unsigned char)m_aReply[0] | (m_aReply[1]<<8) | (m_aReply[2]<<16) | ((unsigned)m_aReply[3]<<24);
	if(Tag != m_Tag)
		return;
	if(m_Valid && Tick-m_Requested <= 6)
	{
		mem_copy(m_aInputs, m_aReply, REPLY);
		m_ControlTick = m_Requested;
	}
	m_LastReply = Tick;
	m_Requested = -1;
}

// Count playable time across respawns. Only the server sees the input.
// A teleport, a shove, a cursor change or a chat line cannot buy more time.
bool CRoomCompanions::KickIdle(int ID)
{
	IServer *pServer = m_pGame->Server();
	CPlayer *pPlayer = m_pGame->m_apPlayers[ID];
	CCharacter *pChr = pPlayer->GetCharacter();
	if(!pChr || pPlayer->IsOut() || m_pGame->m_World.m_Paused || pServer->IsAuthed(ID))
		return false;

	CEvent &State = m_aEvents[ID];
	const CNetObj_PlayerInput *pInput = pChr->GetInput();
	const int Dir = pInput->m_Direction;
	const int Motion = (Dir < 0 ? 1 : Dir > 0 ? 2 : 0) |
		(pInput->m_Jump ? 4 : 0) | (pInput->m_Hook ? 8 : 0);
	// A fresh direction, jump or hook counts once. A held walk counts
	// while it still moves the tee, not while leaning against a wall.
	const bool Moving = (Motion & ~State.m_Motion) || Dir*pChr->Core()->m_Vel.x > 0.5f;
	State.m_Motion = Motion;
	if(Moving)
	{
		State.m_IdleTicks = 0;
		return false;
	}
	const int Hz = pServer->TickSpeed();
	if(++State.m_IdleTicks == 20*Hz)
		m_pGame->SendChatTarget(ID, "Idle: move, jump or hook within 10 seconds to keep playing.");
	if(State.m_IdleTicks < 30*Hz)
		return false;
	dbg_msg("room_companions", "idle kick");
	pServer->Kick(ID, "Idle for 30 seconds");
	return true;
}

void CRoomCompanions::BeforeTick()
{
	int Tick = m_pGame->Server()->Tick();
	Read(Tick);
	m_Humans = 0;
	for(int i = 0; i < FIRST; i++)
		if(m_pGame->m_apPlayers[i] && m_pGame->Server()->ClientIngame(i) &&
			!m_pGame->m_apPlayers[i]->IsVoluntarySpectator() && !KickIdle(i))
			++m_Humans;
	CGameControllerWarioWare *pCtrl = (CGameControllerWarioWare *)m_pGame->m_pController;
	if(!pCtrl->isInGame() || !pCtrl->inMicroGame())
	{
		const int Age = Tick-m_LastReply;
		const int Hz = m_pGame->Server()->TickSpeed();
		// Dropping below two players resets the whole match. Let a solo
		// player keep the current seats through a short controller stall.
		// Do not add seats during grace or extend the input lifetime.
		if(!m_Offline && Age <= 2*Hz && m_Humans)
		{
			// An outstanding request can delay the first results snapshot.
			// Publish the scores of the old seats before removing any of them.
			if(!m_Mask || m_Phase != WW_WINLOSE || m_Valid)
				Fill(m_Target-m_Humans);
		}
		else if(m_Offline || Age > 10*Hz || m_Humans != 1 || !pCtrl->isInGame() || pCtrl->getRound() == 0)
			Fill(0);
	}
	if(!m_pGame->m_World.m_Paused)
		for(int i = 0; i < SLOTS; i++)
			if(m_Mask & (1<<i))
				Apply(i, Tick);
}

void CRoomCompanions::Apply(int Slot, int Tick)
{
	int ID = FIRST+Slot;
	CPlayer *p = m_pGame->m_apPlayers[ID];
	CCharacter *pChr = p->GetCharacter();
	CSeat &Seat = m_aSeats[Slot];
	if(!pChr)
	{
		Seat.m_Fire = 0;
		return;
	}
	const unsigned char *pAct = m_aInputs+4+Slot*STRIDE;
	bool Active = m_ControlTick >= 0 && Tick-m_ControlTick <= 6 && m_Humans && !m_Offline;
	CNetObj_PlayerInput Input = {};
	Input.m_PlayerFlags = PLAYERFLAG_PLAYING;
	if(Active)
	{
		Input.m_TargetX = ReadShort(pAct);
		Input.m_TargetY = ReadShort(pAct+2);
		Input.m_Direction = clamp((int)(signed char)pAct[4], -1, 1);
		Input.m_Jump = pAct[5] & 1;
		Input.m_Hook = (pAct[5] >> 2) & 1;
		Input.m_WantedWeapon = pAct[6] <= NUM_WEAPONS ? pAct[6] : 0;
	}
	if(!Input.m_TargetX && !Input.m_TargetY)
		Input.m_TargetX = 1;
	if((Seat.m_Fire & 1) != (Active ? ((pAct[5] >> 1) & 1) : 0))
		Seat.m_Fire = (Seat.m_Fire+1)&INPUT_STATE_MASK;
	Input.m_Fire = Seat.m_Fire;
	p->OnDirectInput(&Input);
	p->OnPredictedInput(&Input);
	if(!Active)
		return;
	int Icon = pAct[7]-1;
	if(Icon >= 0 && Icon < NUM_EMOTICONS && (!p->m_LastEmote ||
		Tick-p->m_LastEmote >= max(1, g_Config.m_SvEmoticonDelay)*m_pGame->Server()->TickSpeed()))
		m_pGame->PlayerEmoticon(ID, Icon);
	// Numeric-only, at most one submission, judged by the normal math game.
	if(m_Phase == WW_MICROGAME && pAct[8] && pAct[8] <= 101 && Seat.m_LastAnswer != m_Since)
	{
		CGameControllerWarioWare *pCtrl = (CGameControllerWarioWare *)m_pGame->m_pController;
		if(str_comp(pCtrl->getMicroGame()->m_microgameName, "math") == 0)
		{
			char aAnswer[8];
			str_format(aAnswer, sizeof(aAnswer), "%d", pAct[8]-1);
			Seat.m_LastAnswer = m_Since;
			pCtrl->onChat(ID, aAnswer);
		}
	}
}

void CRoomCompanions::AfterTick()
{
	CGameControllerWarioWare *pCtrl = (CGameControllerWarioWare *)m_pGame->m_pController;
	int Phase = pCtrl->isInGame() ? pCtrl->getWarioState() : -1;
	int Tick = m_pGame->Server()->Tick();
	if(m_Phase != Phase)
	{
		m_Phase = Phase;
		m_Since = Tick;
		m_Valid = false;
		m_ControlTick = -1;
	}
	if(!m_Offline && m_Requested < 0 && (m_Mask ? (Tick%2 == 0 || Tick == m_Since) : Tick%50 == 0))
		Send(Tick);
}

void CRoomCompanions::Broadcast(int ID, const char *pText)
{
	for(int i = 0; i < SLOTS; i++)
	{
		if((ID != -1 && ID != FIRST+i) || !(m_Mask & (1<<i)))
			continue;
		char *pOut = m_aSeats[i].m_aPrompt;
		int n = 0;
		for(; pText[n] && n < (int)sizeof(m_aSeats[i].m_aPrompt)-1; n++)
		{
			char c = pText[n];
			pOut[n] = c == '\n' ? '|' : (c < ' ' || c == '"' || c == '\\') ? ' ' : c;
		}
		pOut[n] = 0;
	}
}

// Match the full visible tag. Ignore padding but keep distinct suffixes.
// Kick drops the player synchronously, so both callers must return at once.
bool CRoomCompanions::FilterClan(int ID, const char *pClan)
{
	const char *pBlocked = g_Config.m_WwBlockedClan;
	if(!*pBlocked || ID < 0 || ID >= FIRST)
		return false;

	const char *pTag = str_utf8_skip_whitespaces(pClan);
	int Length = str_length(pBlocked);
	if(str_comp_nocase_num(pTag, pBlocked, Length) || *str_utf8_skip_whitespaces(pTag + Length))
		return false;

	dbg_msg("room_companions", "clan rejected");
	m_pGame->Server()->Kick(ID, "Clan tag not allowed");
	return true;
}

// The observed campaigns combine invisible separators with a branded
// handle. Drop the first match before chat delivery, never ban a shared IP.
bool CRoomCompanions::FilterPromotion(int ID, const char *pText)
{
	if(ID < 0 || ID >= FIRST || pText[0] == '/' || !str_find(pText, "@") ||
		!str_find_nocase(pText, "ddnet") || !str_find(pText, "-") ||
		(!str_find(pText, "\xe2\x80\x8b") && !str_find(pText, "\xe2\x81\xa0")))
		return false;

	dbg_msg("room_companions", "promotion suppressed (kick)");
	m_pGame->Server()->Kick(ID, "Advertising");
	return true;
}

void CRoomCompanions::Forget(int ID)
{
	if(ID >= 0 && ID < MAX_CLIENTS)
		mem_zero(&m_aEvents[ID], sizeof(CEvent));
}

void CRoomCompanions::Emote(int ID, int Icon)
{
	if(ID < 0 || ID >= MAX_CLIENTS) return;
	m_aEvents[ID].m_Icon = Icon;
	m_aEvents[ID].m_IconTick = m_pGame->Server()->Tick();
}

void CRoomCompanions::Capture(int ID)
{
	// A capture sound is a private receipt. Keep only those sent
	// directly to a seat controlled by this process.
	if(ID >= FIRST && ID < FIRST+SLOTS && (m_Mask & (1 << (ID-FIRST))))
		m_aEvents[ID].m_Capture = m_pGame->Server()->Tick();
}

void CRoomCompanions::Hit(int From, int To)
{
	if(From < 0 || From >= MAX_CLIENTS || To < 0 || To >= MAX_CLIENTS || From == To) return;
	m_aEvents[To].m_HitBy = From;
	m_aEvents[To].m_HitTick = m_pGame->Server()->Tick();
}

void CRoomCompanions::Kill(int From, int To, int Weapon)
{
	if(To < 0 || To >= MAX_CLIENTS) return;
	m_aEvents[To].m_Killer = From;
	m_aEvents[To].m_Death = m_pGame->Server()->Tick();
	if(Weapon == WEAPON_HAMMER && From >= 0 && From < MAX_CLIENTS && From != To)
		m_aEvents[From].m_HammerKill = m_pGame->Server()->Tick();
}

void CRoomCompanions::Send(int Tick)
{
	CGameControllerWarioWare *pCtrl = (CGameControllerWarioWare *)m_pGame->m_pController;
	const char *pName = m_Phase == WW_MICROGAME ? pCtrl->getMicroGame()->m_microgameName : "";
	std::ostringstream Out;
	Out << "{\"tag\":" << ++m_Tag << ",\"tick\":" << Tick << ",\"since\":" << m_Since
		<< ",\"humans\":" << m_Humans << ",\"mask\":" << m_Mask
		<< ",\"phase\":" << m_Phase << ",\"round\":" << (m_Phase < 0 ? 0 : pCtrl->getRound())
		<< ",\"game\":\"" << pName << "\",\"prompts\":[";
	for(int i = 0; i < SLOTS; i++)
		Out << (i ? ",\"" : "\"") << (m_Phase == WW_MICROGAME ? m_aSeats[i].m_aPrompt : "") << "\"";
	Out << "],\"players\":[";
	bool First = true;
	for(int ID = 0; m_Mask && ID < MAX_CLIENTS; ID++)
	{
		CPlayer *p = m_pGame->m_apPlayers[ID];
		if(!p || !m_pGame->Server()->ClientIngame(ID) || p->IsVoluntarySpectator())
			continue;
		const CEvent &E = m_aEvents[ID];
		Out << (First ? "[" : ",[") << ID << ',' << p->m_Score << ',' << Skin(p->m_TeeInfos.m_SkinName)
			<< ',' << E.m_Icon << ',' << E.m_IconTick << ',' << E.m_Capture << ',' << E.m_HammerKill
			<< ',' << E.m_HitBy << ',' << E.m_HitTick << ',' << E.m_Killer << ',' << E.m_Death;
		CCharacter *pChr = p->GetCharacter();
		if(pChr)
		{
			CCharacterCore *pCore = pChr->Core();
			Out << ',' << (int)pCore->m_Pos.x << ',' << (int)pCore->m_Pos.y
				<< ',' << (int)(pCore->m_Vel.x*256) << ',' << (int)(pCore->m_Vel.y*256)
				<< ',' << pCore->m_Jumped << ',' << (int)pChr->IsGrounded() << ',' << pCore->m_Angle
				<< ',' << pCore->m_HookState << ',' << pCore->m_HookedPlayer
				<< ',' << pChr->GetActiveWeapon() << ',' << pChr->LastAttackTick()
				<< ',' << pChr->m_FreezeTime;
			if(ID >= FIRST && ID < FIRST+SLOTS)
				Out << ',' << (int)(pChr->CanHookOthers() && m_pGame->Tuning()->m_PlayerHooking)
					<< ',' << pChr->GetWeaponAmmo(pChr->GetActiveWeapon());
		}
		Out << ']';
		First = false;
	}
	CTuningParams *pTuning = m_pGame->Tuning();
	Out << "],\"tune\":[" << (float)pTuning->m_GunSpeed << ',' << (float)pTuning->m_GunCurvature
		<< ',' << (float)pTuning->m_GrenadeSpeed << ',' << (float)pTuning->m_GrenadeCurvature
		<< "],\"shots\":[";
	int Shots = 0;
	if(m_Mask && m_Phase == WW_MICROGAME)
	{
		for(CEntity *p = m_pGame->m_World.FindFirst(CGameWorld::ENTTYPE_PROJECTILE); p && Shots < 48; p = p->TypeNext())
		{
			CNetObj_Projectile Obj;
			CProjectile *pShot = (CProjectile *)p;
			pShot->FillInfo(&Obj);
			if(Obj.m_Type != WEAPON_GRENADE && Obj.m_Type != WEAPON_SHOTGUN)
				continue;
			Out << (Shots++ ? ",[" : "[") << Obj.m_Type;
			for(int dt = 0; dt <= 24; dt += 4)
			{
				// Same ballistic samples the player client derives from an
				// already visible projectile. No future collisions or inputs.
				vec2 Pos = pShot->GetPos((Tick-Obj.m_StartTick+dt)/(float)m_pGame->Server()->TickSpeed());
				Out << ',' << (int)Pos.x << ',' << (int)Pos.y;
			}
			Out << ']';
		}
	}
	Out << "],\"paths\":[";
	if(m_Mask && (str_comp(pName, "ninjasurvival") == 0 ||
		(Shots && (str_comp(pName, "bombrain") == 0 || str_comp(pName, "reachendnade1") == 0 ||
		str_comp(pName, "reachendnade2") == 0 || str_comp(pName, "gettoend") == 0))))
	{
		bool Any = false;
		for(int Slot = 0; Slot < SLOTS; ++Slot)
		{
			if(!(m_Mask & (1<<Slot))) continue;
			CCharacter *pChr = m_pGame->GetPlayerChar(FIRST+Slot);
			if(!pChr) continue;
			if(Any) Out << ',';
			Forecast(Out, m_pGame, pChr, FIRST+Slot);
			Any = true;
		}
	}
	Out << "]}\n";
	m_Requested = Tick;
	m_Valid = true;
	if(!WritePipe(Out.str()))
		LostPipe();
}

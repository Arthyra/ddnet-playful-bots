#ifndef GAME_SERVER_ROOM_COMPANIONS_H
#define GAME_SERVER_ROOM_COMPANIONS_H

#include <engine/shared/protocol.h>

class CGameContext;

// The controller can only return bounded player inputs. It has no console,
// server password, chat channel, or network client slots.
class CRoomCompanions
{
	enum { SLOTS = 5, FIRST = MAX_CLIENTS-1-SLOTS, STRIDE = 9, REPLY = 4+STRIDE*SLOTS };
	struct CSeat
	{
		char m_aPrompt[192];
		int m_Fire, m_LastAnswer;
	};
	struct CEvent
	{
		int m_Icon, m_IconTick, m_Capture, m_HammerKill;
		int m_IdleTicks, m_Motion;
		int m_HitBy, m_HitTick, m_Killer, m_Death;
	};
	CGameContext *m_pGame;
	CSeat m_aSeats[SLOTS];
	int m_aScores[SLOTS];
	CEvent m_aEvents[MAX_CLIENTS];
	unsigned char m_aReply[REPLY], m_aInputs[REPLY];
	int m_Target, m_Humans, m_First, m_Mask, m_Received;
	int m_Requested, m_LastReply, m_ControlTick, m_Phase, m_Since;
	unsigned m_Tag;
	bool m_Valid, m_Offline;

	CRoomCompanions(CGameContext *pGame, int Target);
	void Fill(int Wanted);
	bool KickIdle(int ID);
	void LostPipe();
	void Read(int Tick);
	void Apply(int Slot, int Tick);
	void Send(int Tick);
public:
	static CRoomCompanions *Open(CGameContext *pGame);
	~CRoomCompanions();
	bool Empty() const { return m_Humans == 0; }
	void ResetScores();
	bool FilterClan(int ID, const char *pClan);
	bool FilterPromotion(int ID, const char *pText);
	void BeforeTick();
	void AfterTick();
	void Broadcast(int ID, const char *pText);
	void Emote(int ID, int Icon);
	void Capture(int ID);
	void Hit(int From, int To);
	void Kill(int From, int To, int Weapon);
	void Forget(int ID);
};

#endif

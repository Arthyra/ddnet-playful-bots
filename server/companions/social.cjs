'use strict';
// Order must match the five seats in room_companions.cpp. Times are game
// ticks (50 Hz). The lobby, hammer fights and reactions use the same traits.
const {lineUp,opening,canWait}=require('./survival.cjs');
const FIRST=58;
const ICON={oops:0,wow:1,heart:2,drop:3,pause:4,music:5,sorry:6,ghost:7,sushi:8,
  splat:9,devil:10,shock:11,sleep:12,eyes:14,question:15};
const PROFILES=[
  {name:'Mochi',style:'hook',delay:10,hookAt:75,hold:6,switchAt:60,hello:ICON.music,win:ICON.heart,
    rest:6,jump:59,cast:78,swing:21,improvise:11},
  {name:'Rex',style:'brawl',delay:6,hookAt:142,hold:2,switchAt:90,hello:ICON.devil,win:ICON.wow,
    rest:5,jump:48,cast:44,swing:64,improvise:50},
  {name:'Echo',style:'social',delay:14,hookAt:119,hold:4,switchAt:44,hello:ICON.heart,win:ICON.music,
    rest:14,jump:58,cast:53,swing:24,improvise:70},
  {name:'Nova',style:'escape',delay:8,hookAt:162,hold:2,switchAt:80,hello:ICON.eyes,win:ICON.heart,
    rest:4,jump:86,cast:61,swing:15,improvise:41},
  {name:'Potato',style:'casual',delay:18,hookAt:94,hold:4,switchAt:52,hello:ICON.sushi,win:ICON.shock,
    rest:28,jump:27,cast:23,swing:45,improvise:81},
];
const profile=id=>PROFILES[id-FIRST];
function visible(a,b){
  return !!a&&!!b&&Math.abs(a.x-b.x)<=1000&&Math.abs(a.y-b.y)<=800;
}
function reply(icon,who){
  if([ICON.heart,ICON.sorry].includes(icon))return ICON.heart;
  if([ICON.music,ICON.sushi].includes(icon))return icon;
  if([ICON.oops,ICON.splat,ICON.drop].includes(icon))return ICON.sorry;
  if(icon===ICON.question)return ICON.eyes;
  if(icon===ICON.sleep)return ICON.pause;
  if([ICON.shock,ICON.wow,ICON.devil].includes(icon))return ICON.wow;
  return who.hello;
}

// The lower ledges are 160 px wide on this map. Both tees must be in
// the open beside them. Don't throw through a third tee in the shaft.
function canLift(actor,guest,players){
  const {x,y}=guest.position,a=actor.position;
  if(!actor.allowHook||!guest.grounded||y<835||Math.abs(guest.velocity.x)>600||
     actor.velocity.y>=0||actor.hookState>0||y-a.y<78||y-a.y>318||Math.abs(a.x-x)>82)return false;
  const clear=u=>Math.abs(u-(272+384*Math.round((u-272)/384)))>88;
  return clear(x)&&clear(a.x)&&!players.some(p=>p!==actor&&p!==guest&&p.position&&
    p.position.y>a.y+10&&p.position.y<y+12&&
    Math.abs(p.position.x-a.x-(x-a.x)*(p.position.y-a.y)/(y-a.y))<39);
}

// One room arbiter. A client's last emote is present in many snapshots.
// Only an edge from a network player can start a reply, never another bot.
function createSocial(){
  let last=-Infinity,lastAmbient=-Infinity,pending=null,look=null;
  let previous=new Map(),previousTick=-Infinity,lastHop=-Infinity;
  let pause=null,lastLead=null,lastTug=-Infinity;
  const partners=new Map(),arrivals=new Set(),playingAt=new Map();
  function react(f,players){
    const {tick}=f;
    const humans=players.filter(p=>p.id<FIRST);
    const active=players.filter(p=>p.position&&profile(p.id));
    if(!f.mask||!humans.length){
      previous.clear();partners.clear();arrivals.clear();playingAt.clear();
      pause=lastLead=pending=look=null;
      last=lastAmbient=lastHop=lastTug=-Infinity;
      return null;
    }
    for(const id of partners.keys())if(!humans.some(p=>p.id===id))partners.delete(id);
    for(const id of arrivals)if(!humans.some(p=>p.id===id))arrivals.delete(id);
    for(const [id,at] of playingAt)if(tick-at>450||!humans.some(p=>p.id===id))playingAt.delete(id);
    if(!inBreak(f)||pause?.since!==f.since)pause=null;
    function offer(human,reason,priority,delay,actor=null){
      const spacing=reason==='welcome'?850:priority===1?330:185;
      if(!human?.position||priority<3&&tick-lastAmbient<spacing)return;
      if(reason==='tangle'&&pending?.reason==='ouch'&&pending.actor===actor)pending=null;
      if(pending&&priority<=pending.priority)return;
      const asking=reason==='reply'&&human.emoticon===ICON.question&&f.phase===2&&f.game==='cow';
      // An exclamation in the first climb asks for a lift. Leave
      // the request open only through that climb, not the next ledge.
      const lift=reason==='reply'&&human.emoticon===ICON.wow&&f.phase===2&&f.game==='flood';
      if(lift&&(human.emoticonTick<f.since||tick-f.since>58))return;
      // Later there isn't time to scout, return, and finish a long run.
      // A generic eyes reply would look like a direction we haven't seen.
      if(asking&&human.emoticonTick<f.since)return;
      const late=asking&&tick-f.since>=145;
      if(late)reason='too-late';
      pending={human:human.id,reason,icon:human.emoticon,priority,actor,
        due:tick+(lift?7:asking?10:delay),expires:tick+(priority===3?90:65)};
      if(f.phase===2&&['tangle','tease','finish'].includes(reason))pending.gameSince=f.since;
      if(reason==='tease'&&f.phase!==2||reason==='swing')pending.scene=f.since;
      if(reason==='invite'||reason==='tag')pending.pause=f.since;
      if(lift){pending.lift=f.since;pending.expires=f.since+65;}
      // During the search a question is a request for directions. Only
      // runners who saw it can guide, and only after seeing the cow.
      if(asking&&!late){
        const scouts=active.filter(p=>visible(p.position,human.position)).map(p=>p.id);
        pending.search={since:f.since,x:human.position.x,scouts};
        pending.expires=f.since+240;
      }
    }
    for(const h of humans){
      const prior=previous.get(h.id);
      // During a respawn the engine resets the angle to zero, then
      // restores it. Don't count that as a guest looking our way.
      const observeAim=f.phase===2&&previousTick>=f.since+6;
      if(activeSignal(h,observeAim?prior:null,Math.max(1,tick-4))||
         prior?.grounded&&(h.jumped&1)&&h.velocity?.y< -1024||
         h.emoticonTick>0&&tick-h.emoticonTick<=8)
        playingAt.set(h.id,tick);
      // Mid-round arrivals spectate until the next spawn. Greet them
      // when visible, without greeting the same person on every respawn.
      if(!prior)arrivals.add(h.id);
      if(h.position&&arrivals.delete(h.id))offer(h,'welcome',1,49);
      if(h.emoticonTick>0&&tick-h.emoticonTick<=10&&h.emoticonTick!==prior?.emoticonTick){
        // A hook addresses a greeting or a challenge to that particular
        // tee. A release may share the same 25 Hz sample as the emote.
        const hooked=h.hookedPlayer>=0?h.hookedPlayer:
          previousTick>=f.since&&tick-previousTick<=3?prior?.hookedPlayer:null;
        offer(h,'reply',3,15+(tick+7*h.id)%16,profile(hooked)?hooked:null);
      }
      // Catch the moment a passing runner grabs the ceiling. A miss,
      // a respawn and a hook on another tee are different events.
      if(prior?.position&&previousTick>=f.since&&h.position&&!h.grounded&&
         h.hookState===5&&prior.hookState!==5&&h.hookedPlayer===-1&&
         Math.abs(h.velocity?.x)>=4*256&&!quiet(h,tick)&&
         active.some(b=>Math.hypot(b.position.x-h.position.x,b.position.y-h.position.y)<410))
        offer(h,'swing',1,13);
      if(prior&&f.phase===3&&h.score>prior.score){
        const winners=active.filter(p=>p.score>previous.get(p.id)?.score).length;
        if(h.score-prior.score>=5||winners*2<active.length)offer(h,'well-played',2,22);
      }
      if(inBreak(f)&&prior&&h.hookedPlayer!==prior.hookedPlayer&&profile(h.hookedPlayer)&&
         !quiet(h,tick)&&tick-f.since>=4){
        offer(h,'tag',2,profile(h.hookedPlayer).delay,h.hookedPlayer);
        if(pause&&!pause.tug?.cast&&f.phase===3&&tick-f.since<44&&tick-lastTug>150)
          pause.tug={actor:h.hookedPlayer,guest:h.id,due:tick+profile(h.hookedPlayer).delay};
      }
      // Mirror a nearby player's jump once in the lobby or early result
      // screen. Never feed a held jump into the next instruction.
      if(!pending&&tick-lastHop>=210&&socialBreak(f)&&prior?.grounded&&!h.grounded&&
         (h.jumped&1)&&h.velocity?.y< -1024)
        pending={reason:'hop',human:h.id,priority:0,due:tick+12+(tick+h.id)%9,expires:tick+28};
      for(const bot of active){
        // Only the scorer sees this receipt. Let a nearby runner catch
        // the celebration without interrupting their attempt or our own.
        if(f.phase===2&&['gettoend','train','target','cow','grenadejump','reachendnade1','reachendnade2'].includes(f.game)&&
           bot.captureTick>=f.since&&bot.captureTick!==previous.get(bot.id)?.captureTick&&
           tick-bot.captureTick<=5&&playingAt.has(h.id)&&!quiet(h,tick)&&h.position&&
           Math.hypot(h.position.x-bot.position.x,h.position.y-bot.position.y)<420)
          offer(h,'finish',1,profile(bot.id).delay+6,bot.id);
        // A real exchange, not an attempted cast. Only the participant
        // reacts, and only once the other tee can see the response.
        const grapple=bot.hookedPlayer===h.id&&previous.get(bot.id)?.hookedPlayer!==h.id;
        // Let the tee who actually caught a runner show the reaction.
        // Include a late lobby swing, even after the short invitation window.
        if(grapple&&f.phase!==2&&playingAt.has(h.id)&&!quiet(h,tick)&&
           !(h.emoticonTick>0&&tick-h.emoticonTick<1750&&[ICON.heart,ICON.sorry].includes(h.emoticon)))
          offer(h,'tease',2,9,bot.id);
        else if(grapple&&f.phase===2&&['flood','bombrain'].includes(f.game)&&
           (h.hookedPlayer===bot.id||bot.hitBy===h.id&&bot.hitTick>=f.since&&tick-bot.hitTick<=45)&&
           !(h.emoticon===ICON.wow&&h.emoticonTick>=f.since&&f.game==='flood'))
          offer(h,'tangle',2,10,bot.id);
        else if(grapple&&f.phase===2&&['flood','bombrain','blockfight','ninjasurvival','math','grenadejump','kamikaze','hitenemy'].includes(f.game)&&
          playingAt.has(h.id)&&!quiet(h,tick)&&!(h.emoticon===ICON.wow&&h.emoticonTick>=f.since))
          offer(h,'tease',1,13,bot.id);
        if(bot.hitTick===0||tick-bot.hitTick>5||bot.hitBy!==h.id||bot.hitTick===previous.get(bot.id)?.hitTick)continue;
        offer(h,'ouch',2,16,bot.id);
      }
    }
    // Wait for the respawn. Choose the pair once, so that a passing tee
    // or a seat change cannot make everybody chase the same person.
    if(inBreak(f)&&!pause&&tick-f.since>=14&&tick-f.since<36){
      const guests=humans.filter(h=>h.position&&playingAt.has(h.id)&&!quiet(h,tick));
      if(guests.length||Math.floor(f.since/23)%3===0)pause=planPause(f,active,guests,lastLead);
      if(pause){
        lastLead=pause.lead;
        const lead=active.find(b=>b.id===pause.lead);
        const guest=guests.find(p=>p.id===pause.guest);
        if(f.phase===3&&guest&&tick-lastTug>325&&lowLane(lead)&&lowLane(guest)&&
           Math.abs(guest.position.x-lead.position.x)<440&&['hook','brawl','social'].includes(profile(lead.id).style)){
          pause.tug={actor:lead.id,guest:pause.guest,due:tick+pause.delay};
        }
        if(guest&&(!pending||pending.reason==='hop')&&tick-last>=165&&
           (active.length>1||tick-lastAmbient>=1050))
          offer(guest,'invite',1,pause.delay+7,pause.lead);
      }
    }
    if(pause?.tug){
      if(pause.tug.cast)lastTug=pause.tug.cast;
      if(!humans.some(h=>h.id===pause.tug.guest&&h.position)||
         !active.some(b=>b.id===pause.tug.actor))pause.tug.done=true;
    }
    previous=new Map(players.map(p=>[p.id,p]));
    previousTick=tick;
    if(pending&&(!previous.has(pending.human)||tick>pending.expires||
       pending.scene!=null&&pending.scene!==f.since||
       pending.pause!=null&&(!inBreak(f)||pending.pause!==f.since||quiet(previous.get(pending.human),tick))||
       pending.lift!=null&&pending.lift!==f.since||pending.search&&pending.search.since!==f.since||
       pending.gameSince!=null&&(f.phase!==2||pending.gameSince!==f.since)))pending=null;
    if(look&&(tick>look.until||!previous.get(look.human)?.position||!previous.get(look.actor)?.position||
       (look.bout||look.lift)&&f.since!==look.since))look=null;
    if(look?.heart&&f.phase===2&&look.since!==f.since)look=null;
    if(look?.bout==='break'){
      const person=previous.get(look.human);
      if(person.attackTick>look.at||person.hookedPlayer>=0)look=null;
    }
    let hop=pending?.reason==='hop';
    if(hop&&!socialBreak(f))pending=null;
    // A player answering a welcome shouldn't lose the reply just
    // because the greeter spoke first. Keep room-wide bursts bounded.
    const cooldown=pending?.priority===3&&last===lastAmbient?40:100;
    if(!pending||tick<pending.due||!hop&&tick-last<cooldown)return look;
    const h=previous.get(pending.human);
    if(!h.position)return look;
    // With only one tee left, its icon cooldown can exceed the whole
    // reply window. A visible nod and hop can still answer a question.
    if(pending.reason==='reply'&&pending.icon===ICON.question&&inBreak(f)&&
       !pending.search&&active.length===1&&active[0].emoticonTick>0&&
       active[0].emoticonTick+200>pending.expires&&tick-lastHop>=210){
      hop=true;
      pending.reason='hop';
    }
    const search=pending.search;
    if(search){
      const cow=players.find(p=>p.teeLabel==='cow'&&p.skin==='giraffe');
      const scout=active.find(p=>search.scouts.includes(p.id)&&(!pending.actor||pending.actor===p.id)&&
        p.captureTick<f.since&&(!p.emoticonTick||tick-p.emoticonTick>=200)&&
        (search.direction!=null||visible(p.position,cow?.position)));
      if(!scout)return look;
      pending.actor=scout.id;
      if(visible(scout.position,h.position))search.x=h.position.x;
      search.direction??=Math.sign(cow.position.x-search.x);
      // Turn back to the last place we saw the asker. Show the eyes
      // on the correct side, close enough for them to follow our run.
      if(!search.turning&&(scout.position.x-search.x)*search.direction>350)
        return {actor:scout.id,human:h.id,reason:'guide',direction:-search.direction};
      search.turning=true;
      if(!visible(scout.position,h.position)||scout.velocity.x*search.direction<4*256)return look;
    }
    const buddy=partners.get(h.id);
    const lift=pending.lift!=null;
    const playing=pending.reason==='reply'&&f.game==='blockfight'&&f.phase===2&&h.emoticonTick>=f.since;
    const bout=playing&&pending.icon===ICON.devil?'challenge':
      playing&&pending.icon===ICON.sleep?'break':null;
    const heart=pending.reason==='reply'&&pending.icon===ICON.heart;
    function distance(bot){
      const familiar=buddy?.id===bot.id&&tick-buddy.tick<1100;
      const style=profile(bot.id).style;
      const gap=Math.hypot(bot.position.x-h.position.x,bot.position.y-h.position.y);
      if(lift)return Math.abs(bot.position.x-h.position.x)-(style==='hook'?25:0);
      if(heart&&onFloor(bot)&&onFloor(h))return gap-480;
      if(bout==='challenge')return gap-(style==='brawl'?240:0);
      return gap-(familiar?275:0)-(style==='social'?190:0);
    }
    const actor=active.filter(p=>visible(p.position,h.position)&&(!pending.actor||p.id===pending.actor)&&
      (!lift||canLift(p,h,players))&&
      (hop?p.grounded&&Math.hypot(p.position.x-h.position.x,p.position.y-h.position.y)<=700:
        !p.emoticonTick||tick-p.emoticonTick>=(pending.reason==='reply'?200:335))).sort((a,b)=>distance(a)-distance(b))[0];
    if(!actor)return look;
    const reason=pending.reason,who=profile(actor.id);
    const icon=hop?null:reason==='too-late'?ICON.pause:bout==='challenge'?ICON.devil:reason==='reply'?reply(pending.icon,who):reason==='ouch'?ICON.oops:
      reason==='tangle'||reason==='tag'?[ICON.music,ICON.devil,ICON.sorry,ICON.eyes,ICON.shock][actor.id-FIRST]:
      reason==='swing'?(who.style==='social'?ICON.music:ICON.wow):
      reason==='well-played'||reason==='finish'?who.win:who.hello;
    const duration=lift?24:bout==='challenge'?140:bout==='break'?95:heart?420:35;
    look={actor:actor.id,human:h.id,reason,icon,at:tick,bout,heart,lift,since:f.since,until:tick+duration};
    if(hop)lastHop=tick;
    else{
      last=tick;
      if(pending.priority<3)lastAmbient=tick;
    }
    partners.set(h.id,{id:actor.id,tick});
    pending=null;
    return look;
  }
  return (f,players)=>{
    const focus=react(f,players);
    return pause?{...focus,pause}:focus;
  };
}

// The bottom floor of the lobby is continuous. On the upper shelves
// a tee standing at the same height may be across a gap.
const onFloor=p=>p.grounded&&Math.abs(p.position.y-6289)<8;
const inBreak=f=>(f.phase===3||f.phase===6)&&f.tick-f.since<76;
const socialBreak=f=>f.phase===-1||inBreak(f);
const quiet=(p,tick)=>p.emoticonTick>0&&p.emoticon===ICON.sleep&&tick-p.emoticonTick<600;

const inLobby=({x,y})=>x>=190&&x<=1442&&y>=5350&&y<=6310;
// The underside of the lowest shelf ends at y=6176. A pair crossing
// below it can still play tag while one of them is mid-hop.
const lowLane=p=>inLobby(p.position)&&p.position.y>=6180;
function planPause(f,bots,guests,lastLead){
  const choices=[];
  for(const bot of bots){
    if(bot.inFreeze||!inLobby(bot.position)||!bot.grounded&&!lowLane(bot))continue;
    const who=profile(bot.id);
    let guest,range=Infinity;
    for(const h of guests){
      if(!visible(bot.position,h.position))continue;
      const gap=Math.hypot(bot.position.x-h.position.x,bot.position.y-h.position.y);
      if(gap<range){guest=h;range=gap;}
    }
    const lane=guest&&lowLane(bot)&&lowLane(guest)&&range<435;
    const cost=Math.min(1200,range)+(bot.id===lastLead?335:0)-(lane?150:0)+
      (bot.emoticonTick&&f.tick-bot.emoticonTick<335?220:0)+(f.since+bot.id*61)%137;
    choices.push({bot,who,guest,cost});
  }
  if(!choices.length)return null;
  choices.sort((a,b)=>a.cost-b.cost);
  const {bot,guest,who}=choices[0];
  return {since:f.since,lead:bot.id,guest:guest?.id,delay:Math.floor(who.delay/2)+(f.since+bot.id)%13};
}

// Pick one short stride at a time. The seed repeats in paired trials;
// each seat has its own timing, changes of direction and pauses.
function stride(f,me,s,who){
  if(s.next==null)s.next=f.since+3+(f.since+(me.id-FIRST)*7+who.delay)%15;
  if(f.tick>=s.next){
    let seed=(f.since*181+me.id*907+f.tick*503)>>>0;
    const roll=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8)%n;
    const rest=roll(100)<who.rest;
    s.start=f.tick;
    s.until=f.tick+(rest?8+roll(10):15+roll(23));
    s.next=s.until+roll(2);
    s.dir=rest?0:roll(2)?1:-1;
    s.jump=roll(100)<who.jump;
    s.cast=roll(100)<who.cast;
    s.swing=roll(100)<who.swing;
    s.aim=roll(200)-146;
    s.hold=10+who.hold+roll(8);
    s.released=false;
  }
  return !!s.dir&&f.tick<s.until;
}

// A few finish platforms have room for another hop. Stay in the
// landing area, even on maps where going back can trigger a door.
const LANDINGS={
  gettoend:[965,1410,7985],luckydoor:[12940,13272,2417],
  target:[5335,5640,1105],parachute:[5570,6170,3825]
};
const RUNNING=new Set(['gettoend','luckydoor','train','piggyback','parachute',
  'superjump','tilecolors','reachendnade1','reachendnade2']);

// Only fill unused controls. A race owns its steering, Simon owns the
// exact jump and aim, and an encounter owns the whole input.
function playAround(f,me,players,look,input,s,map,plan){
  const {tick,phase,game}=f,age=tick-f.since,task=phase===2,reason=plan?.reason;
  if(me.inFreeze||input.hook||input.fire||plan?.exchange||
     task&&(!plan||plan.stop||plan.error||reason==='read-prompt'||reason==='hold-still'))return;
  const {x,y}=me.position,who=profile(me.id),jingle=phase===1;
  const lobby=inLobby(me.position);
  const scored=me.captureTick>0&&me.captureTick>=f.since;
  const landing=LANDINGS[game];
  const finish=scored&&landing&&Math.abs(y-landing[2])<198?landing:null;
  const simon=game==='simon';
  const free=lobby&&(!task||game==='math'||game==='grenadejump'&&scored||
    game==='hitenemy'&&reason==='watch-landing'||game==='bombrain'&&reason==='watch-sky'||
    game==='kamikaze'&&reason==='watch'&&age<120||game==='superjump'&&scored);
  const run=task&&(RUNNING.has(game)||reason==='keep-moving'||reason==='guard-court'||
    game==='flood'&&reason==='on-ledge'||game==='cow'&&reason==='search-cow');
  if(!free&&!finish&&!run&&!simon)return;
  // Release casts, then stop and land before the shortest jingle ends.
  if(jingle&&age>=76)return;
  const turn=look?.pause?.tug;
  if(turn?.actor===me.id&&!turn.done&&tick>=turn.due-4&&tick<turn.due+10)return;
  if(look?.actor===me.id&&(look.heart||['guide','reply','hop'].includes(look.reason)||look.lift)&&
     tick-look.at<36)return;
  if(game!=='passball'&&!input.wantedWeapon)input.wantedWeapon=1;
  const moving=stride(f,me,s,who);
  if(!moving&&!s.line)return;
  const t=tick-s.start;
  // Keep a running line through the turn. Only the move cue allows
  // excursions here. A stop cue was rejected before stride().
  if(reason==='keep-moving'&&lobby&&moving){
    if(x<330||x>1302)s.dir=x<330?1:-1;
    input.direction=s.dir;
    if(s.jump&&me.grounded&&t<7)input.jump=true;
  }
  if((free||simon)&&moving){
    if(x<286||x>1346)s.dir=x<286?1:-1;
    if(!input.direction)input.direction=s.dir;
    if(!simon&&s.jump&&me.grounded&&t<7&&(!jingle||age<30))input.jump=true;
  }else if(finish){
    const ahead=x+me.velocity.x*3/256;
    if(ahead<finish[0]||ahead>finish[1])s.dir=ahead<finish[0]?1:-1;
    input.direction=s.dir;
    if(s.jump&&me.grounded&&t<7)input.jump=true;
  }
  if(look?.actor===me.id&&tick-look.at<18)return;
  // Keep steering and jumping under a held hook. Do not snap back
  // to the nearest tee every sample or release as the stride changes.
  if(s.line&&free&&me.allowHook&&(!jingle||age<55)&&tick<s.line.until&&
     me.hookedPlayer<0&&me.hookState>=4){
    input.targetX=s.line.x;input.targetY=s.line.y;input.hook=true;
    return;
  }
  if(s.line&&me.hookedPlayer<0)s.released=true;
  s.line=null;
  if(!moving)return;

  // A player can invite a response with a hook or hammer. Otherwise
  // play with another companion or swing from a nearby platform.
  const near=players.filter(p=>p.id!==me.id&&p.id<63&&visible(me.position,p.position));
  const distance=p=>Math.hypot(p.position.x-x,p.position.y-y);
  const poked=p=>p.hookedPlayer===me.id||me.hitBy===p.id&&me.hitTick>=f.since&&tick-me.hitTick<34;
  const gentle=p=>quiet(p,tick)||p.emoticonTick>0&&tick-p.emoticonTick<1750&&
    (p.emoticon===ICON.heart||p.emoticon===ICON.sorry);
  const busy=p=>p.hitBy>=FIRST&&p.hitBy<63&&tick-p.hitTick<26||
    near.some(other=>other.id>=FIRST&&other.hookedPlayer===p.id);
  const peer=near.filter(p=>p.id>=FIRST||poked(p)&&!gentle(p)&&!busy(p)&&tick>=(s.restUntil??0))
    .sort((a,b)=>Number(poked(b))-Number(poked(a))||distance(a)-distance(b))[0];
  const d=peer?distance(peer):Infinity,retort=peer&&poked(peer);
  const dx=peer&&peer.position.x-x,dy=peer&&peer.position.y-y;
  const spar=retort&&d<330||d<280&&s.cast&&t<13||d<73&&s.swing&&t<9;
  if(!simon&&(free||finish)){
    input.targetX=spar?(dx||1):s.dir*155;
    input.targetY=spar?dy:Math.round(s.aim+32*Math.sin(t/7));
  }
  if(jingle&&age>=55)return;
  if(me.weapon===0&&game!=='hitenemy'&&me.hookState<=0&&tick-me.attackTick>=17&&
     (t>=5&&t<9&&s.swing||d<66&&(retort||who.style==='brawl'))&&
     !near.some(p=>p.id<FIRST&&distance(p)<78&&(p!==peer||gentle(p)))){
    input.fire=true;
    if(peer?.id<FIRST&&d<78)s.restUntil=tick+45;
    s.swing=false;
    return;
  }
  // On these finish platforms player hooks are off. A brief cast up
  // into clear space cannot pull a runner off the finish or change aim
  // during the climb, shot or train swing that earned the point.
  const loose=finish||reason==='keep-moving'||reason==='search-cow'||game==='parachute'||game==='luckydoor';
  if(loose&&!me.allowHook&&s.cast&&t>=4&&t<16&&map.clear(x,y,x+s.dir*135,y-375)){
    input.targetX=s.dir*54;
    input.targetY=-150;
    input.hook=true;
    return;
  }
  if(!free||!me.allowHook||s.released||me.hookState===-1||t<3||t>3+s.hold||d<65||!s.cast&&!retort)return;
  if(me.hookedPlayer>=0){
    input.hook=(me.hookedPlayer>=FIRST||me.hookedPlayer===peer?.id&&retort)&&t<3+who.hold+3;
    if(me.hookedPlayer<FIRST&&!input.hook)s.restUntil=tick+45;
    s.released=!input.hook;
    return;
  }
  if(spar&&!map.clear(x,y,x+dx,y+dy))return;
  if(!spar){
    const shelf=y>6140?[432,816,1200]:[528,1104];
    const goal=shelf.reduce((a,b)=>Math.abs(b-x-s.dir*80)<Math.abs(a-x-s.dir*80)?b:a);
    input.targetX=goal-x||1;
    input.targetY=y>6140?6130-y:y>5900?5880-y:-185;
  }
  const length=Math.hypot(input.targetX,input.targetY)||1;
  for(const p of near){
    if(p.id>=FIRST||p===peer&&retort)continue;
    const u=p.position.x-x,v=p.position.y-y;
    const along=(u*input.targetX+v*input.targetY)/length;
    if(along>=-16&&along<395&&Math.abs(u*input.targetY-v*input.targetX)<43*length)return;
  }
  input.hook=true;
  s.line={x:input.targetX,y:input.targetY,until:tick+s.hold};
}

// One short tap on the continuous lobby floor. Never from a ledge,
// through another tee, on a truce, or when the next prompt is close.
function tap(f,me,players,look,input,map){
  const turn=look.pause.tug;
  if(turn?.actor!==me.id||turn.done||f.phase!==3||f.since!==look.pause.since||
     f.tick<turn.due||f.tick-f.since>=65||!me.allowHook||me.inFreeze)return false;
  const guest=players.find(p=>p.id===turn.guest);
  if(!guest?.position||!lowLane(guest)||!lowLane(me)||guest.inFreeze||quiet(guest,f.tick)||
     guest.hitBy>=FIRST&&guest.hitBy<63&&f.tick-guest.hitTick<26||
     guest.emoticonTick>0&&f.tick-guest.emoticonTick<([ICON.heart,ICON.sorry].includes(guest.emoticon)?1750:200)||
     guest.hookedPlayer>=0&&guest.hookedPlayer!==me.id||look.reason==='reply'){
    turn.done=true;return false;
  }
  if(!turn.cast){
    const dx=guest.position.x-me.position.x;
    if(f.tick-turn.due>8||Math.abs(dx)<74||Math.abs(dx)>318||me.hookState>0||
       players.some(p=>p!==me&&p.hookedPlayer===guest.id))return false;
    const aim=lineUp(me,guest,players,map);
    if(!aim)return false;
    turn.aim=aim;
    turn.cast=f.tick;
  }else{
    if(me.hookedPlayer===guest.id)turn.attached??=f.tick;
    if(me.hookedPlayer!==guest.id&&(turn.attached||me.hookState!==4)||
       turn.attached&&f.tick-turn.attached>=Math.min(4,profile(me.id).hold)||f.tick-turn.cast>9){
      turn.done=true;return false;
    }
  }
  input.targetX=turn.aim.x||1;input.targetY=turn.aim.y;input.jump=false;input.hook=true;
  return true;
}
function gesture(f,me,players,look,input,reason,map){
  if(look?.pause&&tap(f,me,players,look,input,map))
    return look.actor===me.id&&look.at===f.tick?look.icon:null;
  // Changing target will not prevent a stray hammer splash or an
  // intercepted hook. Leave the short exchange clear when possible.
  if(look?.bout&&f.phase===2&&f.game==='blockfight'&&look.since===f.since&&
     (look.bout==='break'||look.actor!==me.id)&&(input.hook||input.fire)){
    const person=players.find(p=>p.id===look.human);
    if(visible(me.position,person?.position)&&person.hookedPlayer!==me.id&&
       !(look.bout==='break'&&(person.attackTick>look.at||person.hookedPlayer>=0))){
      const dx=person.position.x-me.position.x,dy=person.position.y-me.position.y;
      if(Math.hypot(dx,dy)<72)input.fire=false;
      if(input.hook&&me.hookedPlayer===person.id)input.hook=false;
      if(input.hook&&me.hookedPlayer<0){
        const length=Math.hypot(input.targetX,input.targetY)||1;
        const along=(dx*input.targetX+dy*input.targetY)/length;
        const perpendicular=Math.abs(dx*input.targetY-dy*input.targetX)/length;
        if(along>0&&along<380&&perpendicular<38)input.hook=false;
      }
    }
  }
  if(look?.actor!==me.id||look.reason==='duel'){
    if(f.phase!==2||['watch-landing','watch-score','share-cover'].includes(reason)&&
      !input.hook&&!input.fire&&me.hookedPlayer<0)glance(f,me,players,input);
    return null;
  }
  if(look.reason==='guide'){
    if(['search-cow','approach'].includes(reason)){
      input.direction=look.direction;
      // Another tee may have just knocked the cow into the air behind us.
      input.jump=false;
      input.targetX=look.direction*160;
      input.targetY=0;
    }
    return null;
  }
  const partner=players.find(p=>p.id===look.human);
  if(!visible(me.position,partner?.position))return null;
  const age=f.tick-look.at;
  if(look.lift){
    const dx=partner.position.x-me.position.x,dy=partner.position.y-me.position.y;
    if(!reason||reason==='read-prompt'||look.since!==f.since||!me.allowHook||dy<22||partner.position.y<590||
       (me.hookedPlayer!==partner.id&&(me.hookedPlayer>=0||age>4)))return null;
    input.hook=true;
    input.targetX=dx||1;
    input.targetY=dy;
    // Signal the jump once the partner clears the bottom of the shelf.
    // At first contact they're still too low for their jump to reach.
    if(me.hookedPlayer===partner.id&&partner.position.y<736&&!look.signaled){
      look.signaled=true;
      return look.icon;
    }
    return null;
  }
  const walk=look.heart&&socialBreak(f)&&onFloor(me)&&onFloor(partner)&&
    me.emoticon===ICON.heart&&me.emoticonTick>=look.at;
  if(age>35&&!walk)return null;
  if(look.reason==='hop'&&age===0&&socialBreak(f)&&me.grounded)input.jump=true;
  // Aim is gameplay in Simon. Never replace a task input, an attack or
  // a live hook with a social pose.
  if(f.phase!==2||['watch-landing','watch-score'].includes(reason)&&!input.hook&&!input.fire){
    const dx=partner.position.x-me.position.x,dy=partner.position.y-me.position.y;
    const scale=160/Math.max(1,Math.hypot(dx,dy));
    input.targetX=Math.round(dx*scale)||1;
    input.targetY=Math.round(dy*scale)+(age<7?42:age<14?-42:0);
    if(walk&&me.hookedPlayer<0&&partner.hookedPlayer<0){
      // Leave roughly three tiles between us. Anticipate their next
      // steps and our own braking so an approaching player can pass.
      const gap=dx-90*Math.sign(dx)+(partner.velocity.x*3-me.velocity.x*1.6)/256;
      const dir=Math.sign(gap);
      const ahead=me.position.x+dir*42;
      const occupied=players.some(p=>p.id!==me.id&&p.id!==partner.id&&p.position&&
        Math.abs(p.position.y-me.position.y)<42&&dir*(p.position.x-me.position.x)>0&&
        dir*(p.position.x-me.position.x)<80);
      if(Math.abs(gap)>21&&ahead>238&&ahead<1394&&!occupied)input.direction=dir;
    }
    if(f.phase===-1&&look.reason==='welcome'&&age<8&&Math.abs(dx)>108&&Math.abs(dx)<240&&Math.abs(dy)<50)
      input.direction=Math.sign(dx);
  }
  return age===0?look.icon:null;
}

// A movement sign must come from the tee. Getting knocked around alone
// does not count. Angle changes wrap at +/-pi.
function activeSignal(p,prior,since){
  return p.position&&(p.attackTick>=since||p.hookState>0||p.hookedPlayer>=0||
    prior?.position&&((p.jumped&1)&&!(prior.jumped&1)||Math.abs(Math.sin((p.angle-prior.angle)/512))>0.125));
}

// Only one short exchange at a time. The room remembers a recent opponent,
// never their name, chat or connection details. A reply is not a new dare.
function createExchange(){
  let since,previous=new Map(),turn=null,next=0,initiative=0,peerAt=0;
  const rivals=new Map(),friendly=new Map(),active=new Map(),rest=new Map();
  return function select(f,players,look,map){
    const {tick,game}=f;
    const here=new Map(players.map(p=>[p.id,p]));
    for(const [k,pair] of rivals){
      if(!f.mask||!here.has(pair.actor)||!here.has(pair.target)||tick-pair.at>2750)rivals.delete(k);
    }
    for(const table of [friendly,active,rest]){
      for(const [id,until] of table)if(!f.mask||!here.has(id)||tick>until)table.delete(id);
    }
    const people=players.filter(p=>p.position&&p.id<FIRST);
    const bots=players.filter(p=>p.position&&profile(p.id));
    const survival=game==='flood'||game==='bombrain';
    const afterScore=game==='math'||game==='grenadejump';
    const chase=game==='kamikaze';
    const playable=f.phase===2&&f.mask&&(survival||chase||afterScore||['cow','ninjasurvival','blockfight'].includes(game));
    if(f.since!==since||!playable){
      since=f.since;turn=null;next=0;active.clear();rest.clear();
      initiative=since+105+since%80;
      peerAt=since+(game==='flood'?52+since%28:100);
    }
    // Cool down from the actual cast. A missed opening must not spend
    // another player's whole turn or count as settling an old score.
    if(turn?.tactic&&turn.cast!=null&&!turn.recorded){
      turn.recorded=true;
      const peer=profile(turn.human);
      if(peer)peerAt=turn.cast+(game==='flood'?205:175);
      rest.set(turn.human,turn.cast+(peer?86:game==='flood'?113:123));
      rest.set(turn.actor,turn.cast+(peer?26:52));
      next=afterScore||chase?Infinity:turn.cast+(peer?19:36);
      if(turn.rematch)rivals.delete(turn.actor*64+turn.human);
    }
    for(const h of people){
      const prior=previous.get(h.id);
      if(h.emoticonTick>0&&h.emoticonTick!==prior?.emoticonTick&&tick-h.emoticonTick<=10&&
         [ICON.sleep,ICON.heart,ICON.sorry].includes(h.emoticon)){
        friendly.set(h.id,tick+(h.emoticon===ICON.sleep?600:1750));
        for(const [k,pair] of rivals)if(pair.target===h.id)rivals.delete(k);
        if(turn?.human===h.id)turn=null;
      }
      if(playable&&activeSignal(h,tick-since>=8?prior:null,since))active.set(h.id,tick+125);
    }
    const prior=previous;
    previous=here;
    if(!playable)return null;
    const ninja=players.find(p=>p.teeLabel==='Ninja');
    const cow=players.find(p=>p.teeLabel==='cow'&&p.skin==='giraffe'&&p.position);
    const range=(a,b)=>Math.hypot(b.position.x-a.position.x,b.position.y-a.position.y);
    const safe=b=>!b.inFreeze&&(!ninja?.position||range(b,ninja)>340);
    const lifting=h=>game==='flood'&&h.emoticon===ICON.wow&&h.emoticonTick>=since;
    const protectedTee=h=>lifting(h)||look?.lift&&look.actor===h.id||
      h.id<FIRST&&friendly.has(h.id);
    if(turn&&(turn.done||tick>turn.end||turn.tactic&&turn.cast==null&&tick>(turn.wait?since+115:turn.due+5)||
       !here.get(turn.human)?.position||!here.get(turn.actor)?.position||
       protectedTee(here.get(turn.human))||look?.lift&&look.actor===turn.actor))turn=null;
    const options=[];
    for(const h of survival?[...people,...bots]:people){
      const peer=!!profile(h.id);
      for(const b of bots){
        if(b===h||!visible(h.position,b.position))continue;
        const key=b.id*64+h.id,who=profile(b.id);
        const hook=h.hookedPlayer===b.id&&prior.get(h.id)?.hookedPlayer!==b.id;
        const hit=b.hitTick>=since&&b.hitBy===h.id&&tick-b.hitTick<=4&&prior.get(b.id)?.hitTick!==b.hitTick;
        // The guest may hold a hook to address a particular companion.
        const greeting=friendly.has(h.id)&&tick-h.emoticonTick<=12;
        if(!peer&&(hit||hook)&&!greeting&&!lifting(h)){
          friendly.delete(h.id);
          rivals.set(key,{actor:b.id,target:h.id,at:tick,since});
        }
        if(turn||tick<next||protectedTee(h)||look?.lift&&look.actor===b.id)continue;
        const recent=rivals.get(key);
        const counter=hit||hook||recent?.since===since&&tick-recent.at<=24;
        const rematch=recent&&recent.since!==since;
        const dist=range(b,h);
        if(afterScore||chase){
          // Tag once after a personal score, or in the middle of a
          // chase. Leave the final approach to the blast planner.
          if(chase?tick-since>130:!(b.captureTick>=since&&tick-b.captureTick>=8))continue;
          if(tick-since<55||
             !active.has(h.id)||!b.allowHook||b.hookState>0||b.inFreeze||h.inFreeze||
             h.velocity.y< -1024||dist>310||players.some(p=>p!==b&&p.hookedPlayer===h.id))continue;
          if(!counter&&!rematch&&(who.style==='escape'||who.style==='casual'&&dist>170))continue;
          if(lineUp(b,h,players,map))
            options.push({b,h,rank:counter?0:rematch?1:2,cost:dist,key,tactic:'tag'});
        }else if(survival){
          if(peer&&tick<peerAt||rest.has(h.id)||rest.has(b.id)&&!counter||!b.allowHook||b.hookState>0||!safe(b)||
             !peer&&!active.has(h.id)||dist>340||h.inFreeze||
             players.some(p=>p!==b&&p.hookedPlayer===h.id))continue;
          const style=who.style;
          const wait=!peer&&(style==='hook'||style==='brawl'||counter)&&canWait(f,b,h);
          const tactic=wait?'ambush':opening(f,b,h,map,counter||rematch);
          if(!tactic)continue;
          if(!counter&&!rematch){
            // Nova only volunteers when a higher tee can give a lift or
            // the bomb will cross their path. Echo gives friends a head start.
            if(style==='escape'&&(peer||!['drag','crossing'].includes(tactic)))continue;
            if(style==='social'&&!peer&&tactic==='drag'&&tick-since<88)continue;
            if(style==='casual'&&dist>210)continue;
          }
          if(!wait&&!lineUp(b,h,players,map))continue;
          const rank=counter?0:rematch?1:peer?3:2;
          const cost=dist+(style==='hook'?-52:style==='brawl'?-25:20)-
            (tactic==='crossing'||tactic==='drag'?90:0);
          options.push({b,h,rank,cost,tactic,key});
        }else if(counter)options.push({b,h,rank:0,cost:dist,key});
        else if(game==='cow'&&cow&&active.has(h.id)&&dist<84&&range(b,cow)<360&&
                !(h.emoticon===ICON.question&&h.emoticonTick>=since)&&tick>=initiative&&b.weapon===0&&
                (who.style==='brawl'||who.style==='hook'||rematch)){
          // A shoulder check on the approach. Keep running towards the
          // cow and let an actual swing at the cow take precedence.
          options.push({b,h,rank:rematch?1:2,cost:dist,key});
        }
        else if(tick>=initiative&&game!=='cow'&&safe(b)&&b.grounded&&active.has(h.id)){
          // When only a quieter character is left, it can still take a
          // short turn with a nearby runner. Keep clear of the Ninja.
          const nearNinja=game==='ninjasurvival'&&ninja?.position&&range(h,ninja)<330;
          const reach=who.style==='hook'?272:who.style==='brawl'||rematch?160:
            game==='ninjasurvival'?(who.style==='escape'?112:205):0;
          if(!nearNinja&&dist<reach&&!bots.some(p=>p!==b&&p.hookedPlayer===h.id))
            options.push({b,h,rank:rematch?1:2,cost:dist,key});
        }
      }
    }
    if(options.length){
      const {b,h,rank,tactic,key}=options.sort((a,b)=>a.rank-b.rank||a.cost-b.cost)[0];
      // The crossing is already predicted from the visible flight.
      // For a counter, measure the reaction from the incoming contact.
      const who=profile(b.id);
      const delay=rank===0?Math.max(0,who.delay-(tick-(rivals.get(key)?.at??tick))):
        tactic==='crossing'?0:Math.floor(who.delay/4);
      const due=tick+(tactic==='ambush'?0:survival||rank===0?delay:who.delay);
      const end=due+(game==='blockfight'?54:survival?20:32);
      turn={actor:b.id,human:h.id,due,end,proactive:rank>=1,rematch:rank===1};
      if(tactic==='ambush')Object.assign(turn,{wait:true,end:since+131});
      if(tactic)turn.tactic=tactic;
      else if(rank===1)rivals.delete(key);
      if(game==='blockfight')Object.assign(turn,{reason:'duel',bout:'challenge',since,at:due,until:end});
      next=tick+(survival?5:rank>=1?55:78);
      initiative=tick+280;
    }
    if(!turn||tick<turn.due||turn.done)return null;
    const b=here.get(turn.actor),h=here.get(turn.human);
    return safe(b)&&visible(b.position,h.position)?turn:null;
  };
}

function exchange(f,turn,me,players,input,map){
  if(!turn||turn.bout||turn.actor!==me.id||input.hook||input.fire||turn.done)return;
  const h=players.find(p=>p.id===turn.human);
  if(!h?.position||me.hookedPlayer>=0&&me.hookedPlayer!==h.id)return;
  const dx=h.position.x-me.position.x,dy=h.position.y-me.position.y;
  if(f.game==='kamikaze'&&(f.tick-f.since>144||
     turn.proactive&&turn.cast==null&&input.direction*dx<0))return;
  const d=Math.hypot(dx,dy),who=profile(me.id);
  if(d>360||profile(h.hitBy)&&h.hitBy!==me.id&&h.hitTick>=f.since&&f.tick-h.hitTick<30)return;
  if(players.some(p=>profile(p.id)&&p.id!==me.id&&p.hookedPlayer===h.id))return;
  if(turn.tactic){
    const HOOK_FLYING=4,HOOK_GRABBED=5;
    if(!me.allowHook||players.some(p=>p!==me&&p.hookedPlayer===h.id)||
       me.hookState===HOOK_GRABBED&&me.hookedPlayer!==h.id){
      turn.done=true;
      return;
    }
    if(turn.wait&&turn.cast==null){
      const age=f.tick-f.since;
      if(!me.grounded||age>115||Math.abs(me.position.y-657)>4||Math.abs(dx)>192){
        turn.done=true;return;
      }
      const center=272+384*Math.round((me.position.x-272)/384);
      const offset=me.position.x-center+me.velocity.x/128;
      // Give the other tee a head start, then catch the ascent. Step
      // away from its chosen side without walking beyond the lip.
      input.direction=Math.abs(offset)>46?-Math.sign(offset):Math.abs(dx)>8?-Math.sign(dx):0;
      input.jump=false;
      if(dy> -84||h.velocity.y>=0)return;
    }
    if(turn.wait&&turn.cast!=null&&f.tick-f.since<=115&&me.grounded&&f.tick-turn.cast<6){
      input.direction=0;input.jump=false;
    }
    if(me.hookedPlayer===h.id){
      turn.attached??=f.tick;
      const hold=turn.tactic==='tag'?Math.min(5,who.hold):
        profile(h.id)?4:who.style==='hook'?10:who.style==='brawl'?8:who.style==='escape'?2:4;
      if(f.tick-turn.attached>=hold||f.game==='flood'&&dy>34){
        turn.done=true;return;
      }
    }else if(turn.attached!=null||turn.cast!=null&&
      (f.tick-turn.cast>8||me.hookState!==HOOK_FLYING&&f.tick-turn.cast>3)){
      turn.done=true;return;
    }
    if(turn.cast==null){
      if(me.hookState>0)return;
      if(turn.tactic==='tag'&&h.velocity.y< -1024)return;
      const next=turn.tactic==='tag'?'tag':opening(f,me,h,map,!turn.proactive||turn.rematch);
      if(!next)return;
      const aim=lineUp(me,h,players,map);
      if(!aim)return;
      turn.aim=aim;
      turn.cast=f.tick;
      turn.tactic=next;
    }
    input.targetX=turn.aim.x||1;
    input.targetY=turn.aim.y;
    input.hook=true;
    return 'hook';
  }
  const age=f.tick-turn.due;
  const aim=()=>{input.targetX=dx||1;input.targetY=dy;};
  // Nova first makes space. In the Ninja arena a runner still within
  // reach after the sidestep can catch one quick return on the way out.
  if(who.style==='escape'&&(f.game!=='ninjasurvival'||age<10)||who.style==='casual'&&age<10){
    if(me.grounded&&d<135&&age<6&&f.game==='cow')input.jump=true;
    if(who.style==='escape'&&f.game==='ninjasurvival'&&me.grounded&&
       Math.abs(me.position.y-6289)<8&&d<115&&age<10&&!input.direction&&
       me.position.x>300&&me.position.x<1320)input.direction=-Math.sign(dx);
    aim();
    return 'evade';
  }
  const asking=h.emoticon===ICON.question&&h.emoticonTick>=f.since&&f.game==='cow';
  if(asking)return;
  if(d<=59&&me.weapon===0&&f.tick-me.attackTick>=17&&
     (who.style!=='hook'||!me.allowHook||d<44)){
    aim();input.fire=true;turn.done=true;
    return 'hammer';
  }
  if(!me.allowHook||who.style==='casual'&&(f.game!=='ninjasurvival'||d>205)||d<44||d>332)return;
  if(who.style==='brawl'&&d<64)return;
  // Don't pull a bystander standing between the two tees.
  if(players.some(p=>{
    if(!p.position||p.id===me.id||p.id===h.id)return false;
    const x=p.position.x-me.position.x,y=p.position.y-me.position.y;
    const along=(x*dx+y*dy)/d;
    return along>0&&along<d&&Math.abs(x*dy-y*dx)/d<36;
  }))return;
  turn.cast??=f.tick;
  if(me.hookedPlayer===h.id)turn.attached??=f.tick;
  if(f.tick-turn.cast>16||turn.attached!=null&&
    (me.hookedPlayer!==h.id||f.tick-turn.attached>=who.hold)){
    turn.done=true;return;
  }
  aim();input.hook=true;
  return 'hook';
}

// Free aim between tasks. Glance occasionally, then turn back to the
// course. Offset both the cadence and the resting direction by seat.
function glance(f,me,players,input){
  const slot=me.id-FIRST,cycle=145+17*slot;
  const phase=(f.tick+71*slot)%cycle;
  if(phase<(slot===2?52:24)){
    let best=Infinity;
    for(const p of players){
      if(p.id===me.id||p.teeLabel||!visible(me.position,p.position))continue;
      const dx=p.position.x-me.position.x,dy=p.position.y-me.position.y;
      const d=Math.hypot(dx,dy),score=d-(p.id<FIRST&&slot===2?300:0);
      if(d<16||score>=best)continue;
      best=score;input.targetX=Math.round(dx*160/d);input.targetY=Math.round(dy*160/d);
    }
    if(best<Infinity)return;
  }
  const step=Math.floor((f.tick+71*slot)/cycle);
  const dir=input.direction||Math.sign(me.velocity?.x||0)||((step+slot)%2?1:-1);
  input.targetX=dir*160;
  input.targetY=[-66,-18,15,-35,54][(slot+step)%5];
}

module.exports={activeSignal,createExchange,exchange,createSocial,gesture,playAround,profile,visible,PROFILES,FIRST,ICON};

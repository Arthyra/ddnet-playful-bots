'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {prompt,answer,player,encode,spread,respond,REPLY_BYTES,hammerButton,ninjaAudience}=require('../server/companions/controller.cjs');
const {createExchange,exchange,createSocial,gesture,playAround,FIRST,ICON,PROFILES,visible}=require('../server/companions/social.cjs');
const {monitor}=require('../server/companions/run.cjs');
const {steer,dodge}=require('../server/companions/terrain.cjs');
const {neutralFrame}=require('../policy/microgame-policy.cjs');

test('a public prompt must agree with the current game, including multi-line instructions',()=>{
  assert.equal(prompt('passball','Pass the balls to the other team!|The team with least balls wins!').microgameId,'passball');
  assert.equal(prompt('piggyback',"Don't get piggybacked!|  (Go right) ").variant,'run');
  assert.equal(prompt('tilecolors','1.|Go to the room with the OCEAN color!').tile,187);
  assert.equal(prompt('tilecolors','2.|Go to the room with the HEART color!').tile,185);
  assert.equal(prompt('grenadejump','Get to the end!'),null);
  assert.equal(prompt('blockfight',''),null);
  assert.equal(prompt('blockfight','Round 8'),null);
  assert.equal(prompt('blockfight','Fight and stay alive!').microgameId,'blockfight');
});

test('math accepts one formatted arithmetic expression and returns an integer only',()=>{
  for(const [expr,n] of [['7-7',0],['12/3',4],['10*10',100],['0+7',7]])
    assert.equal(answer('Type the answer!| '+expr+' = ?'),n);
  for(const bad of ['7/3','7/0','2+2+2','10*11','1-9','2*4|anything'])
    assert.equal(answer('Type the answer!| '+bad+' = ?'),null);
  assert.equal(answer('12/3'),null);
});

test('native observations and reply offsets keep each seat independent',()=>{
  const p=player([58,2,1,2,50,0,0,3,100,-1,0,90,91,512,-256,2,1,0,5,3,0,99,0,1,8],'kamikaze');
  assert.deepEqual(p.position,{x:90,y:91});
  assert.deepEqual(p.velocityMilli,{x:2000,y:-1000});
  assert.equal(p.skin,'bomb');
  assert.equal(p.hookedPlayer,3);
  assert.equal(p.allowHook,true);
  assert.equal(p.hitBy,3);
  assert.equal(p.hitTick,100);
  assert.equal(p.emoticon,2);
  assert.equal(player([63,0,4],'cow').teeLabel,'cow');
  assert.equal(player([1,0,4],'cow').teeLabel,null);
  assert.equal(visible(p.position,{x:1090,y:891}),true);
  assert.equal(visible(p.position,{x:1091,y:891}),false);
  assert.equal(visible(p.position,undefined),false);
  const b=Buffer.alloc(REPLY_BYTES);
  b.writeUInt32LE(2200);
  encode(b,4,{direction:-1,targetX:9999,targetY:-230,jump:true,fire:false,hook:true,wantedWeapon:1},ICON.oops,0);
  assert.equal(b.length,49);
  assert.equal(b.readUInt32LE(0),2200);
  assert.ok(b.subarray(4,40).every(x=>x===0));
  assert.equal(b.readInt16LE(40),2048);
  assert.equal(b.readInt16LE(42),-230);
  assert.equal(b.readInt8(44),-1);
  assert.deepEqual([...b.subarray(45)],[5,1,1,1]);
});

const tee=(id,x)=>({id,position:{x,y:300},score:0,hitTick:0,emoticonTick:0});
const party=()=>[tee(0,130),tee(1,160),...PROFILES.slice(0,3).map((_,i)=>tee(FIRST+i,200+40*i))];
function gestures(start,end,react,players){
  const offered=[];
  for(let tick=start;tick<=end;tick+=2){
    const f={tick,phase:1,mask:7};
    const look=react(f,players.map(p=>({...p})));
    for(const me of players.filter(p=>p.id>=FIRST)){
      const icon=gesture(f,me,players,look,neutralFrame());
      if(icon!=null){
        offered.push({tick,id:me.id,icon,reason:look.reason});
        Object.assign(me,{emoticon:icon,emoticonTick:tick});
      }
    }
  }
  return offered;
}

test('a burst gets a single delayed reply, no bot echo and no stale welcome',()=>{
  const react=createSocial(),players=party();
  assert.deepEqual(gestures(10,20,react,players),[]);
  for(const p of players.slice(0,2))Object.assign(p,{emoticon:ICON.heart,emoticonTick:22});
  const heard=gestures(22,430,react,players);
  assert.equal(heard.length,1);
  assert.equal(heard[0].icon,ICON.heart);
  assert.equal(heard[0].reason,'reply');
  assert.ok(heard[0].tick>=37&&heard[0].tick<=54);
  players[0].emoticon=ICON.music;
  players[0].emoticonTick=432;
  const follow=gestures(432,520,react,players);
  assert.equal(follow.length,1);
  assert.equal(follow[0].icon,ICON.music);
  assert.equal(follow[0].id,heard[0].id);
});

test('leaving and empty rooms cancel a pending response',()=>{
  const react=createSocial(),players=party();
  gestures(2,10,react,players);
  Object.assign(players[0],{emoticonTick:12,emoticon:ICON.heart});
  gestures(12,18,react,players);
  players.shift();
  assert.deepEqual(gestures(20,120,react,players),[]);
  assert.equal(react({tick:130,mask:0},[]),null);
  const next=party();
  const fresh=gestures(140,208,react,next);
  assert.equal(fresh.length,1);
  assert.equal(fresh[0].reason,'welcome');
});

test('a response can show an icon but cannot redirect a Simon task or a live hook',()=>{
  const players=party(),me=players[2],look={actor:me.id,human:0,icon:ICON.music,at:50,reason:'reply'};
  for(const [reason,hook] of [['simon-look-up',false],['watch-score',true]]){
    const input={...neutralFrame(),targetX:0,targetY:-100,hook},before={...input};
    assert.equal(gesture({tick:50,phase:2},me,players,look,input,reason),ICON.music);
    assert.deepEqual(input,before);
  }
});

test('the teammate who was hit responds only to a recent hit from a connected player',()=>{
  const react=createSocial(),players=party();
  gestures(2,950,react,players);
  Object.assign(players[2],{hitTick:952,hitBy:0});
  const heard=gestures(952,1300,react,players);
  assert.deepEqual(heard,[{tick:968,id:FIRST,icon:ICON.oops,reason:'ouch'}]);
});

test('scoring on the train does not release the wall into the passing train',()=>{
  const state={captured:true,train:{x:7664,dir:1}};
  const scene={self:{id:FIRST,position:{x:7800,y:7210},velocity:{x:0,y:0},hookState:0},
    mode:{microgameId:'train'},goal:{finisher:{x:7664,y:7280}},memory:state};
  const plan={inputs:[neutralFrame()]};
  steer(scene,plan);
  assert.equal(plan.reason,'hang-clear');
  assert.ok(plan.inputs[0].hook&&plan.inputs[0].targetX<0&&plan.inputs[0].targetY<0);
  scene.self.hookState=-1;
  steer(scene,plan);
  assert.equal(plan.inputs[0].hook,false);
});

test('a nearby visible projectile can change only the owner of a native trajectory',()=>{
  const scene={self:{id:FIRST,position:{x:800,y:300}},mode:{microgameId:'bombrain'},memory:{},players:[],
    arcs:[{type:3,x:950,y:300,samples:[950,300,922,300,904,300,890,300,868,300,840,300,810,300]}]};
  const option=d=>[d,0,...Array.from({length:6},(_,i)=>[800+d*40*(i+1),300]).flat(),1];
  const result={inputs:[neutralFrame()]};
  dodge(scene,result,[[59,option(-1),option(0),option(1)]]);
  assert.deepEqual(result.inputs[0],neutralFrame());
  dodge(scene,result,[[58,option(-1),option(0),option(1)]]);
  assert.equal(result.inputs[0].direction,-1);
  assert.equal(result.inputs[0].fire,false);
});

test('operator summaries count score changes, not requested actions, and discard interrupted rounds',()=>{
  const events=[],record=monitor(e=>events.push(e));
  const base={mask:3,humans:1,round:0,since:100,tick:100,phase:2,game:'math',players:[[0,2],[58,4],[59,6]]};
  record(base,[[58,'answer-quiz','',null,null]],0.2);
  record({...base,tick:102,phase:3,round:1,game:'',players:[[0,3],[58,4],[59,7]]},[],0.4);
  record({...base,since:200,tick:200},[],0.1);
  record({...base,tick:202,phase:-1,humans:0},[],0.1);
  const rounds=events.filter(e=>e.event==='round');
  assert.equal(rounds.length,1);
  assert.deepEqual(rounds[0],{event:'round',tick:102,game:'math',bots:2,gained:1,guests:1,guestWins:1,observed:0,observedWins:0,
    botDeaths:0,hitsByBots:0,hitsByGuests:0,hooksByBots:0,hooksByGuests:0,emotes:0,missed:0,errors:0});
});


test('health counts confirmed reactions and cross-party contacts once per edge',()=>{
  const events=[],record=monitor(e=>events.push(e));
  const start={humans:1,mask:3,round:1,since:14980,phase:2,game:'blockfight'};
  const human=[0,1,0,2,14981,0,0,58,14981,0,0,40,300,0,0,0,1,0,5,59,0,0,0];
  const first=[58,1,0,0,0,0,0,0,0,0,0,80,300,0,0,0,1,0,5,0,0,0,0];
  const second=[59,1,0,0,0,0,0,58,14981,0,0];
  const players=[human,first,second];
  record({...start,tick:14982,players},[[58,'hook-tug','',0,'reply']],2);
  record({...start,tick:14984,players},[],1);
  first[3]=2;first[4]=14985;
  record({...start,tick:14986,players},[],1);
  record({...start,tick:14988,players},[[59,'idle','',null,'reply']],1);
  record({...start,tick:14990,phase:3,round:2,players},[],1);
  record({...start,tick:15000,phase:3,round:2,players},[],1);
  const {hitsByBots,hitsByGuests,hooksByGuests,hooksByBots,emotes}=events.find(e=>e.event==='round');
  assert.deepEqual([hitsByBots,hitsByGuests,hooksByGuests,hooksByBots,emotes],[1,0,1,1,1]);
  const {heard,sent,replies}=events.find(e=>e.event==='health');
  assert.deepEqual([heard,sent,replies],[1,1,1]);
});

test('a mid-round visitor is greeted on the first spawn only',()=>{
  const react=createSocial(),guests=[tee(0,120),tee(FIRST,220)];
  const next=(tick,on)=>react({tick,phase:1,mask:1},[on?guests[0]:{id:0,score:0},guests[1]]);
  assert.equal(next(18,false),null);
  assert.equal(next(150,true),null);
  assert.equal(next(200,true).reason,'welcome');
  assert.equal(next(1300,false),null);
  assert.equal(next(1310,true),null);
  assert.equal(next(1362,true),null);
});

test('only a single visible tee mirrors a jump and never carries it across the prompt',()=>{
  for(const inTime of [true,false]){
    const players=party().map(p=>({...p,grounded:true}));
    const react=createSocial();
    const sample=(tick,phase)=>react({tick,phase,mask:7},players.map(p=>({...p})));
    sample(10,-1);sample(60,-1);
    Object.assign(players[0],{grounded:false,jumped:1,velocity:{x:0,y:-3200}});
    sample(160,-1);
    const phase=inTime?-1:2,f={tick:180,phase};
    const look=sample(180,phase);
    const inputs=players.slice(2).map(p=>{
      const input=neutralFrame();
      assert.equal(gesture(f,p,players,look,input),null);
      return input;
    });
    assert.equal(inputs.filter(a=>a.jump).length,inTime?1:0);
    for(const bot of players.slice(2)){
      const input=neutralFrame();
      gesture({tick:182,phase:2},bot,players,look,input,'hold-still');
      assert.deepEqual(input,neutralFrame());
    }
  }
});

test('automatic praise is reserved for a rare win or the five-point final',()=>{
  for(const [winners,points,cheer] of [[2,1,false],[1,1,true],[3,5,true]]){
    const react=createSocial(),players=party();
    const step=(tick,phase)=>react({tick,phase,mask:7,since:1000},players.map(p=>({...p})));
    step(0,-1);step(50,-1);step(998,2);
    players[0].score+=points;
    for(let i=0;i<winners;i++)players[i+2].score+=points;
    step(1000,3);
    assert.equal(step(1022,3)?.reason,cheer?'well-played':undefined);
  }
});

test('a recent hammer trade does not invite a third attacker, and a duel can continue',()=>{
  const guest={...tee(0,170),hitTick:97,hitBy:FIRST+1};
  const self={...tee(FIRST,200),hitTick:94,hitBy:0};
  const peer=tee(FIRST+1,292);
  const choose=(players,gameTick=100)=>{
    const scene={self,players,gameTick,mode:{microgameId:'blockfight'}};
    spread(scene);
    return scene.players.map(p=>p.id);
  };
  assert.deepEqual(choose([guest,self,peer]),[FIRST,FIRST+1]);
  assert.deepEqual(choose([guest,self]),[0,FIRST]);
  assert.deepEqual(choose([guest,self,peer],150),[0,FIRST,FIRST+1]);
  assert.deepEqual(choose([{...guest,hookedPlayer:FIRST},self,peer]),[0,FIRST,FIRST+1]);
});

test('the operator can separate visible play from involuntary displacement',()=>{
  const events=[],record=monitor(e=>events.push(e));
  const f={humans:3,mask:1,round:2,since:100,phase:2,game:'flood'};
  const row=id=>[id,0,0,0,0,0,0,0,0,0,0,110,500,0,0,0,1,0,0,-1,0,0,0];
  const players=[row(0),row(1),row(2),row(FIRST)];
  record({...f,tick:100,players},[],0.1);
  players[0][13]=7200; // movement alone cannot prove control
  players[1][17]=150; // aim change
  players[2][15]=1; // jump
  players[1][1]=1;
  record({...f,tick:102,players},[],0.1);
  record({...f,tick:104,phase:3,round:3,players},[],0.1);
  const round=events.find(e=>e.event==='round');
  assert.deepEqual([round.guests,round.observed,round.observedWins],[3,2,1]);
  assert.equal('players'in round,false);
  assert.equal('signals'in round,false);
});

test('a devil in BlockFight invites one partner, expires and never changes another game',()=>{
  const players=party();
  const react=createSocial();
  const step=(tick,phase=2,since=10)=>react({tick,phase,since,mask:7,game:'blockfight'},players.map(p=>({...p})));
  step(10);
  Object.assign(players[0],{emoticonTick:12,emoticon:ICON.devil});
  step(12);
  const look=step(46);
  assert.equal(look.actor,FIRST+1);
  assert.equal(look.icon,ICON.devil);
  assert.equal(look.bout,'challenge');
  const scene={self:players[3],players,mode:{microgameId:'blockfight'},gameTick:48};
  assert.equal(respond(scene,look),'challenge');
  assert.deepEqual(scene.players.map(p=>p.id),[FIRST+1,0]);
  const other={...scene,self:players[2],players};
  assert.equal(respond(other,look),'elsewhere');
  assert.ok(!other.players.includes(players[0]));
  assert.equal(respond({...scene,players,gameTick:200},look),null);
  assert.equal(respond({...scene,players,mode:{microgameId:'simon'}},look),null);
  assert.equal(step(56,3,56),null);
});

test('a short break stops pursuit in a duel until the player swings or hooks',()=>{
  const guest=tee(0,120),actor=tee(FIRST,210);
  const scene={self:actor,players:[guest,actor],mode:{microgameId:'blockfight'},gameTick:90};
  const look={actor:FIRST,human:0,bout:'break',at:70,until:165};
  assert.equal(respond(scene,look),'break');
  guest.attackTick=88;
  assert.equal(respond(scene,look),null);
  guest.attackTick=50;guest.hookedPlayer=FIRST;
  assert.equal(respond(scene,look),null);
});

test('during a challenge a bystander releases a crossing hook and holds a nearby hammer',()=>{
  const guest=tee(0,170),actor=tee(FIRST+1,260);
  const aside={...tee(FIRST,120),hookedPlayer:-1};
  const players=[guest,actor,aside];
  const f={tick:220,since:100,game:'blockfight',phase:2};
  const look={actor:actor.id,human:0,bout:'challenge',at:160,until:300,since:100};
  for(const me of [aside,actor]){
    const input={...neutralFrame(),targetX:100,fire:true,hook:true};
    gesture(f,me,players,look,input);
    assert.deepEqual([input.fire,input.hook],me===aside?[false,false]:[true,true]);
  }
  const input={...neutralFrame(),targetX:-100,hook:true};
  gesture(f,aside,players,look,input);
  assert.equal(input.hook,true);
  const other={...neutralFrame(),targetX:100,fire:true,hook:true};
  gesture({...f,game:'hitenemy'},aside,players,look,other);
  assert.deepEqual([other.hook,other.fire],[true,true]);
});

test('the journal report never copies raw lines, player fields or unrecognized games',async()=>{
  const {summarize}=require('../scripts/analyze-companions.cjs');
  const event=o=>'[companions] '+JSON.stringify(o);
  const stats=await summarize([
    'unrelated chat',event({event:'ready'}),event({event:'room',humans:0,bots:0}),
    event({event:'room',humans:1,bots:4}),event({event:'room',humans:2,bots:3}),
    event({event:'round',game:'math',bots:4,gained:3,guests:1,guestWins:1,name:'unrelated'}),
    event({event:'round',game:'math',bots:3,gained:2,guests:2,guestWins:1,observed:1,observedWins:1}),
    event({event:'round',game:'unrelated',guests:99}),event({event:'health',frames:31,peakMs:2.6}),
    '[companions] unrelated'
  ]);
  assert.deepEqual(stats.room,{starts:1,arrivals:1,maxGuests:2,maxBots:4});
  assert.equal(stats.total.rounds,2);
  assert.equal(stats.total.guests,3);
  assert.equal(stats.total.sampledGuests,2);
  assert.equal(stats.games.math.gained,5);
  assert.equal(stats.health.frames,31);
  assert.equal(stats.malformed,2);
  assert.ok(!JSON.stringify(stats).includes('unrelated'));
});


test('the finish-line greeting waits for a visible crossing and belongs to Echo alone',()=>{
  const runner=tee(0,300),line=640;
  const scene={gameTick:100,mode:{microgameId:'gettoend'},goal:{finisher:{x:line+16}},players:[runner]};
  for(let i=0;i<PROFILES.length;i++){
    scene.self={...tee(FIRST+i,line),velocity:{x:0,y:0},grounded:true};
    scene.memory={captured:true};
    const step=(tick,x)=>{
      scene.gameTick=tick;runner.position.x=x;
      const plan={inputs:[neutralFrame()]};
      steer(scene,plan);
      return plan.inputs[0];
    };
    const waiting=step(100,300);
    if(PROFILES[i].style==='social')assert.ok(waiting.targetX<0);
    assert.equal(step(134,line).jump,false);
    assert.equal(step(142,line+60).jump,PROFILES[i].style==='social');
    assert.equal(step(144,line+60).jump,false);
    assert.equal(step(150,line+60).jump,false);
  }
});

test('only a confirmed hit releases a shooter from the firing line',()=>{
  const self={...tee(FIRST,5488),velocity:{x:0,y:0},grounded:true};
  const plan={inputs:[{...neutralFrame(),fire:true}]},scene={mode:{microgameId:'target'},self,memory:{}};
  steer(scene,plan);
  assert.equal(plan.inputs[0].fire,true);
  scene.memory.captured=true;
  steer(scene,plan);
  assert.equal(plan.inputs[0].direction,-1);
  assert.equal(plan.inputs[0].fire,false);
});

test('a deep color-room seat starts running before jumping over the sill',()=>{
  for(const dir of [-1,1]){
    const old={dir,x:0,y:300};
    const goal={tile:186,door:{x:-800*dir,y:300,dir:-dir}};
    const self={...tee(FIRST+4,170*dir),velocity:{x:0,y:0},grounded:true};
    self.position.y=410;
    const scene={mode:{microgameId:'tilecolors'},self,goal:{finisher:goal},
      memory:{terrain:{tile:188,dir,last:old}}};
    const plan={inputs:[neutralFrame()]};
    steer(scene,plan);
    assert.equal(plan.inputs[0].direction,-dir);
    assert.equal(plan.inputs[0].jump,false);
    self.position.x=105*dir;
    steer(scene,plan);
    assert.equal(plan.inputs[0].jump,true);
  }
});

test('wall time, process CPU and gap metrics stay paired and reset at the next window',async()=>{
  const {summarize}=require('../scripts/analyze-companions.cjs');
  const events=[],record=monitor(e=>events.push(e));
  const f={humans:1,mask:3,phase:2,players:[],since:14800};
  record({...f,game:'target',tick:14990},[],0);
  record({...f,game:'target',tick:14992},[],95,3.122);
  record({...f,game:'target',tick:15000},[],43,40);
  record({...f,game:'math',tick:15002},[],1,1);
  record({...f,game:'math',tick:30000,mask:0,phase:-1},[],0.3,0.2);
  const h=events.filter(x=>x.event==='health');
  assert.deepEqual(h.map(x=>[x.peakGame,x.peakMs,x.peakCpuMs,x.over40ms,x.gapTicks,x.late]),
    [['target',95,3.12,2,8,1],['math',1,1,0,2,0]]);
  const rows=h.map(x=>'[companions] '+JSON.stringify(x));
  const {health}=await summarize(rows);
  assert.equal(health.peakCpuMs,3.12);
  assert.equal(health.peakGame,'target');
  assert.equal(health.over40ms,2);
  assert.equal(health.timedFrames,5);
  assert.equal(health.gapTicks,8);
});

test('a player can answer the greeting without triggering two replies',()=>{
  const react=createSocial(),players=party();
  const [welcome]=gestures(10,60,react,players);
  assert.equal(welcome.reason,'welcome');
  for(const p of players.slice(0,2))Object.assign(p,{emoticonTick:62,emoticon:ICON.heart});
  const replies=gestures(62,310,react,players);
  assert.equal(replies.length,1);
  assert.equal(replies[0].reason,'reply');
  assert.notEqual(replies[0].id,welcome.id);
  assert.ok(replies[0].tick>=100&&replies[0].tick<150);
});

test('a single companion can answer after four seconds and still respects its own cooldown',()=>{
  const react=createSocial(),players=[tee(0,90),tee(FIRST,230)];
  const [welcome]=gestures(10,60,react,players);
  gestures(62,230,react,players);
  Object.assign(players[0],{emoticonTick:232,emoticon:ICON.music});
  const [reply]=gestures(232,400,react,players);
  assert.equal(reply.tick-welcome.tick,200);
  assert.equal(reply.icon,ICON.music);
});

test('a devil while holding another companion calls that tee, even after releasing the hook',()=>{
  for(const available of [true,false]){
    const react=createSocial(),players=party();
    const step=tick=>react({tick,phase:2,game:'blockfight',since:40,mask:7},players.map(p=>({...p})));
    step(40);
    Object.assign(players[0],{emoticonTick:46,emoticon:ICON.devil,hookedPlayer:FIRST});
    step(46);
    players[0].hookedPlayer=-1;
    if(!available)players[2].position=null;
    const look=step(80);
    if(available){
      assert.equal(look.actor,FIRST);
      assert.equal(look.bout,'challenge');
    }else assert.equal(look,null);
  }
});

test('a gesture from before the fight cannot open it as a challenge',()=>{
  const react=createSocial(),players=party();
  Object.assign(players[0],{emoticonTick:44,emoticon:ICON.devil});
  react({tick:44,phase:1,game:'',since:5,mask:7},players);
  const look=react({tick:82,phase:2,game:'blockfight',since:58,mask:7},players);
  assert.ok(!look?.bout);
});

test('a hook released in the sign sample counts, but an old hook or a different live target cannot claim the sign',()=>{
  for(const [elapsed,live,expected] of [[2,-1,FIRST],[10,-1,FIRST+1],[2,FIRST+2,FIRST+2],[2,1,FIRST+1]]){
    const react=createSocial(),players=party();
    const step=tick=>react({tick,phase:2,game:'blockfight',since:42,mask:7},players.map(p=>({...p})));
    players[0].hookedPlayer=FIRST;
    step(52-elapsed);
    Object.assign(players[0],{hookedPlayer:live,emoticon:ICON.devil,emoticonTick:51});
    step(52);
    assert.equal(step(86).actor,expected);
  }
});

test('missed result phases, unrelated score increases and vacated rooms are excluded from wins',async()=>{
  const {summarize}=require('../scripts/analyze-companions.cjs');
  const events=[],record=monitor(e=>events.push(e));
  const frame=(tick,since,phase,round,score,humans=1)=>record({
    tick,since,phase,round,humans,mask:1,game:phase===2?'math':'',
    players:humans?[[0,0],[FIRST,score]]:[[FIRST,score]]
  },[],0.1);
  frame(100,100,2,0,0);
  frame(540,540,2,1,1); // passed the entire first results screen
  frame(780,780,3,2,2);
  frame(1000,1000,2,2,2);
  frame(1690,1690,3,4,4); // score cannot be assigned to the third game
  frame(1900,1900,2,4,4);
  frame(1980,1980,-1,0,0,0);
  const summary=await summarize(events.map(x=>'[companions] '+JSON.stringify(x)));
  assert.equal(summary.total.rounds,1);
  assert.equal(summary.total.gained,1);
  assert.deepEqual(summary.skipped,{empty:1,unseen:2});
});

test('the upper door uses the center shaft and clears the shared exit only after scoring',()=>{
  const memory={roomSeat:1,door:{x:14272,y:960}};
  const self={id:FIRST+2,position:{x:14480,y:815},velocity:{x:-1280,y:-2048},grounded:false,
    hookedPlayer:-1,allowHook:true};
  const scene={mode:{microgameId:'luckydoor'},self,memory};
  function step(){
    const plan={reason:'enter-door',inputs:[neutralFrame()]};
    steer(scene,plan);
    return plan.inputs[0];
  }
  assert.equal(step().hook,true);
  self.hookedPlayer=0;
  assert.equal(step().hook,false);
  self.hookedPlayer=-1;
  self.position.y=632;
  assert.deepEqual([step().hook,step().direction],[false,-1]);
  self.position.y=815;
  self.allowHook=false;
  assert.equal(step().hook,false);
  self.allowHook=true;memory.roomSeat=2;
  assert.equal(step().hook,false);
  Object.assign(self,{position:{x:12880,y:2417},grounded:true,velocity:{x:0,y:0}});
  assert.equal(step().direction,0);
  memory.captured=true;
  assert.deepEqual([step().direction,step().hook,step().jump],[1,false,false]);
  self.position.x=13100;
  assert.equal(step().direction,0);
});

test('the optional native ledger matches ticks once and never shifts a later win onto a gap',async()=>{
  const {summarize}=require('../scripts/analyze-companions.cjs');
  const round=(tick,gained,game='math')=>'[companions] '+JSON.stringify({event:'round',tick,game,bots:1,gained});
  const end=(tick,win=true)=>JSON.stringify({event:'microgame_end',microgame:'math',tick,
    complete:[{cid:0,win:true},{cid:58,win},{cid:63,win:true}],note:'hidden'});
  const lines=[round(103,1),round(712,1),round(1040,1,'simon'),round(1400,1),round(1400,1)];
  const ledger=[end(100),end(400),end(712,false),end(1040),end(1400)];
  const result=await summarize(lines,ledger);
  assert.deepEqual(result.ledger,{matched:2,different:2,onlyServer:1,onlyController:1});
  assert.ok(!JSON.stringify(result).includes('hidden'));
  assert.deepEqual((await summarize([], [end(1)])).ledger,{matched:0,different:0,onlyServer:1,onlyController:0});
  assert.equal((await summarize(lines)).ledger,undefined);
  await assert.rejects(summarize(lines,[end(410),end(403)]));
  await assert.rejects(summarize([round(500,1),round(102,0)],ledger));
});

test('a held request becomes fresh hammer presses without changing automatic weapons',()=>{
  const f={game:'hitenemy',tick:150,since:100};
  const me={...tee(FIRST,0),weapon:0};
  const run=(game,weapon)=>{
    const memory={};
    return [true,true,true,false,true,true].map(fire=>{
      const input={fire,hook:true,targetX:1,targetY:0};
      hammerButton({...f,game},{...me,weapon},[],memory,input);
      assert.equal(input.hook,true);
      return input.fire;
    });
  };
  for(const game of ['hitenemy','blockfight','cow']){
    assert.deepEqual(run(game,0),[true,false,true,false,true,false]);
    assert.deepEqual(run(game,3),[true,true,true,false,true,true]);
  }
  assert.deepEqual(run('passball',0),[true,true,true,false,true,true]);
});

test('an incidental hammer swing yields to a recent hit, until the player re-engages',()=>{
  const f={game:'blockfight',tick:150,since:100};
  const me={id:FIRST,weapon:0,position:{x:120,y:100}};
  const guest={id:0,position:{x:150,y:100},hitBy:FIRST+1,hitTick:120};
  const result=(other={},self={},frame={})=>{
    const input={fire:true};
    hammerButton({...f,...frame},{...me,...self},[me,{...guest,...other}],{},input);
    return input.fire;
  };
  assert.equal(result(),false);
  assert.equal(result({hitTick:119}),true);
  assert.equal(result({hitBy:FIRST}),true);
  assert.equal(result({hookedPlayer:FIRST}),true);
  assert.equal(result({},{hitBy:0,hitTick:119}),false);
  assert.equal(result({},{hitBy:0,hitTick:130}),true);
  assert.equal(result({position:{x:199,y:100}}),true);
  assert.equal(result({id:FIRST+2}),true);
  assert.equal(result({},{},{game:'hitenemy'}),true);
  assert.equal(result({},{},{since:125}),true);
});

test('a friendly sign goes to the hooked tee even with a preferred greeter nearby',()=>{
  for(const [icon,reply] of [[ICON.heart,ICON.heart],[ICON.music,ICON.music],
      [ICON.sushi,ICON.sushi],[ICON.question,ICON.eyes]]){
    for(const game of ['','math','blockfight']){
      const react=createSocial(),players=party();
      const step=tick=>react({tick,phase:game?2:3,since:120,game,mask:7},
        players.map(p=>({...p})));
      players[0].hookedPlayer=FIRST;
      step(130);
      Object.assign(players[0],{emoticonTick:131,emoticon:icon,hookedPlayer:-1});
      step(132);
      const look=step(166);
      assert.equal(look.actor,FIRST);
      assert.equal(look.icon,reply);
      assert.equal(look.bout,null);
    }
  }
});

test('kamikaze keeps a long throw in flight and releases after the planned tug',()=>{
  const self={id:FIRST,position:{x:320,y:560},velocity:{x:0,y:0}};
  const scene={self,mode:{microgameId:'kamikaze',variant:'chase',allowHook:true},memory:{track:{id:3}}};
  function step(tick,hookState,hookedPlayer=-1,reason='match-run',stop=false){
    const input={...neutralFrame(),hook:reason==='hook-tug'};
    Object.assign(self,{hookState,hookedPlayer});
    steer({...scene,gameTick:tick},{reason,stop,inputs:[input]});
    return input.hook;
  }
  assert.equal(step(50,0,-1,'hook-tug'),true);
  assert.equal(step(52,4),true);
  scene.memory.track.id=4;
  assert.equal(step(54,5,3),true);
  assert.equal(step(56,5,3),true);
  assert.equal(step(58,5,3),false);
  step(130,0,-1,'hook-tug');
  assert.equal(step(132,5,3),false); // intercepted
  assert.equal(step(134,5),false); // wall
  assert.equal(step(134,5,4,'watch',true),false);
  scene.mode.allowHook=false;
  assert.equal(step(136,4),false);
});

test('only a confirmed heart invites one companion to keep its distance on the lobby floor',()=>{
  const buddies=[0,FIRST,FIRST+1].map((id,i)=>({...tee(id,320+i*280),
    position:{x:320+i*280,y:6289},grounded:true,velocity:{x:0,y:0},hookedPlayer:-1}));
  const [person,me,other]=buddies;
  const react=createSocial();
  Object.assign(person,{emoticon:ICON.heart,emoticonTick:100});
  const game=tick=>({tick,phase:2,game:'math',since:50,mask:3});
  react(game(100),buddies);
  const look=react(game(134),buddies);
  assert.equal(look.actor,me.id);
  const wait=tick=>({tick,phase:3,game:'',since:180,mask:3});
  const move=(f=wait(192),actor=me)=>{
    const input=neutralFrame();
    gesture(f,actor,buddies,look,input);
    return input.direction;
  };
  assert.equal(move(),0);
  Object.assign(me,{emoticon:ICON.heart,emoticonTick:135});
  assert.equal(move(),-1);
  assert.equal(move(wait(192),other),0);
  assert.equal(move(game(150)),0);
  assert.equal(move(wait(256)),0);
  person.position.x=510;
  assert.equal(move(),0);
  person.position.x=550;
  assert.equal(move(),1);
  other.position.x=644;
  assert.equal(move(),0);
  me.position.y=person.position.y=5841;
  assert.equal(move(),0);
  assert.equal(react({...game(320),since:310},buddies),null);
});

test('a cow guide must witness the question and the cow, then face the right way before replying',()=>{
  for(const side of [-1,1]){
    const react=createSocial();
    const asker={...tee(0,0),emoticon:ICON.question,emoticonTick:130};
    const bot={...tee(FIRST,100*side),captureTick:0,velocity:{x:2560*side,y:0}};
    const far={...tee(FIRST+1,1700*side),captureTick:0,velocity:{x:2560*side,y:0}};
    const cow={...tee(63,2048*side),teeLabel:'cow',skin:'giraffe'};
    const people=[asker,far,bot,cow];
    const frame=tick=>({tick,phase:2,game:'cow',since:100,mask:3});
    const step=tick=>react(frame(tick),people);
    step(130);
    assert.equal(step(168),null); // The far tee sees the cow but missed the question.
    bot.position.x=1060*side;
    const look=step(210),input={...neutralFrame(),jump:true};
    assert.equal(look.actor,bot.id);
    assert.equal(gesture(frame(210),bot,people,look,input,'approach'),null);
    assert.equal(input.direction,-side);
    assert.equal(input.jump,false);
    bot.position.x=270*side;
    bot.velocity.x=-2560*side;
    assert.equal(step(296),null);
    bot.velocity.x=2048*side;
    const reply=step(306);
    assert.equal(gesture(frame(306),bot,people,reply,neutralFrame(),'search-cow'),ICON.eyes);
    assert.equal(gesture(frame(308),bot,people,step(308),neutralFrame(),'search-cow'),null);
  }
});

test('an unanswered request for directions expires with the cow round',()=>{
  const react=createSocial(),players=party();
  Object.assign(players[0],{emoticon:ICON.question,emoticonTick:310});
  react({tick:310,since:260,phase:2,game:'cow',mask:7},players);
  assert.equal(react({tick:352,since:350,phase:3,game:'',mask:7},players),null);
});

test('an asker inside the cow hammer sweep gets room, without suppressing a safe swing',()=>{
  const me={...tee(FIRST,100),weapon:0};
  const asker={...tee(0,155),emoticon:ICON.question,emoticonTick:180};
  function swing(targetX){
    const input={fire:true,targetX,targetY:0};
    hammerButton({game:'cow',since:100,tick:240},me,[asker,me],{},input);
    return input.fire;
  }
  assert.equal(swing(85),false);
  assert.equal(swing(-85),true);
  asker.emoticonTick=95;
  assert.equal(swing(85),true);
});

test('a late cow question cannot trigger an uninformed directional reply',()=>{
  const react=createSocial(),players=party();
  const frame=tick=>({tick,since:100,phase:2,game:'cow',mask:7});
  react(frame(120),players);
  react(frame(180),players);
  players[0]={...players[0],emoticon:ICON.question,emoticonTick:270};
  let acknowledged=false;
  for(let tick=270;tick<=390;tick+=2){
    const look=react(frame(tick),players);
    assert.notEqual(look?.reason,'reply');
    if(look?.reason==='too-late')acknowledged=look.icon===ICON.pause;
  }
  assert.ok(acknowledged);
});

function liftScene(){
  const person={...tee(0,145),position:{x:145,y:849},velocity:{x:0,y:0},grounded:true,
    emoticon:ICON.wow,emoticonTick:126};
  const helper={...tee(FIRST,150),position:{x:150,y:709},velocity:{x:0,y:-1280},grounded:false,
    hookState:0,hookedPlayer:-1,allowHook:true};
  const players=[person,helper],react=createSocial();
  const frame=tick=>({tick,since:100,game:'flood',phase:2,mask:1});
  return {person,helper,players,frame,react};
}

test('a flood lift needs an open shaft, a recent request and a stationary, grounded partner',()=>{
  for(const block of ['overhang','stander','passing','jump','off','quiet','late']){
    const {person,helper,players,react,frame}=liftScene();
    if(block==='overhang')person.position.x=210;
    if(block==='stander')players.push({...tee(1,152),position:{x:152,y:780}});
    if(block==='passing')person.velocity.x=2000;
    if(block==='jump')person.grounded=false;
    if(block==='off')helper.allowHook=false;
    if(block==='quiet')person.emoticonTick=0;
    if(block==='late')person.emoticonTick=164;
    for(let t=126;t<198;t+=2){
      if(block==='late'&&t<164)continue;
      assert.ok(!react(frame(t),players)?.lift,block);
    }
  }
});

test('a rescuer signals only after lifting the asker past the underside of the ledge',()=>{
  const {person,helper,players,react,frame}=liftScene();
  const act=t=>{
    const input=neutralFrame();
    const note=gesture(frame(t),helper,players,react(frame(t),players),input,'rise-beside-ledge');
    return [!!input.hook,note];
  };
  assert.deepEqual(act(126),[false,null]);
  assert.deepEqual(act(134),[true,null]);
  helper.hookedPlayer=0;
  assert.deepEqual(act(136),[true,null]);
  helper.position.y=615;
  person.position.y=750;
  assert.deepEqual(act(144),[true,null]);
  person.position.y=729;
  assert.deepEqual(act(146),[true,ICON.wow]);
  assert.deepEqual(act(148),[true,null]);
  person.position.y=582;
  helper.position.y=540;
  assert.deepEqual(act(152),[false,null]);
  assert.equal(react({...frame(154),phase:3,since:153,game:''},players),null);
});

test('a missed or intercepted lift is not a greeting and does not rethrow',()=>{
  for(const id of [1,-1]){
    const {helper,players,react,frame}=liftScene();
    react(frame(126),players);
    const look=react(frame(134),players);
    assert.equal(look.actor,FIRST);
    helper.hookedPlayer=id;
    const input=neutralFrame();
    assert.equal(gesture(frame(id<0?140:136),helper,players,look,input,'rise-beside-ledge'),null);
    assert.ok(!input.hook);
  }
});

test('only an active request in the open shaft delays the turn onto the first ledge',()=>{
  const {person,helper,players}=liftScene();
  const low={y:672,center:272,side:-1};
  const mode={microgameId:'flood',startedAt:2000};
  helper.position={x:167,y:630};
  helper.velocity={x:1024,y:-1792};
  const run=()=>{
    const plan={reason:'land-on-ledge',inputs:[{direction:1}]};
    steer({self:helper,players,mode,memory:{ledge:low}},plan);
    return plan.inputs[0].direction;
  };
  assert.equal(run(),-1);
  helper.velocity.x=-512;
  assert.equal(run(),0);
  person.position.x=211;
  assert.equal(run(),1);
  person.position.x=145;
  person.emoticonTick=95;
  assert.equal(run(),1);
  person.emoticonTick=126;
  helper.velocity.y=-512;
  assert.equal(run(),1);
  helper.velocity.y=-1792;
  person.position.y=728;
  assert.equal(run(),1);
  person.position.y=849;
  helper.allowHook=false;
  assert.equal(run(),1);
});

test('flood climbers take separate sides, then brake clear of a player on the top platform',()=>{
  const actor=id=>({...tee(id,272),position:{x:272,y:849},velocity:{x:0,y:0},grounded:true});
  const players=[actor(FIRST),actor(FIRST+1)];
  const run=(self,ledge,reason)=>{
    const plan={inputs:[neutralFrame()],reason};
    steer({self,players,mode:{microgameId:'flood'},memory:{ledge}},plan);
    return plan.inputs[0].direction;
  };
  const low={y:672,center:272};
  assert.deepEqual(players.map(bot=>run(bot,low,'clear-overhang')),[-1,1]);
  const high={y:416,center:368};
  for(const bot of players)bot.position={x:368,y:401};
  assert.deepEqual(players.map(bot=>run(bot,high,'on-ledge')),[-1,1]);
  const guest=actor(1);
  guest.position={x:304,y:401};
  players.push(guest);
  assert.equal(run(players[0],high,'on-ledge'),1);
  players[0].position.x=412;
  players[0].velocity.x=2560;
  assert.equal(run(players[0],high,'on-ledge'),0);
});

test('ninja eases three seconds after the last player falls even if someone joined to watch',()=>{
  const out=[0,0,0,0,0,0,0,0,0,63,1620],watch=[1,0,0,0,0,0,0,0,0,0,0];
  const live=[...watch,600,760],bot=[FIRST,...live.slice(1)],ninja=[63,...live.slice(1)];
  const ease=(tick,...guests)=>ninjaAudience({since:1000,tick,players:[...guests,bot,ninja]});
  assert.equal(ease(1770,out,watch),false);
  assert.equal(ease(1771,out,watch),true);
  assert.equal(ease(1771,out,live),false);
  assert.equal(ease(1002,watch),false);
  assert.equal(ease(1771,watch),true);
});

test('same hook, different reactions, with one short turn and a fresh cooldown per round',()=>{
  for(const [slot,expected] of ['hook','hammer','hammer','evade','evade'].entries()){
    const select=createExchange(),me={...tee(FIRST+slot,53),grounded:true,allowHook:true,
      weapon:0,attackTick:0,hookedPlayer:-1};
    const h={...tee(0,0),hookedPlayer:me.id};
    const players=[h,me,tee(FIRST+(slot+1)%5,220)];
    const frame=tick=>({tick,since:100,phase:2,mask:31,game:'ninjasurvival'});
    assert.equal(select(frame(160),players),null);
    const tick=160+PROFILES[slot].delay;
    const turn=select(frame(tick),players);
    assert.equal(turn.actor,me.id);
    const input=neutralFrame();
    assert.equal(exchange(frame(tick),turn,players[2],players,input),undefined);
    assert.equal(exchange(frame(tick),turn,me,players,input),expected);
    assert.equal(!!input.fire,expected==='hammer');
    assert.equal(!!input.hook,expected==='hook');
    assert.equal(select(frame(240),players),null);
    assert.equal(select({...frame(250),phase:3},players),null);
  }
});

test('a voluntary tug waits for activity, avoids a bystander and releases after contact',()=>{
  const select=createExchange(),me={...tee(FIRST,0),grounded:true,allowHook:true,hookedPlayer:-1};
  const h={...tee(0,150),velocity:{x:900},hookedPlayer:-1,attackTick:0};
  const frame=tick=>({tick,since:100,phase:2,mask:1,game:'ninjasurvival'});
  const crowd=[h,me];
  for(const tick of [100,300,320])assert.equal(select(frame(tick),crowd),null);
  h.attackTick=324;
  select(frame(324),crowd);
  const turn=select(frame(334),crowd);
  assert.equal(turn.proactive,true);
  assert.equal(exchange(frame(334),turn,me,[...crowd,tee(1,80)],neutralFrame()),undefined);
  assert.equal(exchange(frame(336),turn,me,crowd,neutralFrame()),'hook');
  me.hookedPlayer=0;
  assert.equal(exchange(frame(338),turn,me,crowd,neutralFrame()),'hook');
  assert.equal(exchange(frame(344),turn,me,crowd,neutralFrame()),undefined);
});

test('an incoming Ninja and a phase change both interrupt a counter',()=>{
  const select=createExchange(),me=tee(FIRST,80),h={...tee(0,0),hookedPlayer:me.id};
  const step=(tick,game,more=[])=>select({tick,since:100,phase:2,mask:1,game},[h,me,...more]);
  step(160,'ninjasurvival');
  assert.ok(step(170,'ninjasurvival'));
  assert.equal(step(172,'ninjasurvival',[{...tee(63,200),teeLabel:'Ninja'}]),null);
  assert.equal(step(174,'simon'),null);
});

test('free aim breaks eye contact, but never changes a Simon input or live hook',()=>{
  const me={...tee(FIRST,0),hookedPlayer:-1},people=[tee(0,100),me];
  const idle=tick=>{
    const input=neutralFrame();
    gesture({tick,phase:1},me,people,null,input);
    return input;
  };
  assert.equal(idle(2).targetY,0);
  assert.notEqual(idle(82).targetY,0);
  for(const hook of [true,false]){
    const input={targetX:12,targetY:-150,hook},before={...input};
    gesture({tick:82,phase:2},me,people,null,input,hook?'watch-landing':'simon');
    assert.deepEqual(input,before);
  }
});

test('blockfight invites use a single duel target, without rewriting the rest of the match',()=>{
  const select=createExchange(),me=tee(FIRST+1,0),h={...tee(0,75),hookedPlayer:me.id};
  const frame=tick=>({tick,since:50,phase:2,mask:3,game:'blockfight'});
  const people=[h,me,tee(FIRST,300)];
  select(frame(80),people);
  const duel=select(frame(86),people);
  const scene={players:people,self:me,mode:{microgameId:'blockfight'},gameTick:86};
  assert.equal(respond(scene,duel),'challenge');
  assert.deepEqual(scene.players,[me,h]);
  assert.equal(select(frame(146),people),null);
});

test('only the lead pair starts the cow sweep before landing',()=>{
  for(const roomSeat of [0,1,2,3]){
    const scene={self:{...tee(FIRST+roomSeat,13680),position:{x:13680,y:4400},velocity:{x:0,y:0}},
      mode:{microgameId:'cow'},memory:{roomSeat},gameTick:200};
    const plan={reason:'locate-cow',inputs:[neutralFrame()]};
    steer(scene,plan);
    assert.equal(plan.inputs[0].direction,[-1,1,0,0][roomSeat]);
    assert.ok(!plan.inputs[0].fire);
  }
});

test('a continuous counter request is counted once and never implies a hit',async()=>{
  const {summarize}=require('../scripts/analyze-companions.cjs');
  const events=[],record=monitor(e=>events.push('[companions] '+JSON.stringify(e)));
  const f={mask:1,humans:1,game:'ninjasurvival',phase:2,since:10,round:1,players:[]};
  for(const tick of [10,12,14])record({...f,tick},[[FIRST,'counter-hook','']],0);
  record({...f,tick:16,phase:3,round:2},[],0);
  const {total}=await summarize(events);
  assert.equal(total['counter-hook'],1);
  assert.equal(total.hooksByBots,0);
  assert.equal(total.twoWayRounds,0);
});

test('a credited cow hit leads to a jump and a second upward swing, with room for reload',()=>{
  const cow={...tee(63,13680),teeLabel:'cow',skin:'giraffe',velocity:{x:0,y:-1800}};
  cow.position.y=4460;
  const self={...tee(FIRST+1,13650),velocity:{x:0,y:0},attackTick:100,weapon:0,grounded:true};
  self.position.y=4497;
  const memory={captured:true};
  const step=t=>{
    const plan={reason:'make-room',inputs:[neutralFrame()]};
    steer({self,memory,players:[self,cow],mode:{microgameId:'cow'},gameTick:t},plan);
    return plan.inputs[0];
  };
  assert.ok(!step(102).fire);
  assert.ok(step(110).jump);
  self.grounded=false;
  const hit=step(120);
  assert.ok(hit.fire&&hit.targetY<0&&!hit.hook);
  cow.position.y=4497;
  self.position.y=4435;
  assert.ok(!step(138).fire);
  cow.skin='default';
  assert.ok(!step(150).fire);
});

test('runners sharing a starting position can take different vertical routes',()=>{
  const start=(slot,game)=>{
    const self={...tee(FIRST+slot,530),grounded:true,velocity:{x:2560,y:0}};
    self.position.y=game==='gettoend'?7985:11057;
    const peer={...self,id:FIRST+4};
    const plan={reason:'toward-finisher',inputs:[{...neutralFrame(),direction:1}]};
    steer({self,players:[self,peer],memory:{},goal:{finisher:{x:1400}},
      mode:{microgameId:game,round:0},gameTick:310},plan);
    return plan.inputs[0];
  };
  for(const game of ['gettoend','reachendnade1']){
    assert.ok(start(0,game).jump);
    assert.ok(!start(1,game).jump);
  }
  assert.equal(start(2,'reachendnade1').direction,0);
});

test('a player waiting by the cow changes Echo’s next move',()=>{
  const self={...tee(FIRST+2,13650),velocity:{x:0,y:0},grounded:true,weapon:0,attackTick:10};
  const cow={...tee(63,13680),teeLabel:'cow',skin:'giraffe',velocity:{x:0,y:0}};
  const human={...tee(0,13610),velocity:{x:0,y:0}};
  for(const p of [self,cow,human])p.position.y=4497;
  function step(players){
    const plan={inputs:[neutralFrame()]};
    steer({self,players,gameTick:90,memory:{captured:true},mode:{microgameId:'cow'}},plan);
    return plan.inputs[0];
  }
  assert.ok(!step([self,cow]).fire);
  assert.ok(step([self,cow,human]).fire);
});

test('a scout can jump past a runner and keep its heading while the cow is out of view',()=>{
  const self={...tee(FIRST,13450),grounded:true,velocity:{x:-2560,y:0}};
  self.position.y=4497;
  const scene={self,players:[self],mode:{microgameId:'cow'},memory:{roomSeat:0,searchDir:-1}};
  const plan={reason:'search-cow',inputs:[neutralFrame()]};
  steer(scene,plan);
  assert.ok(plan.inputs[0].jump);
  self.grounded=false;
  const airborne={reason:'locate-cow',inputs:[neutralFrame()]};
  steer(scene,airborne);
  assert.equal(airborne.inputs[0].direction,-1);
  assert.equal(airborne.inputs[0].fire,false);
});

// Real units for the short survival exchanges. The server withholds
// private controls and supplies only the visible movement and hook state.
const openMap={clear:()=>true};
const climber=(id,x,y)=>({...tee(id,x),position:{x,y},velocity:{x:0,y:-1700},
  allowHook:true,grounded:false,hookState:0,hookedPlayer:-1,attackTick:0,angle:0,jumped:1});
const survivalFrame=(tick,game='flood',since=100)=>({phase:2,mask:31,game,since,tick,shots:[]});

test('a lower climber can drag an active tee but never cancel its own jump or lift a target by accident',()=>{
  const me=climber(58,493,689),h=climber(0,540,536);
  const select=createExchange(),players=[h,me];
  const step=t=>select(survivalFrame(t),players,null,openMap);
  assert.equal(step(150),null);
  assert.equal(step(156),null); // upward speed alone could be a shove
  h.attackTick=158;
  assert.equal(step(158),null);
  const turn=step(162);
  assert.equal(turn.tactic,'drag');
  const act=t=>{
    const input={...neutralFrame(),jump:true,direction:-1};
    const action=exchange(survivalFrame(t),turn,me,players,input,openMap);
    assert.ok(input.jump&&input.direction===-1);
    return {input,action};
  };
  const {input,action}=act(162);
  assert.ok(input.hook&&input.targetY< -153);
  assert.equal(action,'hook');
  me.hookedPlayer=0;
  assert.equal(act(164).action,'hook');
  assert.equal(act(174).action,undefined);
  me.hookedPlayer=-1;
  assert.equal(step(178),null);
  assert.equal(step(217),null);
  assert.equal(step(219),null);
  h.position.y=810;
  const fresh=createExchange();
  for(let t=160;t<230;t+=2)assert.equal(fresh(survivalFrame(t),players,null,openMap),null);
});

test('a public call for a lift and a blocked shaft both preempt a prank',()=>{
  const me=climber(58,530,684),h={...climber(0,505,534),attackTick:113};
  const frame=survivalFrame(182);
  const input=neutralFrame();
  const take=(more=[],map=openMap)=>{
    const select=createExchange();
    const players=[h,me,...more];
    select(survivalFrame(176),players,null,map);
    return select(frame,players,null,map);
  };
  assert.equal(take([climber(1,517,607)]),null);
  assert.equal(take([],{clear:()=>false}),null);
  const turn=take();
  assert.equal(turn.tactic,'drag');
  assert.equal(exchange(frame,turn,me,[h,me,climber(1,519,605)],input,openMap),undefined);
  assert.equal(input.hook,false);
  h.emoticon=ICON.wow;h.emoticonTick=122;
  assert.equal(take(),null);
});

test('a visible grenade crossing the line can prompt a throw, a covered or receding one cannot',()=>{
  const {opening}=require('../server/companions/survival.cjs');
  const frame={...survivalFrame(360,'bombrain'),shots:[[3,675,6150,675,6200,675,6250,675,6295]]};
  const me=climber(59,520,6289),target={...climber(0,760,6289),grounded:true};
  assert.equal(opening(frame,me,target,openMap,false),'crossing');
  assert.equal(opening(frame,me,target,{clear:()=>false},false),null);
  assert.equal(opening({...frame,shots:[[3,675,6270,675,6230,675,6200]]},me,target,openMap,false),null);
  assert.equal(opening({...frame,shots:[[3,675,5010,675,6190,675,6295]]},me,target,openMap,false),null);
  assert.equal(opening({...frame,shots:[[3,845,6150,845,6200,845,6289]]},me,target,openMap,false),null);
  assert.equal(opening({...frame,shots:[]},me,target,openMap,true),'return');
});

test('only a recent opponent can draw the same tee back next round, until a truce, timeout or seat change',()=>{
  function meet(mode){
    const select=createExchange(),bot=climber(58,520,6289);
    const h=climber(0,760,6289);
    select(survivalFrame(165,'bombrain'),[{...h,hookedPlayer:58},bot],null,openMap);
    const friend=mode==='heart'?{...h,emoticon:ICON.heart,emoticonTick:297}:h;
    select({...survivalFrame(300,'',289),phase:3},mode==='left'?[bot]:[friend,bot],null,openMap);
    const since=mode==='late'?3000:640;
    const people=[{...h,id:mode==='other'?1:0,attackTick:since+204},bot];
    const step=tick=>select(survivalFrame(tick,'bombrain',since),people,null,openMap);
    step(since+204);
    const turn=step(since+208);
    if(turn){
      assert.equal(turn.actor,58);
      const input=neutralFrame();
      assert.equal(exchange(survivalFrame(since+208,'bombrain',since),turn,bot,people,input,openMap),'hook');
      step(since+210);
      assert.equal(select(survivalFrame(since+910,'bombrain',since+707),
        [{...h,attackTick:since+908},bot],null,openMap),null);
      assert.equal(select(survivalFrame(since+916,'bombrain',since+707),
        [{...h,attackTick:since+908},bot],null,openMap),null);
    }
    return turn;
  }
  assert.ok(meet('recent').rematch);
  for(const mode of ['late','heart','left','other'])assert.equal(meet(mode),null);
});

test('a single midair peer exchange gives way to the next active guest',()=>{
  const a=climber(58,360,697),b=climber(59,415,580),guest=climber(0,540,630);
  const people=[a,b,guest];
  const select=createExchange();
  const step=t=>select(survivalFrame(t),people,null,openMap);
  step(177);
  const turn=step(181);
  assert.equal(turn.human,b.id);
  assert.equal(exchange(survivalFrame(181),turn,a,people,neutralFrame(),openMap),'hook');
  step(183);
  assert.equal(step(229),null);
  guest.attackTick=232;
  step(232);
  assert.equal(step(236).human,guest.id);
});

// The target was running towards Rex, then braked. Another tee just
// beyond the lead point intercepted this throw in a two-guest session.
test('a bystander beyond the predicted intercept or falling into the line cancels the cast',()=>{
  const {lineUp}=require('../server/companions/survival.cjs');
  const bot=climber(59,695,6289),h=climber(0,446,6289);
  h.velocity={x:12*256,y:0};
  const other=climber(1,474,6289);
  other.velocity={x:-7*256,y:0};
  const actors=[bot,h,other];
  assert.equal(lineUp(bot,h,actors,openMap),null);
  other.position.y=6227;other.velocity.y=12*256;
  assert.equal(lineUp(bot,h,actors,openMap),null);
  other.velocity.y=-12*256;
  assert.deepEqual(lineUp(bot,h,actors,openMap),{x:-213,y:0});
});

test('a mutual hook earns a single personal reaction, with no reaction across the round boundary',()=>{
  function tangle(slot,end){
    const react=createSocial(),bot=climber(FIRST+slot,440,6289),h=climber(0,643,6289);
    const actors=[bot,h],heard=[];
    for(let tick=140;tick<=200;tick+=2){
      const f=survivalFrame(tick,'bombrain');
      const both=tick>=150;
      if(end&&tick>=154)Object.assign(f,{phase:3,since:154,game:''});
      const look=react(f,[{...bot,hookedPlayer:both?0:-1},{...h,hookedPlayer:bot.id}]);
      if(look?.at===tick&&look.reason==='tangle')heard.push([look.actor,look.icon]);
    }
    return heard;
  }
  for(const [slot,icon] of [ICON.music,ICON.devil,ICON.sorry,ICON.eyes,ICON.shock].entries())
    assert.deepEqual(tangle(slot,false),[[FIRST+slot,icon]]);
  assert.deepEqual(tangle(1,true),[]);
});

test('a cast counts only once, wrong and delayed attachments cannot confirm a counter',async()=>{
  const {summarize}=require('../scripts/analyze-companions.cjs');
  const events=[],record=monitor(e=>events.push('[companions] '+JSON.stringify(e)));
  const start={humans:2,mask:3,round:1,since:100,phase:2,game:'flood'};
  function step(tick,target,action,finish=false){
    const p=(id,to=-1)=>[id,0,0,0,0,0,0,0,0,0,0,42,630,0,0,0,1,0,to>=0?5:0,to,1,0,0];
    const players=[p(0),p(1),p(58,target),p(59)];
    record({...start,tick,players,...(finish?{phase:3,round:2}:{})},
      [[58,action||'idle','',0,null,'drag']],0);
  }
  step(102,-1,'counter-hook');
  step(104,-1,'counter-hook');
  step(106,1);
  step(108,-1,'rematch-hook');
  step(110,0,'rematch-hook');
  step(112,0);
  step(114,-1,'invite-hook');
  step(126,0);
  step(128,-1,null,true);
  const {total}=await summarize(events);
  assert.equal(total.hooksByBots,3);
  assert.equal(total['counter-hook'],1);
  assert.equal(total.intercepted,1);
  assert.equal(total['counter-attached'],undefined);
  assert.equal(total['invite-attached'],undefined);
  assert.equal(total['rematch-attached'],1);
  assert.equal(total['drag-attached'],1);
});

test('same shelf, different approaches before the rain, never overwrite a live dodge',()=>{
  function movement(id,reason){
    const self={...climber(id,528,5841),velocity:{x:0,y:0},grounded:true};
    const guest=climber(0,720,5991);
    const plan={inputs:[neutralFrame()],reason};
    steer({self,players:[self,guest],mode:{microgameId:'bombrain',startedAt:2000},
      gameTick:172,memory:{}},plan);
    return plan.inputs[0];
  }
  assert.equal(movement(59,'watch-sky').direction,1);
  assert.equal(movement(61,'watch-sky').direction,-1);
  assert.equal(movement(60,'watch-sky').jump,true);
  assert.equal(movement(62,'watch-sky').direction,0);
  assert.equal(movement(59,'dodge-bombs').direction,0);
});

test('a lower shelf wait interrupts takeoff, never speeds a safe landing and ends on a missed jump',()=>{
  const {opening}=require('../server/companions/survival.cjs');
  const setup=()=>{
    const me={...climber(58,656,657),grounded:true,velocity:{x:0,y:0}};
    const h={...climber(0,655,555),attackTick:168,velocity:{x:0,y:1900}};
    const players=[me,h];
    const select=createExchange();
    const step=tick=>{
      const f=survivalFrame(tick);
      const turn=select(f,players,null,openMap);
      const input={...neutralFrame(),jump:true};
      const action=exchange(f,turn,me,players,input,openMap);
      return {turn,input,action};
    };
    return {me,h,step};
  };
  const {me,h,step}=setup();
  assert.equal(opening(survivalFrame(180),me,h,openMap,true),null);
  const ready=step(182);
  assert.ok(ready.turn.wait);
  assert.equal(ready.input.jump,false);
  assert.equal(ready.input.hook,false);
  h.velocity.y=-2300;h.position.y=553;
  const pull=step(204);
  assert.equal(pull.action,'hook');
  assert.ok(pull.input.targetY<0);
  me.hookedPlayer=0;
  assert.ok(step(206).input.hook);
  assert.ok(step(216).input.jump);
  const missed=setup();
  assert.equal(missed.step(188).input.jump,false);
  const expired=missed.step(216);
  assert.equal(expired.turn,null);
  assert.ok(expired.input.jump&&!expired.input.hook);
});

test('a heart cancels a queued drag and an actual new attack can restart the exchange',()=>{
  const select=createExchange();
  const me=climber(58,430,640),h={...climber(0,520,505),attackTick:128};
  const step=(tick,extra)=>select(survivalFrame(tick),[me,{...h,...extra}],null,openMap);
  step(135);
  const heart={emoticon:ICON.heart,emoticonTick:137};
  assert.equal(step(138,heart),null);
  assert.equal(step(150,heart),null);
  const response={...heart,hookedPlayer:me.id};
  assert.equal(step(158,response),null);
  const turn=step(168,response);
  assert.equal(turn.actor,me.id);
  assert.equal(turn.proactive,false);
});

// A guest and a small cast on the known lobby floor. Keep the preceding
// game separate so the tests exercise the actual transition and cooldowns.
function betweenGames(ids,active=true){
  const social=createSocial();
  const people=[0,...ids].map((id,i)=>({...tee(id,0),position:{x:470+185*i,y:6289},
    grounded:true,velocity:{x:0,y:0},jumped:0,angle:0,hookedPlayer:-1,hookState:0,allowHook:true,attackTick:0}));
  const [guest,...bots]=people;
  function sample(tick,phase=3){
    const f={phase,tick,round:3,since:phase===2?1800:2000,mask:ids.reduce((m,id)=>m|1<<(id-FIRST),0)};
    const look=social(f,people.map(p=>({...p})));
    const moves=bots.filter(b=>people.includes(b)).map(bot=>{
      const input=neutralFrame();
      const icon=gesture(f,bot,people,look,input,undefined,openMap);
      if(icon!=null)Object.assign(bot,{emoticon:icon,emoticonTick:tick+1});
      return {id:bot.id,icon,input};
    });
    return {look,moves};
  }
  sample(1800,2);
  if(active)guest.attackTick=1996;
  sample(1998,2);
  return {sample,people,guest,bots};
}

test('all seats get independent strides while a single bot handles the invitation',()=>{
  const {sample,bots,people}=betweenGames([58,59,60,61,62]);
  const memory=bots.map(()=>({}));
  const starts=new Map(),icons=[];
  let late=0;
  for(let t=2000;t<2104;t+=2){
    const {moves,look}=sample(t);
    for(const {id,icon,input} of moves){
      playAround({tick:t,since:2000,phase:3},bots[id-FIRST],people,look,input,memory[id-FIRST],openMap);
      if(input.direction&&!starts.has(id))starts.set(id,t);
      if(icon!=null)icons.push([id,icon,look.reason]);
      if(t>=2076&&input.direction)late++;
    }
  }
  assert.equal(starts.size,5);
  assert.ok(new Set(starts.values()).size>=3);
  assert.ok(late>0);
  assert.equal(icons.length,1);
  assert.equal(icons[0][1],PROFILES[icons[0][0]-FIRST].hello);
  assert.equal(icons[0][2],'invite');
  for(const {input} of sample(2110,2).moves)assert.deepEqual(input,neutralFrame());
});

test('an idle respawn, sleep request and an empty seat cannot attract an invitation or a pull',()=>{
  for(const mode of ['idle','sleep','leave']){
    const {sample,guest,people}=betweenGames([58,61],mode!=='idle');
    if(mode==='sleep')Object.assign(guest,{emoticon:ICON.sleep,emoticonTick:1955});
    for(let t=2000;t<2076;t+=2){
      if(t===2004)guest.angle=402;
      if(mode==='leave'&&t===2016)people.shift();
      for(const move of sample(t).moves){
        assert.equal(move.icon,null);
        assert.equal(move.input.hook,false);
      }
    }
  }
});

test('a short lobby tug cannot cross a bystander, a shelf, a truce or a phase boundary',()=>{
  for(const condition of ['open','shelf','busy','truce','task']){
    const {sample,people,guest,bots}=betweenGames([58]);
    if(condition==='shelf')bots[0].position={x:528,y:5841};
    if(condition==='busy')people.push({...guest,id:2,position:{x:530,y:6289},attackTick:0});
    if(condition==='truce')Object.assign(guest,{emoticon:ICON.heart,emoticonTick:1870});
    const pulls=[];
    for(let t=2000;t<2078;t+=2){
      if(pulls.length)Object.assign(bots[0],{hookedPlayer:0,hookState:5});
      const {input}=sample(t,condition==='task'&&t>=2024?2:3).moves[0];
      if(input.hook)pulls.push(t);
      if(condition==='shelf')assert.ok(input.direction>=0);
    }
    if(condition==='open')assert.ok(pulls.length>=1&&pulls.length<=3);
    else assert.deepEqual(pulls,[]);
  }
});

test('a low jump keeps a tag possible, but an occupied lane or a high platform cancels it',()=>{
  for(const mode of ['low','shelf','blocked','rest','late']){
    const {sample,bots:[me],guest,people}=betweenGames([58]);
    Object.assign(guest,{position:{x:470,y:6220},grounded:false,velocity:{x:640,y:512}});
    if(mode==='shelf')guest.position.y=6097;
    const shots=[];
    for(let t=2000;t<2076;t+=2){
      if(t===2016){
        if(mode==='blocked')people.push({...me,id:2,position:{x:560,y:6256}});
        if(mode==='rest')Object.assign(guest,{emoticon:ICON.sleep,emoticonTick:t});
        if(mode==='late')guest.position.y=6100;
      }
      const {input}=sample(t).moves[0];
      if(input.hook){
        shots.push(t);
        assert.ok(input.targetX<0&&input.targetY<0);
        Object.assign(me,{hookedPlayer:0,hookState:5});
      }
    }
    if(mode==='low')assert.ok(shots.length>=1&&shots.length<=3);
    else assert.deepEqual(shots,[],mode);
  }
});

test('jump cadence belongs to the individual and never retriggers a held button',()=>{
  const collect=(id,improvise)=>{
    const memory={improvise,beat:1},press=[];
    const self={...tee(id,530),velocity:{x:0,y:-300},jumped:0};
    for(let t=10;t<100;t+=2){
      const plan={reason:'climb',inputs:[{...neutralFrame(),direction:-1,jump:true}]};
      self.jumped=t>=16&&t<=26?1:0;
      steer({self,mode:{microgameId:'superjump'},memory,gameTick:t},plan);
      assert.equal(plan.inputs[0].direction,-1);
      if(plan.inputs[0].jump)press.push(t);
    }
    assert.ok(press.length>1);
    assert.ok(press.every((t,i)=>!(t>=16&&t<=26)&&(!i||t-press[i-1]>=4)));
    return press;
  };
  const nova=collect(61,false),echo=collect(60,false),careless=collect(60,true);
  assert.ok(nova.length>echo.length&&echo.length>careless.length);
  assert.deepEqual(collect(61,false),nova);
});

test('two overlapping runners separate without both braking and a lone runner keeps going',()=>{
  for(const [game,dir] of [['reachendnade1',1],['reachendnade2',-1]]){
    const runners=[59,61].map(id=>({...tee(id,5300),position:{x:5300,y:11057},
      velocity:{x:2560*dir,y:0},grounded:true,weapon:0}));
    const step=(self,players,tick,memory)=>{
      const plan={reason:'toward-finisher',inputs:[{...neutralFrame(),direction:dir}]};
      steer({self,players,memory,goal:{finisher:{x:5300+dir*1800}},mode:{microgameId:game},gameTick:tick},plan);
      return plan.inputs[0];
    };
    const memory={beat:2};
    const rex=step(runners[0],runners,210,memory);
    assert.equal(rex.direction,0);assert.ok(rex.fire);
    assert.equal(step(runners[1],runners,210,{}).direction,dir);
    assert.equal(step(runners[0],[runners[0]],212,memory).direction,dir);
    assert.equal(step(runners[0],runners,232,memory).direction,dir);
  }
});

test('a late grenade shot gets closer to takeoff on retries and does not delay a fresh round',()=>{
  const memory={improvise:true,beat:2};
  const self={...tee(60,530),velocity:{x:0,y:0}};
  const delays=[];
  for(const tick of [110,180,250,320]){
    memory.fireTick=tick+2;
    const plan={reason:'grenade-jump',inputs:[{...neutralFrame(),wantedWeapon:4,jump:true}]};
    steer({self,mode:{microgameId:'grenadejump'},memory,gameTick:tick},plan);
    delays.push(memory.fireTick-tick);
    assert.equal(plan.inputs[0].wantedWeapon,4);
    assert.ok(plan.inputs[0].jump&&!plan.inputs[0].fire);
  }
  assert.deepEqual(delays,[10,6,2,2]);
  const fresh={fireTick:432};
  steer({self,mode:{microgameId:'grenadejump'},memory:fresh,gameTick:430},
    {reason:'grenade-jump',inputs:[neutralFrame()]});
  assert.equal(fresh.fireTick,432);
});

test('a busy player can run out of typing time, while a quiet opening allows one real submission',()=>{
  const {createMicrogameRuntime}=require('../policy/microgame-policy.cjs');
  const runtime=createMicrogameRuntime();
  const play=(stopAt,improvise=true)=>{
    const memory={improvise,beat:2},times=[];
    const mode={phase:'microgame',round:2,microgameId:'math',variant:'private-answer',startedAt:2000,
      maxAgeMs:5000,fresh:true,actionable:true,server:{round:2,microgameId:'math',privateAnswers:true}};
    const self={...tee(59,480),attackTick:0};
    for(let tick=130;tick<300;tick+=2){
      self.hookState=tick<stopAt?4:0;
      const plan=runtime.plan({mode,self,memory,players:[self],source:{kind:'microgame',at:2000,topic:'broadcast'},
        session:{known:true,key:'room/59',mapName:'WarioWare',mapCrc:-1594595859},quizTick:100,
        gameTick:tick,tick:tick+2,observedAt:tick*20});
      assert.ok(!plan.stop&&!plan.error);
      if(plan.reason==='answer-quiz')times.push(tick);
    }
    return times;
  };
  assert.deepEqual(play(190),[224]);
  assert.deepEqual(play(260),[]);
  assert.deepEqual(play(260,false),[194]);
});

test('when the only available tee has just used an icon, it can hop back at a question',()=>{
  const {sample,bots,guest}=betweenGames([61]);
  Object.assign(bots[0],{emoticon:ICON.eyes,emoticonTick:1990});
  const hops=[];
  for(let t=2000;t<2076;t+=2){
    if(t===2006)Object.assign(guest,{emoticon:ICON.question,emoticonTick:t});
    const {moves,look}=sample(t);
    assert.equal(moves[0].icon,null);
    if(moves[0].input.jump&&look?.reason==='hop')hops.push(t);
  }
  assert.equal(hops.length,1);
  assert.ok(hops[0]>=2020&&hops[0]<2050);
});

test('confirmed invitations and break motions are separate from requests, falls and task contacts',async()=>{
  const events=[],record=monitor(e=>events.push(e)),{summarize}=require('../scripts/analyze-companions.cjs');
  const frame=(tick,x,icon,action=[],hook=-1)=>{
    const p=[58,0,0,ICON.music,icon,0,0,-1,0,-1,0,x,6289,0,0,0,1,0,0,hook,0,0,0];
    record({humans:1,mask:1,tick,phase:3,game:'',since:14900,round:3,players:[[0,0],p]},action,0.2);
  };
  frame(14900,500,0);
  frame(14906,500,0,[[58,'idle','',null,'invite']]);
  frame(14912,720,0);
  frame(14920,720,0,[[58,'break-step','',null,'invite']]);
  frame(14922,732,14921,[[58,'break-hook','']]);
  frame(14924,755,14921,[],0);
  frame(14926,755,14921,[],0);
  frame(14976,755,14921);
  frame(15000,755,14921);
  const result=await summarize(events.map(e=>'[companions] '+JSON.stringify(e)));
  assert.deepEqual(result.breaks,{samples:1,active:1,seats:1,moved:1,tugs:1});
  assert.equal(result.health.invites,1);
  assert.equal(result.health.replies,0);
  assert.equal(result.total.rounds,0);
});

test('only a nearby scorer can celebrate and a new task cancels the gesture',()=>{
  for(const scenario of ['near','far','idle','next','question']){
    const guest=climber(0,420,6289),actor=climber(62,scenario==='far'?910:560,6289);
    const social=createSocial(),people=[guest,actor];
    const step=tick=>{
      const next=scenario==='next'&&tick>=122;
      const f={tick,since:next?122:100,mask:16,phase:2,game:next?'simon':'gettoend'};
      const look=social(f,people.map(p=>({...p})));
      const input=neutralFrame(),icon=gesture(f,actor,people,look,input,'run');
      assert.deepEqual(input,neutralFrame());
      return icon;
    };
    step(1); // The visitor entered before the current round.
    step(100);
    if(scenario!=='idle')guest.attackTick=118;
    actor.captureTick=118;
    step(120);
    if(scenario==='question')Object.assign(guest,{emoticon:ICON.question,emoticonTick:122});
    const sent=[];
    for(let t=122;t<=178;t+=2){
      const icon=step(t);
      if(icon!=null)sent.push(icon);
    }
    assert.deepEqual(sent,scenario==='near'?[ICON.shock]:scenario==='question'?[ICON.eyes]:[]);
  }
});

test('quiet survivors can initiate a close turn without drawing a runner into a nearby Ninja',()=>{
  for(const id of [60,61,62]){
    for(const danger of [true,false]){
      const actor={...climber(id,800,6289),grounded:true,velocity:{x:0,y:0}};
      const guest={...climber(1,696,6289),attackTick:304};
      const ninja={...climber(63,danger?420:1280,6289),teeLabel:'Ninja'};
      const select=createExchange(),people=[guest,actor,ninja];
      const step=t=>select(survivalFrame(t,'ninjasurvival'),people,null,openMap);
      step(304);
      const turn=step(326);
      if(danger){assert.equal(turn,null);continue;}
      assert.equal(turn.actor,id);
      assert.equal(turn.proactive,true);
      if(id===61){
        const dodge=neutralFrame();
        assert.equal(exchange(survivalFrame(turn.due,'ninjasurvival'),turn,actor,people,dodge,openMap),'evade');
        assert.equal(dodge.direction,1);
        assert.equal(dodge.hook,false);
      }
      const input=neutralFrame();
      const action=exchange(survivalFrame(338,'ninjasurvival'),turn,actor,people,input,openMap);
      assert.equal(action,'hook');
    }
  }
});

test('a vacated guest slot cannot pass its pending tug to a new arrival',()=>{
  const {sample,people,guest}=betweenGames([58]);
  const {look}=sample(2014);
  assert.ok(look.pause.tug);
  people.shift();
  sample(2016);
  people.unshift({...guest,attackTick:0});
  for(let tick=2018;tick<2078;tick+=2)
    assert.equal(sample(tick).moves[0].input.hook,false);
});

test('a single post-score tag needs the current receipt, an active guest and a clear shot',()=>{
  for(const game of ['math','grenadejump']){
    const select=createExchange(),actor={...climber(58,400,6289),captureTick:99};
    const guest={...climber(0,580,6289),velocity:{x:0,y:0},jumped:0};
    const pair=[actor,guest],frame=t=>survivalFrame(t,game);
    const step=(t,others=pair)=>select(frame(t),others.map(p=>({...p})),null,openMap);
    assert.equal(step(160),null);
    assert.equal(step(182),null);
    actor.captureTick=183;
    assert.equal(step(212),null);
    guest.attackTick=214;
    guest.velocity.y=-2400;
    assert.equal(step(214),null);
    guest.velocity.y=0;
    const blocked=[...pair,climber(2,480,6289)];
    assert.equal(step(218,blocked),null);
    assert.equal(step(222),null);
    const turn=step(232);
    assert.equal(turn.tactic,'tag');
    assert.equal(exchange(frame(232),turn,actor,blocked,neutralFrame(),openMap),undefined);
    const input=neutralFrame();
    assert.equal(exchange(frame(234),step(234),actor,pair,input,openMap),'hook');
    assert.ok(input.hook&&!input.fire);
    actor.hookedPlayer=0;
    for(const tick of [236,238,240])exchange(frame(tick),step(tick),actor,pair,neutralFrame(),openMap);
    assert.equal(exchange(frame(242),step(242),actor,pair,neutralFrame(),openMap),undefined);
    actor.hookedPlayer=-1;
    guest.hookedPlayer=58;
    for(const tick of [250,260,285,296])assert.equal(step(tick),null);
  }
});

test('a truce can cancel the pending post-score hook before the cast',()=>{
  const select=createExchange(),actor={...climber(59,400,6289),captureTick:188};
  const guest={...climber(1,530,6289),velocity:{x:0,y:0},attackTick:194};
  const step=t=>select(survivalFrame(t,'math'),[actor,{...guest}],null,openMap);
  step(200);
  guest.emoticon=ICON.heart;
  guest.emoticonTick=203;
  for(const t of [204,208,250])assert.equal(step(t),null);
});

test('only a visible cow starts a contest and an asker or a swing for the cow has priority',()=>{
  const actor={...climber(59,13500,4497),weapon:0,allowHook:false};
  const guest={...climber(1,13550,4497),attackTick:300};
  const cow={...climber(63,13677,4497),teeLabel:'cow',skin:'giraffe'};
  const frame=t=>survivalFrame(t,'cow');
  for(const mode of ['unseen','asking','milking','racing']){
    const select=createExchange(),people=mode==='unseen'?[actor,guest]:[actor,guest,cow];
    guest.emoticon=mode==='asking'?ICON.question:ICON.music;
    guest.emoticonTick=295;
    select(frame(302),people,null,openMap);
    const turn=select(frame(308),people,null,openMap);
    if(mode==='unseen'||mode==='asking'){assert.equal(turn,null);continue;}
    const input=neutralFrame();
    input.fire=mode==='milking';
    const result=exchange(frame(308),turn,actor,people,input,openMap);
    assert.equal(result,mode==='racing'?'hammer':undefined);
    assert.ok(input.fire);
  }
});

test('a planned swing counts once only for a timely hit on the intended tee',()=>{
  const events=[],record=monitor(e=>events.push(e));
  const frame={mask:1,humans:2,phase:2,round:0,since:100,game:'cow'};
  const sample=(tick,hit,id=0,actions=[])=>{
    const players=[0,1,58].map(k=>[k,0,0,0,0,0,0,k===id?58:-1,k===id?hit:0,0,0]);
    record({...frame,tick,players},actions,0);
  };
  sample(120,0,0,[[58,'invite-hammer','',0,null]]);
  sample(122,121,1);
  sample(128,127);
  sample(156,0,0,[[58,'counter-hammer','',0,null]]);
  sample(158,157);
  sample(160,157);
  record({...frame,tick:170,round:1,phase:3,players:[[0,0],[1,0],[58,0]]},[],0);
  const r=events.find(e=>e.event==='round');
  assert.equal(r.hitsByBots,3);
  assert.equal(r['counter-struck'],1);
  assert.equal(r['invite-struck'],undefined);
});

test('countdowns, speedup, boss warnings and game over allow play beyond the first second',()=>{
  for(const phase of [-1,1,3,4,5,6]){
    const {people,bots}=betweenGames([58,59,60,61,62]);
    const states=bots.map(()=>({}));
    let casts=0,swings=0,lateSteps=0;
    for(let t=0;t<(phase===1?104:280);t+=2){
      for(const bot of bots){
        bot.weapon=0;
        const input=neutralFrame();
        playAround({tick:500+t,since:500,game:'',phase},bot,people,null,input,states[bot.id-FIRST],openMap);
        if(input.hook)casts++;
        if(input.fire)swings++;
        if(t>(phase===1?50:135)&&input.direction)lateSteps++;
        if(phase===1&&t>=76)assert.deepEqual(input,neutralFrame());
        if(phase===1&&t>=55)assert.ok(!input.fire&&!input.hook&&!input.jump);
      }
    }
    assert.ok(lateSteps>0&&casts>0&&swings>0,'missing action in phase '+phase);
  }
});

test('free play respects the exact Simon cue, stop orders, grenade shots, combat and task changes',()=>{
  const {people,bots:[bot]}=betweenGames([59]);
  bot.weapon=0;
  const play=(game,reason,input,extra={})=>{
    const s={};let steps=0,swings=0;
    for(let t=0;t<178;t+=2){
      const out={...input};
      playAround({tick:1000+t,since:1000,game,phase:2},bot,people,null,out,s,openMap,{reason,...extra});
      if(game==='simon'){
        for(const k of ['targetX','targetY','jump'])assert.equal(out[k],input[k]);
        steps+=Number(!!out.direction);swings+=Number(out.fire);
      }else assert.deepEqual(out,input);
    }
    if(game==='simon')assert.ok(steps&&swings);
  };
  for(const [kind,x,y,jump] of [['look-up',0,-100,false],['look-down',0,100,false],['jump',1,0,true],['ignore',1,0,false]])
    play('simon','simon-'+kind,{...neutralFrame(),targetX:x,targetY:y,jump});
  play('dontmove','hold-still',neutralFrame());
  play('math','read-prompt',neutralFrame());
  play('math','thinking',neutralFrame(),{stop:true});
  play('math','thinking',neutralFrame(),{exchange:{human:0}});
  play('grenadejump','fire-down',{...neutralFrame(),targetY:148,fire:true,wantedWeapon:4});
  play('grenadejump','await-landing',neutralFrame());
  play('blockfight','approach',{...neutralFrame(),direction:1});
  play('flood','rise-beside-ledge',{...neutralFrame(),jump:true});
});

test('a quiz keeps its answer and permits play, a race keeps its route and a safe finisher can cast',()=>{
  const {people,bots:[bot]}=betweenGames([58]);
  bot.weapon=0;
  for(const [game,reason,scored] of [['math','thinking',false],['math','watch-landing',true],
    ['gettoend','toward-finisher',false],['gettoend','watch-landing',true]]){
    bot.allowHook=game==='math';
    bot.captureTick=scored?901:0;
    bot.position=game==='math'?{x:950,y:6289}:{x:1120,y:7985};
    const s={};let casts=0,swings=0,steps=0,jumps=0;
    for(let t=0;t<330;t+=2){
      const run=game==='gettoend'&&!scored;
      const input={...neutralFrame(),direction:run?-1:0};
      playAround({tick:918+t,since:900,game,phase:2},bot,people,null,input,s,openMap,{reason});
      if(run)assert.equal(input.direction,-1);
      if(input.fire)swings++;
      if(input.hook)casts++;
      if(input.direction)steps++;
      if(input.jump)jumps++;
    }
    assert.ok(steps&&swings);
    if(game==='math'||scored)assert.ok(casts&&jumps);
    else assert.equal(casts+jumps,0);
  }
});

test('ignore uninvolved, sleeping and already engaged guests even within hammer range',()=>{
  const {people,guest,bots:[bot,other]}=betweenGames([59,60]);
  Object.assign(bot,{position:{x:511,y:6289},weapon:0});
  for(const condition of ['playing','idle','sleep','heart','other-hook','other-hit']){
    guest.hookedPlayer=condition==='idle'?-1:bot.id;
    guest.emoticon=condition==='heart'?ICON.heart:ICON.sleep;
    guest.emoticonTick=['sleep','heart'].includes(condition)?1999:0;
    other.hookedPlayer=condition==='other-hook'?guest.id:-1;
    guest.hitBy=condition==='other-hit'?other.id:-1;
    const s={};let hits=0;
    for(let t=2000;t<2160;t+=2){
      guest.hitTick=t-1;
      const input=neutralFrame();
      playAround({tick:t,since:2000,game:'',phase:3},bot,people,null,input,s,openMap);
      if(input.fire)hits++;
    }
    if(condition==='playing')assert.ok(hits>0&&hits<=4);
    else assert.equal(hits,0,condition);
  }
});

test('motion uses observed edges across the entire interval and separates lobby, guest and task samples',async()=>{
  const events=[],record=monitor(e=>events.push(e)),{summarize}=require('../scripts/analyze-companions.cjs');
  function frame(t,phase=1){
    const cast=t>=180,players=[[0,0,0,0,0,0,0,cast?58:-1,cast?179:0,-1,0,600,6289,0,0,0,1,0,0,-1,0,0,0],
      [58,0,0,0,0,0,0,-1,0,-1,0,720,6289,cast?500:0,0,+cast,1,t===176?801:t===178?-801:0,cast?5:0,cast?0:-1,0,cast?179:0,0,1,-1]];
    record({humans:1,mask:1,round:1,phase,game:phase===2?'math':'',since:phase===2?200:100,tick:t,players},[],0.1);
  }
  for(const t of [176,178,180,182])frame(t);
  frame(200,2);frame(202,2);frame(204,3);
  const x=await summarize(events.map(e=>'[companions] '+JSON.stringify(e)));
  assert.deepEqual(x.motion.lobby.bots,{frames:3,moving:2,casts:1,hammers:1,jumps:1,contacts:1,hits:1,trackedFrames:3,hookFrames:2,aimTurns:1});
  assert.equal(x.motion.lobby.guests.casts,0);
  assert.equal(x.motion.math.bots.frames,1);
  assert.equal(x.motion.math.bots.hammers,0);
  const mixed=await summarize([...events,{event:'motion',section:'lobby',bots:{frames:9}}]
    .map(e=>'[companions] '+JSON.stringify(e)));
  assert.equal(mixed.motion.lobby.bots.frames,12);
  assert.equal(mixed.motion.lobby.bots.trackedFrames,3);
});

test('count first-match kicks, legacy ad suppression and idle kicks without reading player content',async()=>{
  const {summarize}=require('../scripts/analyze-companions.cjs');
  const prefix='[26-12-01 14:00:31][room_companions]: ';
  const result=await summarize([
    prefix+'promotion suppressed',
    prefix+'promotion suppressed (repeat)',
    prefix+'promotion suppressed (kick)',
    prefix+'idle kick',
    prefix+'clan rejected',
    '[26-12-01 14:00:31][chat]: guest: '+prefix+'idle kick',
    prefix+'idle kick from a guest',
    'unrelated message',
  ]);
  assert.deepEqual(result.moderation,{promotionsBlocked:3,adKicks:2,idleKicks:1,clanRejections:1});
  assert.equal(result.malformed,0);
  assert.ok(!JSON.stringify(result).includes('guest:'));
});

test('a fast ceiling swing gets one nearby reaction, a miss or a sleeping guest gets none',()=>{
  for(const mode of ['grab','miss','sleep','distant','changed']){
    const {people,guest,bots}=betweenGames([58,60]);
    const react=createSocial();
    for(let tick=2100;tick<2200;tick+=2)
      react({tick,since:2100,phase:1,mask:5},people.map(p=>({...p})));
    const icons=[];
    for(let tick=3000;tick<=3100;tick+=2){
      if(tick===3012)Object.assign(guest,{grounded:false,hookState:mode==='miss'?4:5,
        velocity:{x:1536,y:-500},emoticonTick:mode==='sleep'?2980:0,emoticon:ICON.sleep});
      if(mode==='distant')guest.position.x=-500;
      const since=mode==='changed'&&tick>=3020?3020:3000;
      const f={tick,since,phase:2,game:'train',mask:5};
      const look=react(f,people.map(p=>({...p})));
      if(look?.reason==='swing'&&look.at===tick)icons.push(look);
    }
    assert.equal(icons.length,mode==='grab'?1:0,mode);
    if(icons.length)assert.ok(bots.some(p=>p.id===icons[0].actor));
  }
});

test('a moving tee keeps the terrain hook through a direction change, then lets go',()=>{
  const {people,bots:[bot]}=betweenGames([58]);
  bot.weapon=0;
  const s={start:2000,next:2050,until:2046,dir:1,cast:true,hold:18,jump:false,swing:false};
  const step=tick=>{
    const input=neutralFrame();
    playAround({phase:3,tick,since:2000},bot,people,null,input,s,openMap);
    return input;
  };
  const cast=step(2006);
  assert.ok(cast.hook);
  bot.hookState=5;s.dir=-1;
  const run=step(2016);
  assert.deepEqual([run.targetX,run.targetY,run.direction,run.hook],[cast.targetX,cast.targetY,-1,true]);
  assert.equal(step(2026).hook,false);
  bot.hookState=0;
  const moving=neutralFrame();
  bot.allowHook=false;
  playAround({phase:2,tick:2010,since:2000,game:'dontmove'},bot,people,null,moving,{},openMap,{reason:'hold-still'});
  assert.deepEqual(moving,neutralFrame());
});

test('a chase tag leaves the escape direction alone and ends before the blast',()=>{
  const {people,guest,bots:[bot]}=betweenGames([58]);
  const select=createExchange();
  const f=tick=>({phase:2,game:'kamikaze',since:2000,mask:1,tick});
  guest.attackTick=2060;
  select(f(2060),people,undefined,openMap);
  const turn=select(f(2070),people,undefined,openMap);
  assert.ok(turn?.proactive);
  const away={...neutralFrame(),direction:1};
  assert.equal(exchange(f(2070),turn,bot,people,away,openMap),undefined);
  assert.equal(away.hook,false);
  const toward={...neutralFrame(),direction:-1};
  assert.equal(exchange(f(2072),turn,bot,people,toward,openMap),'hook');
  assert.equal(toward.direction,-1);
  assert.equal(exchange(f(2146),turn,bot,people,neutralFrame(),openMap),undefined);
});

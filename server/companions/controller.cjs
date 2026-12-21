'use strict';
const {join}=require('node:path');
const {createMicrogameRuntime,neutralFrame}=require('../../policy/microgame-policy.cjs');
const {classifyBroadcast,microgameBudget}=require('../../policy/mode-snapshot.cjs');
const {loadMap}=require('./map.cjs');
const {arenaTactic}=require('../../policy/tactics.cjs');
const {steer,dodge}=require('./terrain.cjs');

const {createExchange,exchange,createSocial,gesture,playAround,profile,visible,PROFILES,FIRST,ICON}=require('./social.cjs');
const COUNT=PROFILES.length,STRIDE=9,REPLY_BYTES=4+COUNT*STRIDE;
const SPECIAL={blockfight:'Fight and stay alive!',hitenemy:'Hit an enemy!',reachendnade1:'Reach the end!',reachendnade2:'Reach the end!'};
const NPC={target:'HIT ME',ninjasurvival:'Ninja',cow:'cow'};
const SKINS=['','bomb','pinky','twintri','giraffe'];
const REGIONS=new Set(['kamikaze','blockfight','hitenemy','flood','superjump','luckydoor','ninjasurvival','gettoend']);

function player(row,game){
  const [id,score,skin,emoticon,emoticonTick,captureTick,hammerKillTick,hitBy,hitTick,killer,deathTick,
    x,y,vx,vy,jumped,grounded,angle,hookState,hookedPlayer,weapon,attackTick,freeze,hooking,ammoCount]=row;
  return {id,score,skin:SKINS[skin],teeLabel:id===63?NPC[game]:null,emoticon,emoticonTick,
    captureTick,hammerKillTick,hitBy,hitTick,killer,deathTick,
    ...(x===undefined?{}:{position:{x,y},velocity:{x:vx,y:vy},velocityMilli:{x:vx*1000/256,y:vy*1000/256},
      jumped,grounded:!!grounded,angle,hookState,hookedPlayer,weapon,attackTick,inFreeze:freeze!==0,
      allowHook:hooking===1,ammoCount})};
}
function answer(text){
  const match=/^Type the answer!\|\s*(\d{1,2})([+*\/-])(\d{1,2}) = \?$/.exec(text);
  if(!match)return null;
  const [,left,op,right]=match,a=Number(left),b=Number(right);
  const value=op==='+'?a+b:op==='-'?a-b:op==='*'?a*b:a/b;
  return Number.isInteger(value)&&value>=0&&value<=100?value:null;
}
function prompt(game,text){
  if(!text)return null;
  for(const line of text.split('|')){
    const source=classifyBroadcast(line.trim());
    if(source?.microgameId===game)return source;
  }
  if(SPECIAL[game]===text)return {microgameId:game,variant:null};
  if(game==='math'&&answer(text)!==null)return {microgameId:game,variant:'private-answer'};
  return null;
}
function snapshot(f,slot,me,players,map,state){
  const {tick,game,since}=f,round=f.round+1,startedAt=since*20,now=tick*20;
  const text=f.prompts[slot],source=prompt(game,text);
  if(!source)return null;
  const session={key:'room/'+me.id,known:true,online:true,localClientId:me.id,mapName:'WarioWare',mapCrc:-1594595859};
  const rule={round,microgameId:game,allowHook:me.allowHook,privateAnswers:game==='math'};
  const mode={phase:'microgame',round,microgameId:game,variant:source.variant,startedAt,maxAgeMs:microgameBudget(game),
    fresh:true,actionable:true,allowHook:me.allowHook,server:rule};
  const finisher=map.goal(game,source,{session,self:me,now,tick});
  const [gun_speed,gun_curvature,grenade_speed,grenade_curvature]=f.tune;
  const arcs=f.shots.map(([type,...samples])=>({type,x:samples[0],y:samples[1],samples})).filter(a=>visible(me.position,a));
  return {tick:tick+2,gameTick:tick,observedTick:tick,observedAt:now,mode,session,
    source:{kind:'microgame',topic:'broadcast',at:now,text,tile:source.tile},memory:state.memory,
    self:me,players:players.filter(p=>visible(me.position,p.position)),arcs,goal:{finisher},
    region:REGIONS.has(game)?map.region(me.position):null,
    captureTick:me.captureTick,hammerKillTick:me.hammerKillTick,quizTick:game==='math'?since:undefined,
    tuning:{scale:1,values:{gun_speed,gun_curvature,grenade_speed,grenade_curvature}}};
}

function encode(buf,slot,input,icon,number){
  const off=4+STRIDE*slot;
  const abs=n=>Number.isFinite(n)?Math.max(-2048,Math.min(2048,Math.round(n))):0;
  buf.writeInt16LE(abs(input.targetX),off);
  buf.writeInt16LE(abs(input.targetY),off+2);
  buf.writeInt8(Math.sign(input.direction)||0,off+4);
  buf[off+5]=(input.jump?1:0)|(input.fire?2:0)|(input.hook?4:0);
  buf[off+6]=input.wantedWeapon||0;
  buf[off+7]=icon==null?0:icon+1;
  buf[off+8]=number==null?0:number+1;
}

// Use the public signs of a close fight to avoid joining a pile-on. A
// nearby threat or an attached hook always takes priority over a diversion.
function spread(scene){
  const {self,players,gameTick:tick}=scene;
  const others=players.filter(p=>p.id!==self.id&&!p.teeLabel);
  const range=(a,b)=>Math.hypot(a.position.x-b.position.x,a.position.y-b.position.y);
  if(others.length<2)return;
  const avoid=new Set();
  const busy=new Set();
  for(const p of others){
    const counter=p.hookedPlayer===self.id||self.hitBy===p.id&&self.hitTick>0&&tick-self.hitTick<24;
    if(p.id<FIRST&&scene.mode.microgameId==='blockfight'){
      // If somebody else has just made contact, let them finish the
      // exchange. Never suppress the last opponent in a duel.
      const occupied=others.some(q=>q!==p&&q.hookedPlayer===p.id);
      const recent=p.hitTick>0?tick-p.hitTick:Infinity;
      if(p.hookedPlayer!==self.id&&(occupied||p.hitBy!==self.id&&recent<=30)){
        busy.add(p.id);
        continue;
      }
      if(!counter&&recent<43)avoid.add(p.id);
    }
    if(counter)continue;
    if(range(p,self)<68||self.hookedPlayer===p.id)continue;
    const crowded=others.some(q=>q!==p&&(q.hookedPlayer===p.id||
      (range(p,q)<82&&q.weapon===0&&q.attackTick>0&&tick-q.attackTick<12)));
    const justHit=p.hitBy===self.id&&p.hitTick>0&&tick-p.hitTick<35;
    if(crowded||justHit)avoid.add(p.id);
  }
  if(others.some(p=>!busy.has(p.id)&&range(p,self)<=340))
    scene.players=players.filter(p=>!busy.has(p.id));
  if(scene.players.some(p=>p.id!==self.id&&!avoid.has(p.id)&&range(p,self)<=340))
    scene.players=scene.players.filter(p=>!avoid.has(p.id));
}

// Give one accepted challenge a short exchange. The other companions
// pick a different target if they can. A sleepy tee can call for a
// breather, but a new swing or hook immediately ends the courtesy.
function respond(scene,look){
  if(!look?.bout||scene.mode.microgameId!=='blockfight')return null;
  const {players,self,gameTick}=scene;
  const person=players.find(p=>p.id===look.human);
  if(!person||gameTick>look.until)return null;
  if(look.bout==='break'&&(person.attackTick>look.at||person.hookedPlayer>=0))return null;
  if(look.bout==='challenge'&&self.id===look.actor){
    if(person.hitBy!==self.id&&person.hitTick>0&&gameTick-person.hitTick<24)return null;
    scene.players=[self,person];
    return 'challenge';
  }
  if(person.hookedPlayer===self.id)return null;
  if(players.some(p=>p.id!==person.id&&p.id!==self.id&&!p.teeLabel)){
    scene.players=players.filter(p=>p!==person);
    return 'elsewhere';
  }
  return look.bout==='break'?'break':null;
}

// A mid-game arrival is watching too, but has no death this round.
// Only a live character or a recent knockout keeps the full chase going.
function ninjaAudience({tick,since,players}){
  return tick-since>150&&players.every(row=>row[0]>=FIRST||row.length<12&&tick-row[10]>150);
}

function play(f,scene,state,who,runtime,look){
  if(!scene)return null;
  const {game,tick}=f;
  const age=tick-f.since;
  // A short, consistent first reaction, then assess the live situation
  // every two ticks. No deferred jump or shot survives a phase change.
  if(age<state.reaction)return {reason:'read-prompt',inputs:[neutralFrame()]};
  if(game==='blockfight'||game==='hitenemy'){
    const reaction=respond(scene,look);
    if(reaction&&reaction!=='challenge')state.tug=null;
    spread(scene);
    if(game==='blockfight'){
      state.memory.survival=reaction==='break'||who.style==='escape'&&age<110&&scene.players.length>3;
      state.memory.hookAt=who.hookAt;
      state.memory.switchAt=who.switchAt;
    }
  }
  if(game==='luckydoor'||game==='cow'){
    // Potato and Mochi can be the only two after a rotation. Their
    // client IDs are both even. Split routes by the seats at spawn.
    scene.memory.roomSeat??=scene.players.filter(p=>p.id>=FIRST&&p.id<scene.self.id).length;
  }
  // An impatient reader reacts to the verb before noticing who said
  // it or the negation. Re-read the same visible cue after a beat.
  if(game==='simon'&&state.memory.improvise&&age<42+state.memory.beat*6&&
     (who.style==='brawl'||who.style==='escape'||who.style==='casual')){
    const verb=scene.source.text.match(/(jump|look up|look down)!/i);
    if(verb)scene.mode.variant=verb[1].toLowerCase().replace(' ','-');
  }
  const result=runtime.plan(scene);
  steer(scene,result);
  // Finish with the ordinary ledge policy while everyone is watching.
  if(game==='ninjasurvival'&&ninjaAudience(f))return result;
  dodge(scene,result,f.paths);
  if(game==='blockfight'&&result.reason==='hook-tug'){
    state.tug={to:scene.self.hookedPlayer,end:tick+who.hold};
  }
  if(state.tug?.end>tick&&scene.self.hookedPlayer===state.tug.to&&scene.mode.allowHook&&
    !result.stop&&!result.inputs[0].fire&&!['hammer-swing','draw-swing'].includes(result.reason)){
    result.inputs[0].hook=true;
  }
  if(game==='blockfight'&&!result.stop&&who.style!=='casual'&&who.style!=='social'){
    const opponent=scene.players.find(p=>p.id===state.memory.track?.id);
    const tactic=arenaTactic(scene.region,scene.self,opponent,result,state.memory,tick,2);
    // Only Rex and Nova play the full arena plan. Mochi uses its
    // hook plays but commits to a swing even near a dangerous edge.
    if(tactic&&(who.style!=='hook'||['combat:cross-pull','combat:follow-launch'].includes(tactic.source))){
      const input=result.inputs[0],step=tactic.frames[0];
      // Keep the planned direct-input hammer window and aim. Only a
      // ceiling dodge needs to give up the hit to save the tee.
      input.direction=step.direction;
      input.hook=step.hook;
      input.jump=step.jump;
      if(tactic.source==='combat:dodge-uppercut')input.fire=false;
      if(!step.hook)state.tug=null;
      result.reason=tactic.source;
    }
  }
  return result;
}

function hammerButton(f,me,players,memory,input){
  if(me.weapon!==0||!['blockfight','hitenemy','cow','ninjasurvival'].includes(f.game))return;
  // Only a new press swings the hammer. Release for one input update
  // between requests, including after a miss or during a reload.
  if(memory.hammerDown)input.fire=false;
  // A swing at another tee can still hit the player between us.
  // Give an interrupted exchange room unless that player re-engages.
  if(f.game==='blockfight'&&input.fire&&players.some(p=>
    p.id<FIRST&&p.position&&p.hitBy>=FIRST&&p.hitBy!==me.id&&
    p.hitTick>=f.since&&f.tick-p.hitTick<=30&&p.hookedPlayer!==me.id&&
    !(me.hitBy===p.id&&me.hitTick>p.hitTick)&&
    Math.hypot(me.position.x-p.position.x,me.position.y-p.position.y)<72))
    input.fire=false;
  // Avoid hammering the asker when our own sweep can also reach them.
  if(f.game==='cow'&&input.fire){
    const reach=21/(Math.hypot(input.targetX,input.targetY)||1);
    const x=me.position.x+reach*input.targetX,y=me.position.y+reach*input.targetY;
    if(players.some(p=>p.id<FIRST&&p.position&&p.emoticon===ICON.question&&p.emoticonTick>=f.since&&
       Math.hypot(p.position.x-x,p.position.y-y)<48))input.fire=false;
  }
  memory.hammerDown=input.fire;
}

function create({room=process.cwd()}={}){
  const map=loadMap(join(room,'maps','WarioWare.map'));
  const runtime=createMicrogameRuntime({horizon:12});
  const seats=Array(COUNT).fill(null),social=createSocial(),select=createExchange();
  return function decide(f,buf){
    buf.writeUInt32LE(f.tag);
    const players=f.players.map(row=>player(row,f.game));
    const decisions=[],look=social(f,players),turn=select(f,players,look,map);
    const engagement=turn?.bout&&!look?.bout?turn:look;
    for(let i=0;i<COUNT;i++){
      if(!(f.mask&(1<<i))){seats[i]=null;continue;}
      const me=players.find(p=>p.id===FIRST+i);
      if(!me?.position)continue;
      const state=seats[i]??={},who=profile(me.id);
      if(state.since!==f.since){
        state.since=f.since;
        // Pick the pace once, before the first action. No scoreboard,
        // guest identity or future hazard participates in this choice.
        const roll=(Math.imul(f.since^Math.imul(me.id,2246822519),2654435761)>>>8)%100;
        state.memory={improvise:roll<who.improvise,beat:roll%5};
        state.free={};
        state.tug=null;
        // Vary departure times on the longer routes, preserving tight jump windows.
        const route=['gettoend','train','cow','luckydoor','ninjasurvival'].includes(f.game);
        const race=f.game==='reachendnade1'||f.game==='reachendnade2';
        state.reaction=race?[13,7,21,5,27][i]+state.memory.beat*2:
          (route?[7,4,16,10,24][i]:who.delay)+(me.id*3+f.since)%5;
        if(f.game==='flood'&&f.phase===2){
          // Remember the spawn group before the faster climbers leave.
          const rank=players.filter(p=>profile(p.id)&&p.id<me.id&&p.position&&
            Math.abs(p.position.x-me.position.x)<180).length;
          state.memory.spawnRank=rank;
          state.reaction+=Math.floor(rank/2)*10;
        }
      }
      const scene=f.phase===2?snapshot(f,i,me,players,map,state):null;
      const plan=play(f,scene,state,who,runtime,engagement);
      const input=plan?.inputs[0]??neutralFrame();
      const number=plan?.reason==='answer-quiz'?answer(f.prompts[i]):null;
      const icon=gesture(f,me,players,look??engagement,input,plan?.reason,map);
      if(plan&&!plan.stop&&plan.reason!=='read-prompt'&&!plan.error&&icon==null&&
         !(look?.actor===me.id&&['guide','reply','too-late'].includes(look.reason))){
        const action=exchange(f,turn,me,players,input,map);
        if(action){
          const kind=profile(turn.human)?'peer':turn.rematch?'rematch':turn.proactive?'invite':'counter';
          plan.reason=kind+'-'+action;
          plan.exchange=turn;
        }
      }
      playAround(f,me,players,look,input,state.free,map,plan);
      // A relaxed glance follows the previous aim through a turn. Casts,
      // strikes, addressed gestures and precision cues always take priority.
      if(!input.fire&&!input.hook&&!plan?.exchange&&look?.actor!==me.id&&
         (f.phase!==2||['keep-moving','thinking','watch-landing','guard-court','watch-score','search-cow'].includes(plan?.reason))){
        const from=me.angle/256,delta=Math.atan2(input.targetY,input.targetX)-from;
        const angle=from+Math.max(-0.35,Math.min(0.35,Math.atan2(Math.sin(delta),Math.cos(delta))));
        input.targetX=Math.round(Math.cos(angle)*160);
        input.targetY=Math.round(Math.sin(angle)*160);
      }
      hammerButton(f,me,players,state.memory,input);
      encode(buf,i,input,icon,number);
      const idle=f.phase===2?'prompt-missing':input.hook?'break-hook':input.fire?'break-hammer':input.jump?'break-jump':
        input.direction?'break-step':'idle';
      decisions.push([me.id,plan?.reason??idle,plan?.error??'',
        plan?.exchange?.human??state.memory.track?.id??null,icon==null?null:look.reason,plan?.exchange?.tactic]);
    }
    return decisions;
  };
}
module.exports={create,REPLY_BYTES,answer,prompt,visible,player,encode,spread,respond,hammerButton,ninjaAudience};

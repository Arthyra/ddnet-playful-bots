#!/usr/bin/env node
'use strict';
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {resolve}=require('node:path');
const {performance}=require('node:perf_hooks');
const {create,player,REPLY_BYTES}=require('./controller.cjs');
const {FIRST,PROFILES,activeSignal}=require('./social.cjs');

const log=event=>console.log('[companions] '+JSON.stringify(event));
const seats=mask=>PROFILES.filter((_,i)=>mask&(1<<i)).length;
// The journal records counts only. Read actual emotes back from the next
// server observation. A requested reaction can be cancelled on a phase edge.
function monitor(report){
  let room='',round=null,previous=null,pending=null,lastSummary=0,pause=null,motion=null;
  let invites=0,teases=0,tags=0,celebrations=0,swingCheers=0;
  let errors=0,late=0,frames=0,heard=0,sent=0,replies=0;
  let peak=0,peakCpu=0,peakGame='',over40ms=0,gapTicks=0;
  return (f,actions,ms,cpuMs=0)=>{
    const {tick,humans,mask,since,game,phase}=f;
    if(previous==null)report({event:'ready',tick});
    if(room!==humans+'/'+mask){
      room=humans+'/'+mask;
      report({event:'room',tick,humans,bots:seats(mask)});
    }
    if(previous?.mask&&mask){
      const gap=tick-previous.tick;
      gapTicks=Math.max(gapTicks,gap);
      if(gap>6)late++;
    }
    const players=f.players.filter(row=>row[0]!==63).map(row=>player(row,game));
    const byId=new Map(players.map(p=>[p.id,p]));
    // One record for the whole interval, including countdowns and boss
    // warnings. Only count what was visible in consecutive observations.
    const section=phase===2?game:'lobby';
    if(motion&&(!mask||!humans||motion.section!==section)){
      report({event:'motion',tick,...motion});
      motion=null;
    }
    if(!motion&&mask&&humans)motion={section,bots:{},guests:{}};
    if(!humans||!mask||phase!==3||pause?.since!==since)pause=null;
    if(!humans||!mask)pending=null;
    if(!pause&&humans&&mask&&phase===3&&tick-since<6)
      pause={since,seats:new Map(),moved:new Set(),tugs:0};
    frames++;
    if(ms>40)over40ms++;
    if(ms>peak){
      peak=ms;
      peakCpu=cpuMs;
      peakGame=game;
    }
    // A delayed observation can skip a complete results screen. Match
    // the score change to this microgame only, never a later one.
    if(round&&(phase!==2||since!==round.since)){
      if(phase===3&&f.round===round.number+1&&humans&&mask){
        const played=players.filter(p=>round.before.has(p.id));
        const bots=played.filter(p=>p.id>=FIRST),guests=played.filter(p=>p.id<FIRST);
        const responding=guests.filter(p=>round.signals.has(p.id));
        const scored=p=>p.score>round.before.get(p.id).score;
        report({event:'round',tick,game:round.game,bots:bots.length,gained:bots.filter(scored).length,
          guests:guests.length,guestWins:guests.filter(scored).length,
          observed:responding.length,observedWins:responding.filter(scored).length,
          botDeaths:bots.filter(p=>p.deathTick>=round.since).length,...round.contacts,
          emotes:round.emotes,missed:round.missed,errors:round.errors,...round.exchanges});
      }else report({event:'skipped',tick,game:round.game,reason:humans&&mask?'unseen':'empty'});
      round=null;
    }
    if(phase===2&&!round&&mask){
      round={since,number:f.round,game,before:byId,signals:new Set(),contacts:{hitsByBots:0,hitsByGuests:0,hooksByBots:0,hooksByGuests:0},
        missed:0,errors:0,emotes:0,exchanges:{},lastAction:new Map(),casts:new Map(),swings:new Map()};
    }
    for(const p of players){
      const prev=previous?.byId.get(p.id),bot=p.id>=FIRST;
      if(motion&&p.position&&prev?.position&&previous.section===section&&tick-previous.tick<=6){
        const stats=bot?motion.bots:motion.guests;
        stats.frames=(stats.frames||0)+1;
        if(Math.abs(p.velocity.x)>160||Math.abs(p.velocity.y)>160)stats.moving=(stats.moving||0)+1;
        // A cast and the following held frames answer different questions.
        stats.hookFrames=(stats.hookFrames||0)+Number(p.hookState>0);
        if(p.hookState>0&&prev.hookState<=0)stats.casts=(stats.casts||0)+1;
        // Small turns across the +/- pi boundary stay small.
        stats.aimTurns=(stats.aimTurns||0)+Number(Math.abs(Math.sin((p.angle-prev.angle)/512))>Math.sin(Math.PI/8));
        if(p.weapon===0&&p.attackTick>prev.attackTick&&p.attackTick>previous.tick)
          stats.hammers=(stats.hammers||0)+1;
        if((p.jumped&1)&&!(prev.jumped&1))stats.jumps=(stats.jumps||0)+1;
        if(p.hookedPlayer>=0&&p.hookedPlayer<63&&p.hookedPlayer!==prev.hookedPlayer&&bot!==(p.hookedPlayer>=FIRST))
          stats.contacts=(stats.contacts||0)+1;
        if(p.hitTick>prev.hitTick&&p.hitTick>previous.tick&&p.hitBy>=0&&p.hitBy<63&&bot!==(p.hitBy>=FIRST)){
          const attacker=bot?motion.guests:motion.bots;
          attacker.hits=(attacker.hits||0)+1;
        }
      }
      if(p.emoticonTick>0&&p.emoticonTick!==prev?.emoticonTick&&tick-p.emoticonTick<=8){
        if(!bot)heard++;
        else{
          sent++;
          if(round)round.emotes++;
          if(p.id===pending?.actor&&p.emoticonTick>pending.tick&&p.emoticonTick<=pending.tick+6){
            if(pending.mood==='reply'||pending.mood==='too-late')replies++;
            if(pending.mood==='invite')invites++;
            if(pending.mood==='tease')teases++;
            if(pending.mood==='tag')tags++;
            if(pending.mood==='finish')celebrations++;
            if(pending.mood==='swing')swingCheers++;
            pending=null;
          }
        }
      }
      // A body falling into the lobby or being pushed is not a step.
      // Require both a request and subsequent visible motion on that seat.
      if(pause&&bot&&p.position&&tick-since>=6&&tick-since<76){
        const s=pause.seats.get(p.id)??{};
        pause.seats.set(p.id,s);
        if(s.x!=null&&Math.abs(p.position.x-s.x)>=24||
           s.jump&&(p.jumped&1)&&!(prev?.jumped&1))pause.moved.add(p.id);
        if(s.hook&&p.hookedPlayer>=0&&p.hookedPlayer<FIRST&&p.hookedPlayer!==prev?.hookedPlayer)pause.tugs++;
      }
      // Edges in the 25 Hz sample. Simultaneous hits on the same tee
      // can coalesce. Do not treat these as an exact damage ledger.
      if(!round||phase!==2)continue;
      // Public signs of play only. A tee pushed around by other players
      // may gain speed without doing anything. Straight walking and
      // holding still can also leave no signal, so this is not an AFK test.
      if(!bot&&activeSignal(p,previous?.tick>=since?prev:null,since))round.signals.add(p.id);
      if(p.hitTick>=since&&p.hitTick!==prev?.hitTick&&p.hitBy>=0&&p.hitBy<63&&bot!==(p.hitBy>=FIRST)){
        round.contacts[bot?'hitsByGuests':'hitsByBots']++;
        // A hammer can catch several tees. Credit a planned exchange
        // only for the intended recipient of this specific swing.
        const swing=round.swings.get(p.hitBy);
        if(swing?.target===p.id&&p.hitTick>swing.at&&p.hitTick<=swing.at+4){
          const key=swing.kind+'-struck';
          round.exchanges[key]=(round.exchanges[key]||0)+1;
          round.swings.delete(p.hitBy);
        }
      }
      if(p.hookedPlayer>=0&&p.hookedPlayer<63&&p.hookedPlayer!==prev?.hookedPlayer){
        if(bot!==(p.hookedPlayer>=FIRST))round.contacts[bot?'hooksByBots':'hooksByGuests']++;
        // Match the first attachment to this actor's recent cast. A
        // bystander, an old hook or a late score never confirms a reply.
        const shot=round.casts.get(p.id);
        if(shot&&tick-shot.at<=10){
          const matched=shot.target===p.hookedPlayer;
          const key=matched?shot.kind+'-attached':'intercepted';
          round.exchanges[key]=(round.exchanges[key]||0)+1;
          if(matched&&['drag','edge','crossing','ledge','return','tag'].includes(shot.tactic)){
            const tactic=shot.tactic+'-attached';
            round.exchanges[tactic]=(round.exchanges[tactic]||0)+1;
          }
        }
        round.casts.delete(p.id);
      }
    }
    previous={tick,mask,byId,section};
    for(const [actor,reason,error,target,mood,tactic] of actions){
      if(mood)pending={actor,tick,mood};
      const seat=pause?.seats.get(actor);
      if(seat){
        if(reason==='break-step')seat.x??=byId.get(actor)?.position?.x;
        if(reason==='break-jump')seat.jump=true;
        if(reason==='break-hook')seat.hook=true;
      }
      if(error){
        errors++;
        if(round)round.errors++;
      }
      if(round&&reason==='prompt-missing')round.missed++;
      // Count contiguous action requests once, independently of confirmed contacts.
      if(round){
        if(round.lastAction.get(actor)!==reason&&/^(invite|counter|rematch|peer)-(hammer|hook|evade)$/.test(reason)){
          round.exchanges[reason]=(round.exchanges[reason]||0)+1;
          if(reason.endsWith('-hook')&&Number.isInteger(target))
            round.casts.set(actor,{target,kind:reason.split('-')[0],at:tick,tactic});
          if(reason.endsWith('-hammer')&&Number.isInteger(target))
            round.swings.set(actor,{target,kind:reason.split('-')[0],at:tick});
        }
        round.lastAction.set(actor,reason);
      }
    }
    if(pause&&tick-since>=76){
      report({event:'break',tick,seats:pause.seats.size,moved:pause.moved.size,tugs:pause.tugs});
      pause=null;
    }
    if(tick-lastSummary>=15000||tick<lastSummary){
      report({event:'health',tick,frames,late,errors,heard,sent,replies,invites,teases,tags,celebrations,swingCheers,peakMs:+peak.toFixed(2),
        peakCpuMs:+peakCpu.toFixed(2),peakGame,over40ms,gapTicks,rssMiB:Math.round(process.memoryUsage().rss/1048576)});
      lastSummary=tick;frames=late=errors=sent=heard=replies=0;
      invites=teases=tags=celebrations=swingCheers=0;
      peak=peakCpu=over40ms=gapTicks=0;peakGame='';
    }
  };
}

function run(binary,target){
  if(!binary||!/^([2-6])$/.test(target))throw Error('Usage: node run.cjs <TeeWare executable> [2..6]');
  const decide=create();
  const record=monitor(log);
  // Keep the existing server working directory and config. No RCON
  // credentials, client sockets, extra ports or shell commands are needed.
  const server=spawn(resolve(binary),[],{
    env:{...process.env,TEEWARE_COMPANIONS:target},
    windowsHide:true,stdio:['ignore','pipe','pipe','pipe']
  });
  // Stock TeeWare prints a generated remote-console password on startup
  // and can echo administrative commands. Keep those out of the journal.
  for(const stream of [server.stdout,server.stderr]){
    if(!stream)continue;
    createInterface({input:stream}).on('line',line=>{
      if(!/rcon|password|auth_token|secret|api_key/i.test(line))console.log(line);
    });
  }
  const pipe=server.stdio[3];
  let stopping=false;
  function stop(){
    stopping=true;
    if(server.exitCode===null&&!server.killed)server.kill('SIGTERM');
  }
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  server.on('error',e=>{log({event:'spawn-error',code:e.code});process.exitCode=1;});
  server.on('exit',(code,signal)=>{
    log({event:'exit',code,signal,stopping});
    process.exitCode=stopping?0:code||1;
  });
  if(!pipe)return;
  const lines=createInterface({input:pipe});
  const closed=()=>{if(!stopping)log({event:'controller-link-closed'});};
  pipe.on('error',closed);
  lines.on('error',()=>{});
  lines.on('line',line=>{
    const before=process.cpuUsage(),start=performance.now();
    const f=JSON.parse(line);
    const buf=Buffer.alloc(REPLY_BYTES);
    const actions=decide(f,buf);
    pipe.write(buf);
    // The slowest wall-clock decision may include time waiting to run.
    // Compare it with process CPU time from the same frame.
    const ms=performance.now()-start,cpu=process.cpuUsage(before);
    record(f,actions,ms,(cpu.user+cpu.system)/1000);
  });
}
if(require.main===module)run(process.argv[2],process.argv[3]??'5');
module.exports={monitor};

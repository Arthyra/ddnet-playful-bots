#!/usr/bin/env node
// journalctl -u teeware-server.service -o cat --no-pager | node scripts/analyze-companions.cjs
'use strict';
const {createInterface}=require('node:readline');
const {FIRST,PROFILES}=require('../server/companions/social.cjs');
const {BASELINES}=require('../policy/microgame-policy.cjs');

const count=n=>Number.isSafeInteger(n)&&n>=0?n:0;
function add(totals,row){
  totals.rounds++;
  for(const key of ['bots','gained','botDeaths','guests','guestWins','hitsByBots','hitsByGuests',
                    'hooksByBots','hooksByGuests','errors','missed'])
    totals[key]=(totals[key]||0)+count(row[key]);
  // A room with several players can exchange hits across different pairs.
  // These are round counts, not proof that a particular player was targeted.
  const guest=count(row.hitsByGuests)+count(row.hooksByGuests);
  const bot=count(row.hitsByBots)+count(row.hooksByBots);
  totals.guestContactRounds=(totals.guestContactRounds||0)+Number(guest>0);
  totals.twoWayRounds=(totals.twoWayRounds||0)+Number(guest>0&&bot>0);
  for(const key of ['counter-hammer','counter-hook','counter-evade','invite-hammer','invite-hook',
                    'peer-hook','rematch-hook','rematch-hammer','rematch-evade','peer-attached',
                    'counter-attached','invite-attached','rematch-attached','intercepted',
                    'counter-struck','invite-struck','rematch-struck','tag-attached',
                    'drag-attached','edge-attached','crossing-attached','ledge-attached','return-attached']){
    if(count(row[key]))totals[key]=(totals[key]||0)+row[key];
  }
  // Distinguish older reports without action measurements from a
  // sampled guest round with no visible actions.
  if(Number.isInteger(row.observed)){
    totals.sampledGuests=(totals.sampledGuests||0)+count(row.guests);
    totals.observed=(totals.observed||0)+count(row.observed);
    totals.observedWins=(totals.observedWins||0)+count(row.observedWins);
  }
}

// An isolated match can also produce the native ww_diag_file. Match
// each end to at most one observation, without retaining player traces.
// A late sample may trail the end by up to one valid input lifetime.
async function compareEnds(lines,reports){
  const result={matched:0,different:0,onlyServer:0,onlyController:0};
  let index=0,last=-1;
  for await(const line of lines){
    if(!line.includes('"microgame_end"'))continue;
    const e=JSON.parse(line);
    if(e.event!=='microgame_end')continue;
    if(!Number.isSafeInteger(e.tick)||e.tick<=last||!Array.isArray(e.complete))
      throw Error('Expected one ordered native match log');
    last=e.tick;
    const bots=e.complete.filter(p=>p.cid>=FIRST&&p.cid<FIRST+PROFILES.length);
    if(!bots.length)continue;
    while(index<reports.length&&reports[index].tick<e.tick){
      result.onlyController++;
      index++;
    }
    const r=reports[index];
    if(!r||r.tick-e.tick>6){result.onlyServer++;continue;}
    index++;
    if(e.microgame===r.game&&bots.length===r.bots&&bots.filter(p=>p.win===true).length===r.gained)
      result.matched++;
    else result.different++;
  }
  result.onlyController+=reports.length-index;
  return result;
}

async function summarize(lines,diagnostics=null){
  const reports=[];
  const room={starts:0,arrivals:0,maxGuests:0,maxBots:0};
  const health={windows:0,peakMs:0,peakRssMiB:0};
  const breaks={samples:0,active:0,seats:0,moved:0,tugs:0};
  const moderation={promotionsBlocked:0,adKicks:0,idleKicks:0,clanRejections:0};
  const motion={};
  const games={},total={rounds:0},skipped={empty:0,unseen:0};
  let previous=null,malformed=0;
  for await(const line of lines){
    if(!line.startsWith('[companions] ')){
      // Only native, fixed messages. Never parse player chat, names or addresses.
      const match=/^\[\d\d-\d\d-\d\d \d\d:\d\d:\d\d\]\[room_companions\]: (clan rejected|idle kick|promotion suppressed(?: \((?:kick|repeat)\))?)$/.exec(line);
      if(match){
        if(match[1]==='idle kick')moderation.idleKicks++;
        else if(match[1]==='clan rejected')moderation.clanRejections++;
        else{
          moderation.promotionsBlocked++;
          if(match[1]!=='promotion suppressed')moderation.adKicks++;
        }
      }
      continue;
    }
    let event;
    try{event=JSON.parse(line.slice(13));}
    catch{malformed++;continue;}
    if(event?.event==='ready'){
      room.starts++;
      previous=null;
    }else if(event?.event==='room'){
      const guests=count(event.humans);
      if(previous===0&&guests>0)room.arrivals++;
      previous=guests;
      room.maxGuests=Math.max(room.maxGuests,guests);
      room.maxBots=Math.max(room.maxBots,count(event.bots));
    }else if(event?.event==='skipped'){
      if(event.reason==='empty'||event.reason==='unseen')skipped[event.reason]++;
      else malformed++;
    }else if(event?.event==='round'){
      if(typeof event.game!=='string'||!Object.hasOwn(BASELINES,event.game)){
        malformed++;
        continue;
      }
      add(games[event.game]??={rounds:0},event);
      add(total,event);
      if(diagnostics){
        const {tick,game,bots,gained}=event;
        if(!Number.isSafeInteger(tick)||tick<(reports.at(-1)?.tick??0))
          throw Error('Expected one ordered controller log');
        reports.push({tick,game,bots,gained});
      }
    }else if(event?.event==='motion'){
      if(typeof event.section!=='string'||event.section!=='lobby'&&!Object.hasOwn(BASELINES,event.section)){
        malformed++;
        continue;
      }
      const stats=motion[event.section]??={bots:{},guests:{}};
      for(const side of ['bots','guests']){
        for(const k of ['frames','moving','casts','hammers','jumps','contacts','hits'])
          stats[side][k]=(stats[side][k]||0)+count(event[side]?.[k]);
        // Old logs lack duration and aim. Keep them out of this denominator.
        if(Number.isInteger(event[side]?.hookFrames)&&Number.isInteger(event[side]?.aimTurns)){
          const v=stats[side];
          v.trackedFrames=(v.trackedFrames||0)+count(event[side].frames);
          for(const k of ['hookFrames','aimTurns'])v[k]=(v[k]||0)+count(event[side][k]);
        }
      }
    }else if(event?.event==='break'){
      breaks.samples++;
      breaks.active+=Number(count(event.moved)>0);
      for(const k of ['seats','moved','tugs'])breaks[k]+=count(event[k]);
    }else if(event?.event==='health'){
      health.windows++;
      for(const k of ['frames','late','errors','heard','sent','replies'])
        health[k]=(health[k]||0)+count(event[k]);
      for(const k of ['invites','teases','tags','celebrations','swingCheers'])
        if(Number.isInteger(event[k]))health[k]=(health[k]||0)+count(event[k]);
      if(Number.isFinite(event.peakMs)&&event.peakMs>health.peakMs){
        health.peakMs=event.peakMs;
        health.peakCpuMs=Number.isFinite(event.peakCpuMs)?event.peakCpuMs:null;
        health.peakGame=typeof event.peakGame==='string'&&Object.hasOwn(BASELINES,event.peakGame)?event.peakGame:null;
      }
      if(Number.isInteger(event.over40ms)){
        health.timedFrames=(health.timedFrames||0)+count(event.frames);
        health.over40ms=(health.over40ms||0)+count(event.over40ms);
        health.gapTicks=Math.max(health.gapTicks||0,count(event.gapTicks));
      }
      health.peakRssMiB=Math.max(health.peakRssMiB,count(event.rssMiB));
    }
  }
  const result={room,total,health,games,skipped,moderation,malformed};
  if(breaks.samples)result.breaks=breaks;
  if(Object.keys(motion).length)result.motion=motion;
  if(diagnostics)result.ledger=await compareEnds(diagnostics,reports);
  return result;
}

async function* readLog(path){
  const input=require('node:fs').createReadStream(path);
  yield* createInterface({input,crlfDelay:Infinity});
}

if(require.main===module){
  const args=process.argv.slice(2);
  if(args.length&&(args[0]!=='--diag'||args.length!==2)){
    console.error('Usage: node scripts/analyze-companions.cjs [--diag diag.jsonl] < server.log');
    process.exitCode=2;
  }else{
    const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
    summarize(lines,args.length?readLog(args[1]):null).then(result=>{
      console.log(JSON.stringify(result,null,2));
      const c=result.ledger;
      if(result.malformed||c&&(c.different||c.onlyServer||c.onlyController))process.exitCode=1;
    }).catch(()=>{
      console.error('Check that both logs are readable, complete and from one ordered server run.');
      process.exitCode=2;
    });
  }
}
module.exports={summarize};

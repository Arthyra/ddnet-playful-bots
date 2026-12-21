'use strict';
// One policy for each TeeWare prompt. The caller owns the current round's
// memory. The server receives one set of ordinary inputs per observation.
const HORIZON_DEFAULT=12;
const FINISHER_MAX_AGE_MS=2000;
const neutralFrame=()=>({direction:0,jump:false,hook:false,fire:false,targetX:1,targetY:0,wantedWeapon:0});
const frames=(horizon,base={})=>Array.from({length:horizon},(_,i)=>({...neutralFrame(),...base,jump:base.jump===true&&i===0}));
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
// Rotate who starts a greeting between the visible players.
function takesLead(snapshot){
  const ids=snapshot.players.filter(p=>p.position&&!p.teeLabel&&p.id!==snapshot.self.id)
    .map(p=>p.id).concat(snapshot.self.id).sort((a,b)=>a-b);
  return ids[(snapshot.mode.round-1)%ids.length]===snapshot.self.id;
}
// A greeting or capture can prompt a nod. This never changes required
// movement, fire or hook inputs.
function watch(snapshot,memory,horizon,reason,report){
  const {self,gameTick,tick}=snapshot;
  const recent=p=>p.emoticonTick>0&&p.emoticonTick>=(memory.firstGameTick??0)-12&&
    gameTick>=p.emoticonTick&&gameTick-p.emoticonTick<=50;
  const others=(snapshot.players??[]).filter(p=>p.id!==self?.id&&!p.teeLabel&&self?.position&&p.position&&
    dist(self.position,p.position)<(recent(p)?960:448))
    .sort((a,b)=>dist(self.position,a.position)-dist(self.position,b.position));
  // In a crowd, keep the exchange local. A lone tee across an open
  // arena can still initiate a greeting if its emote was visible.
  let emote=others.find(p=>(others.length===1||dist(self.position,p.position)<448)&&recent(p)&&
    p.emoticonTick>(memory.emoteTick??-1));
  // Choose the same responder for the nod and music. The other tees
  // consume this heart now so crossing paths cannot replay it later.
  if(emote?.emoticon===2){
    const me=snapshot.players.find(p=>p.id===self.id&&p.position)??self;
    const distance=dist(me.position,emote.position);
    const nearer=snapshot.players.some(p=>{
      if(!p.position||p.teeLabel||p.id===self.id||p.id===emote.id)return false;
      const d=dist(p.position,emote.position);
      return d<distance||d===distance&&p.id<self.id;
    });
    if(nearer||distance>=960){
      memory.emoteTick=emote.emoticonTick;
      emote=null;
    }
  }
  // A nearby tee can say hello without moving in a stand-still
  // round. Look for a deliberate up-then-down turn toward us.
  const partner=others[0];
  if(reason==='hold-still'&&partner&&!memory.nod&&!emote&&Number.isInteger(partner.angle)){
    const dx=self.position.x-partner.position.x;
    const angle=partner.angle/256,tilt=Math.sin(angle);
    const facing=Math.abs(dx)>=48&&Math.abs(dx)<=384&&Math.abs(self.position.y-partner.position.y)<64&&
      Math.sign(dx)*Math.cos(angle)>0.45;
    if(facing&&tilt<-.45)memory.lookUp={id:partner.id,at:gameTick};
    if(facing&&tilt>.45&&memory.lookUp?.id===partner.id&&gameTick>memory.lookUp.at&&gameTick-memory.lookUp.at<=30){
      memory.nod={id:partner.id,tick};
      memory.nextNod=tick+16;
      report.returnNod=partner.id;
    }else if(facing&&Math.abs(tilt)<.25&&gameTick-memory.firstGameTick>=72&&
             gameTick-memory.firstGameTick<110&&(!memory.lookUp||gameTick-memory.lookUp.at>30)&&takesLead(snapshot)){
      // Wait for eye contact. Show a single up-down nod without
      // touching movement or interrupting a player's own greeting.
      memory.nod={id:partner.id,tick,invite:true};
      memory.nextNod=tick+24;
      report.inviteNod=partner.id;
    }
  }
  const greet=reason==='watch-landing'||reason==='share-cover';
  if(tick>=(memory.nextNod??0)&&(emote||greet&&!memory.celebrated&&others.length)){
    const other=emote||others[0];
    memory.nod={id:other.id,tick};
    memory.nextNod=tick+75;
    if(emote)memory.emoteTick=emote.emoticonTick;
    // Let the nearest tee answer a heart with music. Music never
    // triggers another icon. Break ties using the visible client ids.
    if(emote?.emoticon===2&&!memory.replied&&snapshot.session.mapName==='WarioWare'&&
       snapshot.session.mapCrc===-1594595859&&snapshot.mode.server?.round===snapshot.mode.round&&
       snapshot.mode.server.microgameId===snapshot.mode.microgameId){
      memory.replied=true;
      report.heartFrom=emote.id;
    }
    if(greet)memory.celebrated=true;
  }
  const other=others.find(p=>p.id===memory.nod?.id)||others[0];
  const inputs=frames(horizon);
  if(other){
    const dx=other.position.x-self.position.x,dy=other.position.y-self.position.y;
    const scale=100/Math.max(1,Math.hypot(dx,dy));
    const phase=other.id===memory.nod?.id?tick-memory.nod.tick:Infinity;
    const invite=memory.nod?.invite===true&&phase<24;
    for(let i=0;i<inputs.length;i++){
      inputs[i].targetX=Math.round(dx*scale)||1;
      inputs[i].targetY=invite&&phase+i<24?(phase+i<12?-88:88):
        Math.round(dy*scale)+(phase+i<6?54:phase+i<12?-38:0);
    }
    report.watching=other.id;
    report.nodding=invite||phase<12;
  }
  return {reason,inputs,report};
}
// dontmove: the still variant needs no input at all (the server counts hook,
// fire and jump edges as movement). The other variant checks direction
// every tick, even when reversing. Pace near the initial position.
function dontmove(snapshot,memory,horizon){
  const variant=snapshot.mode?.variant??null;
  const report={microgame:'dontmove',variant,round:snapshot.mode?.round??null,phrase:snapshot.source?.text??null,observedAt:snapshot.source?.at??null};
  if(variant==='hold-still')return watch(snapshot,memory,horizon,'hold-still',report);
  if(variant==='keep-moving'){
    const x=snapshot.self?.position?.x;
    if(!Number.isFinite(x))return {reason:'self-unknown',stop:true,inputs:frames(horizon),report};
    memory.anchorX??=x;
    memory.direction??=snapshot.self.id%2?-1:1;
    if(Math.abs(x-memory.anchorX)>=64)memory.direction=Math.sign(memory.anchorX-x);
    const direction=memory.direction;
    const pace=watch(snapshot,memory,horizon,'keep-moving',report);
    for(const f of pace.inputs){
      f.direction=direction;
      if(report.watching===undefined)f.targetX=direction;
    }
    // Keep running while echoing one nearby takeoff. Require a fresh
    // floor-level observation of the same tee so an airborne arrival,
    // a new target or a falling player cannot start a jump chain.
    const partner=snapshot.players?.find(p=>p.id===report.watching&&p.position);
    const prior=memory.pacePartner,at=snapshot.gameTick;
    memory.pacePartner=null;
    if(!memory.echoed&&partner&&snapshot.self.grounded&&Number.isInteger(at)&&dist(snapshot.self.position,partner.position)<448){
      const dy=partner.position.y-snapshot.self.position.y;
      const vy=partner.velocity?.y/256;
      if(Math.abs(dy)<32&&Math.abs(vy)<=1)memory.pacePartner={id:partner.id,at};
      if(prior?.id===partner.id&&at>prior.at&&at-prior.at<=12){
        if(dy<0&&dy>-192&&vy<-7){
          pace.inputs[0].jump=true;
          report.jumpWith=partner.id;
        }else if(memory.pacePartner&&at-memory.firstGameTick>=54&&at-memory.firstGameTick<90){
          // Rotate the invitation through the visible players. Leave
          // the first second for a human to take the lead.
          if(takesLead(snapshot)){
            pace.inputs[0].jump=true;
            report.invite=partner.id;
          }
        }
        memory.echoed=pace.inputs[0].jump;
      }
    }
    return pace;
  }
  return {reason:'variant-unknown',stop:true,inputs:frames(horizon),report};
}
function simon(snapshot,memory,horizon){
  const {variant,round}=snapshot.mode;
  const report={microgame:'simon',variant,round};
  if(!['jump','look-up','look-down','ignore'].includes(variant))
    return {reason:'variant-unknown',stop:true,inputs:frames(horizon),report};
  const targetY=variant==='look-up'?-100:variant==='look-down'?100:0;
  const inputs=frames(horizon,{targetX:targetY?0:1,targetY});
  // The server reads the held button during its scoring window. A single
  // jump edge can be over before that window opens.
  if(variant==='jump')for(const f of inputs)f.jump=true;
  return {reason:'simon-'+variant,inputs,report};
}
// Only the local instruction determines our role. Prefer a visible
// bomb skin when evading, falling back to proximity on older clients.
function kamikaze(snapshot,memory,horizon){
  const {variant,round}=snapshot.mode,{self,tick}=snapshot;
  const report={microgame:'kamikaze',variant,round};
  if(!['chase','evade'].includes(variant))
    return {reason:'variant-unknown',stop:true,inputs:frames(horizon),report};
  if(!self?.position)return {reason:'self-unknown',stop:true,inputs:frames(horizon),report};
  const me=self.position;
  const visible=(snapshot.players??[]).filter(p=>p.id!==self.id&&Number.isFinite(p.position?.x)&&Number.isFinite(p.position?.y))
    .sort((a,b)=>dist(me,a.position)-dist(me,b.position));
  const bomb=variant==='evade'&&visible.find(p=>p.skin==='bomb');
  const near=bomb||visible[0];
  if(!near){
    memory.track=null;
    return {reason:'look-around',inputs:frames(horizon),report};
  }
  const {x,y}=near.position,distance=dist(me,near.position);
  const prev=memory.track;
  memory.track={id:near.id,x,y,tick};
  const lead=prev?.id===near.id&&tick>prev.tick&&tick-prev.tick<=16?Math.min(2,8/(tick-prev.tick)):0;
  const dx=x-me.x,dy=y-me.y,side=Math.sign(dx)||(self.id<near.id?1:-1);
  const aim={targetX:Math.round(dx)||side,targetY:Math.round(dy)};
  Object.assign(report,{target:{x,y},distance,bombVisible:!!bomb});
  // Running into an outer wall lets the bomb close the last few tiles.
  // Commit to the crossing briefly so the next snapshot cannot steer us
  // straight back into that corner while the bomb is still in front.
  if(bomb&&snapshot.region?.game){
    if(self.grounded&&distance<210&&Math.abs(dy)<134&&!(memory.vault?.until>tick)){
      const {x:left,y:top,width,height,game}=snapshot.region;
      const row=Math.floor(me.y/32)-top;
      for(let d=16;d<=144;d+=32){
        const col=Math.floor((me.x-side*d)/32)-left;
        if(col<0||col>=width||row<3||row>=height)break;
        if([0,1,2,3].every(i=>[1,3,60,61,62].includes(game[(row-i)*width+col]))){
          memory.vault={direction:side,start:tick,until:tick+24};
          break;
        }
      }
    }
    if(memory.vault?.until>tick){
      const inputs=frames(horizon,{...aim,direction:memory.vault.direction});
      inputs[0].jump=tick===memory.vault.start;
      return {reason:'vault-corner',inputs,report};
    }
  }
  const chase=variant==='chase';
  // A short tug can close the gap between equally fast runners.
  // Release on the next refresh so the runner can change sides.
  const rule=snapshot.mode.server;
  if(chase&&!memory.survival&&snapshot.session?.mapName==='WarioWare'&&
     snapshot.mode.allowHook===true&&rule?.allowHook===true&&
     rule.round===round&&rule.microgameId==='kamikaze'&&self.hookState===0&&
     !(memory.hookBlockedUntilTick>tick)&&!(memory.tugCooldown>tick)&&
     distance>120&&distance<308&&Math.abs(dy)<112&&side*near.velocity?.x>2*256){
    const dt=Math.min(10,Math.max(0,tick-(snapshot.gameTick??tick))+Math.ceil(distance/80));
    const tx=Math.round(dx+near.velocity.x*dt/256),ty=Math.round(dy+(near.velocity.y??0)*dt/256);
    const inputs=frames(horizon,{direction:side,targetX:tx||side,targetY:ty});
    for(let i=0;i<Math.min(8,horizon);i++)inputs[i].hook=true;
    // Leave more than a second to break away before another tug.
    memory.tugCooldown=tick+64;
    return {reason:'hook-tug',inputs,report};
  }
  // A second jump caps horizontal acceleration and can strand us on
  // the shelf above a runner. Match the run even inside blast range.
  const running=chase&&dy>=-24&&dy<144&&side*(near.velocity?.x??0)>3*256&&near.velocity?.y>=-2*256;
  if(running)return {reason:'match-run',inputs:frames(horizon,{...aim,direction:side}),report};
  if(!chase&&distance>352||chase&&distance<60)
    return {reason:chase?'shadow':'watch',inputs:frames(horizon,aim),report};
  const destination=chase?{x:x+(x-(prev?.x??x))*lead,y:y+(y-(prev?.y??y))*lead}:{x:me.x-side*192,y:me.y};
  report.destination=destination;
  const jump=self.grounded===true&&(chase?dy<-36:distance<100);
  return {reason:variant,inputs:frames(horizon,{...aim,direction:Math.sign(destination.x-me.x),jump}),report};
}
function grenadejump(snapshot,memory,horizon){
  const report={microgame:'grenadejump',round:snapshot.mode.round};
  const {tick,self}=snapshot;
  if(memory.captured)return watch(snapshot,memory,horizon,'watch-landing',report);
  const lead=Number.isInteger(snapshot.gameTick)?tick-snapshot.gameTick:null;
  const launch=self?.grounded===true&&Number.isInteger(tick)&&lead>0&&tick>=(memory.nextShot??0);
  const inputs=frames(horizon,{targetX:0,targetY:100,wantedWeapon:4});
  if(launch){
    // FireWeapon reads direct input several ticks before the movement
    // core applies jump. A simultaneous shot explodes first, then the
    // air jump overwrites the upward impulse. Let takeoff lead the shot.
    inputs[0].jump=true;
    // Use the measured gap between the predicted input tick and the
    // rendered game tick. The gap changes as clients join the server.
    memory.fireTick=tick+lead;
    report.lead=lead;
    memory.nextShot=tick+30;
  }
  // A short refresh can replace the queue between takeoff and the shot.
  const offset=memory.fireTick-tick;
  if(offset>=0&&offset<horizon)inputs[offset].fire=true;
  return {reason:launch?'grenade-jump':offset>=0?'fire-down':'await-landing',inputs,report};
}
function superjump(snapshot,memory,horizon){
  if(memory.captured)return watch(snapshot,memory,horizon,'watch-landing',{microgame:'superjump',round:snapshot.mode.round});
  // The spawn platforms overlap. Keep the nearest clear column until
  // above them. Only use solid tiles in the current local map window.
  const {self,region}=snapshot;
  const {x,y}=self.position;
  const row=Math.floor((y-14)/32);
  if(region?.game){
    const solid=(col,r)=>[1,3].includes(region.game[(r-region.y)*region.width+col-region.x]);
    const open=col=>{
      if(col<region.x||col>=region.x+region.width)return false;
      for(let r=row;r>=Math.max(region.y,row-18);r--)if(solid(col,r))return false;
      return true;
    };
    if(!Number.isFinite(memory.laneX)||!open(Math.floor(memory.laneX/32))){
      let best=Infinity;
      for(let col=region.x;col<region.x+region.width;col++){
        const cx=col*32+16,d=Math.abs(cx-x);
        if(d>=best||d>384||!open(col)||!open(col-1)||!open(col+1))continue;
        best=d;memory.laneX=cx;
      }
    }
  }
  const vx=(self.velocityMilli?.x??0)/1000;
  const steer=(memory.laneX??x)-x-5*vx;
  const inputs=frames(horizon,{direction:Math.abs(steer)>14?Math.sign(steer):0,targetX:0,targetY:-100});
  // Each fresh edge uses the mode's replenished jump. Preserve phase
  // over replans so that every press has an intervening release.
  for(let i=0;i<inputs.length;i++)inputs[i].jump=(snapshot.tick+i)%4===0;
  return {reason:'climb',inputs,report:{microgame:'superjump',round:snapshot.mode.round,laneX:memory.laneX}};
}
// Both the rising acid and the Ninja arena have suspended platforms.
// Clear the overhang before jumping, then turn back above its lip.
function climbLedge(snapshot,memory,horizon){
  const {self,region}=snapshot,{x,y}=self.position;
  const report={microgame:snapshot.mode.microgameId,round:snapshot.mode.round};
  // The broadcast can arrive before the teleport snapshot. Never steer
  // toward an overhead ledge left behind in the previous room.
  const previous=memory.ledge;
  if(previous&&region?.game&&(previous.left<region.x*32||previous.right>(region.x+region.width)*32||
     previous.y<region.y*32||previous.y>=(region.y+region.height)*32))memory.ledge=null;
  const landed=self.grounded&&memory.ledge&&y<=memory.ledge.y-14&&x>=memory.ledge.left&&x<=memory.ledge.right;
  if(region?.game&&(!memory.ledge||landed)){
    const solid=(col,row)=>[1,3].includes(region.game[(row-region.y)*region.width+col-region.x]);
    let nearest=Infinity;
    for(let row=region.y;row<region.y+region.height;row++){
      const rise=y-row*32;
      if(rise<32||rise>260)continue;
      for(let col=region.x+1;col<region.x+region.width-1;col++){
        if(!solid(col,row)||solid(col-1,row)||solid(col,row-1))continue;
        let end=col;
        while(end<region.x+region.width&&solid(end,row))end++;
        if(end-col<2||end>=region.x+region.width)continue;
        const left=col*32,right=end*32,center=(left+right)/2;
        const distance=Math.hypot(x-center,rise);
        if(distance>=nearest)continue;
        nearest=distance;
        const side=Math.sign(x-center)||(self.id%2?1:-1);
        memory.ledge={left,right,y:row*32,center,side,rise};
      }
    }
  }
  const ledge=memory.ledge;
  if(!ledge)return {reason:'find-ledge',inputs:frames(horizon),report};
  const {left,right,side,center}=ledge,edge=side>0?right:left;
  const vx=(self.velocityMilli?.x??0)/1000,vy=(self.velocityMilli?.y??0)/1000;
  const above=y<=ledge.y-14;
  if(above&&self.grounded&&x>=left&&x<=right){
    return watch(snapshot,memory,horizon,'on-ledge',report);
  }
  const outside=(x-edge)*side;
  const away=outside<12&&!above;
  const goal=above?center:edge+side*40;
  const drift=goal-x-vx*(above?6:3);
  const direction=Math.abs(drift)<10?0:Math.sign(drift);
  const jump=self.grounded?outside>=-12:!above&&vy>=(ledge.rise>220?-1:-5)&&!(self.jumped&2);
  const inputs=frames(horizon,{direction,jump,targetX:Math.round(center-x)||1,targetY:Math.round(ledge.y-y)});
  return {reason:above?'land-on-ledge':away?'clear-overhang':'rise-beside-ledge',inputs,report:{...report,ledge,jump}};
}
// Bombs are ordinary grenades in this mode. Track the nearest one
// while the controller compares escape paths against the visible arcs.
function bombrain(snapshot,memory,horizon){
  const {self,arcs}=snapshot,report={microgame:'bombrain',round:snapshot.mode.round};
  if(!self||!arcs)return {reason:'arcs-unavailable',stop:true,inputs:frames(horizon),report};
  const bomb=arcs.filter(a=>a.type===3).sort((a,b)=>dist(a,self.position)-dist(b,self.position))[0];
  if(!bomb)return watch(snapshot,memory,horizon,'watch-sky',report);
  return {reason:'dodge-bombs',report,inputs:frames(horizon,{
    targetX:Math.round(bomb.x-self.position.x)||1,targetY:Math.round(bomb.y-self.position.y)})};
}
function passball(snapshot,memory,horizon,goal,report){
  const {arcs,self,players,tick}=snapshot,center=goal.midfield,here=self.position;
  if(!Number.isFinite(center)||!arcs)return {reason:'court-unknown',stop:true,inputs:frames(horizon),report};
  // The prompt and the first post-teleport snapshot can arrive separately.
  if(Math.abs(here.y-goal.y)>800||Math.abs(here.x-center)>1200||here.x===center&&!memory.side)
    return {reason:'await-court',inputs:frames(horizon),report};
  memory.side??=Math.sign(here.x-center);
  const side=memory.side,depth=side*(here.x-center);
  report.side=side;
  if(snapshot.mode.courtClosed)return watch(snapshot,memory,horizon,'watch-score',report);
  const me=players.find(p=>p.id===self.id);
  const nearby=players.filter(p=>p.id!==self.id&&!p.teeLabel&&p.position&&Math.abs(p.position.y-goal.y)<320);
  const mates=nearby.filter(p=>(p.position.x-center)*side>0);
  // Fill lanes from front to back, preserving the players' current
  // order. A third player needs their own lane. A teammate who is
  // already deep should not pull both defenders into the back corner.
  const rank=mates.filter(p=>{
    const other=side*(p.position.x-center);
    return other<depth||other===depth&&p.id<self.id;
  }).length;
  const guard=mates.length?224+Math.round(400*rank/mates.length):384;
  // A deliberate carry out of the back corner puts the first bounce
  // across midfield. Lob past a close defender, skip short when deep.
  if(me?.weapon===3){
    const carry=depth>640;
    const ready=!carry&&tick>=(memory.nextThrow??0);
    const front=nearby.some(p=>{
      const away=(center-p.position.x)*side;
      return away>0&&away<420;
    });
    const high=front||depth>420;
    const direction=carry?-side:Math.abs(guard-depth)>64?Math.sign(guard-depth)*side:0;
    const targetY=high?-92:-Math.max(12,Math.round(depth/14));
    const inputs=frames(horizon,{direction,targetX:-side*100,targetY,wantedWeapon:4});
    if(ready){inputs[0].fire=true;memory.nextThrow=tick+12;}
    return {reason:carry?'carry-ball':ready?'pass-ball':'hold-ball',inputs,report};
  }
  // Exclude outgoing balls, including the one we just threw. Leave a
  // nearby teammate's pickup alone. Resolve a shared spawn by player id.
  const balls=arcs.filter(a=>a.type===3&&(a.x-center)*side>48&&
    (a.samples[2]-a.samples[0])*side>=-12&&a.y>=goal.y-250);
  // Meet a fast incoming ball one refresh ahead. At floor height
  // the bounce can invalidate that sample, so use the earlier one.
  const pickups=balls.map(ball=>{
    const s=ball.samples;
    if((s[2]-s[0])*side<16)return ball;
    const i=s[5]<goal.y+16?4:2;
    return {x:s[i],y:Math.min(s[i+1],goal.y)};
  });
  const team=[me?.position?me:self,...mates.filter(p=>p.weapon!==3)];
  const choices=team.flatMap(p=>pickups.map(ball=>({id:p.id,ball,d:dist(p.position,ball)})))
    .sort((a,b)=>a.d-b.d||a.id-b.id||a.ball.x-b.ball.x);
  const assigned=new Map(),taken=new Set();
  for(const {id,ball} of choices){
    if(assigned.has(id)||taken.has(ball))continue;
    assigned.set(id,ball);
    taken.add(ball);
    if(id===self.id)break;
  }
  const ball=assigned.get(self.id),x=ball?.x??center+side*guard;
  const dx=x-here.x,dy=(ball?.y??goal.y)-here.y;
  const dir=Math.sign(dx);
  const steps=Math.max(0,Math.ceil((Math.abs(dx)-14)/10));
  const inputs=frames(horizon,{targetX:Math.round(dx)||-side,targetY:Math.round(dy)});
  for(let i=0;i<Math.min(steps,inputs.length);i++)inputs[i].direction=dir;
  if(!steps&&!ball)return watch(snapshot,memory,horizon,'guard-court',report);
  return {reason:ball?'collect-ball':'return-court',inputs,report};
}
// Propose movement toward the observed win tile. The existing rolling
// planner can propose jump/brake alternatives and score their native traces;
// there is no map-specific jump-distance rule here.
function gettoend(snapshot,memory,horizon){
  const goal=snapshot.goal?.finisher,self=snapshot.self,mode=snapshot.mode;
  const report={microgame:mode.microgameId,round:mode?.round??null,goal:goal?{x:goal.x,y:goal.y,cell:goal.cell??null,source:goal.source??null}:null};
  const stop=(reason,extra)=>({reason,stop:true,inputs:frames(horizon),report:{...report,...extra}});
  if(!goal||!Number.isFinite(goal.x)||!Number.isFinite(goal.y))return stop('no-finisher-known');
  const colors=mode.microgameId==='tilecolors';
  const marker=colors?snapshot.source?.tile:mode.microgameId==='passball'?180:['reachendnade1','piggyback'].includes(mode.microgameId)?178:mode.microgameId==='reachendnade2'?179:189;
  if(!Number.isInteger(marker)||goal.source!=='map-tile:'+marker||goal.tile!==marker)return stop('finisher-untraceable');
  if(!self||!Number.isFinite(self.position?.x)||!Number.isFinite(self.position?.y))return stop('self-unknown');
  if(!goal.sessionKey||!snapshot.session?.key||goal.sessionKey!==snapshot.session.key)return stop('finisher-session-mismatch');
  if(!goal.map||goal.map.name!==snapshot.session.mapName||goal.map.crc!==snapshot.session.mapCrc)return stop('finisher-map-mismatch');
  if(!Number.isFinite(goal.observedAt)||!Number.isFinite(snapshot.observedAt)||goal.observedAt>snapshot.observedAt||snapshot.observedAt-goal.observedAt>FINISHER_MAX_AGE_MS)return stop('finisher-stale');
  if(!Number.isInteger(goal.observedTick)||!Number.isInteger(snapshot.observedTick)||goal.observedTick>snapshot.observedTick)return stop('finisher-tick-invalid');
  const dx=goal.x-self.position.x,dy=goal.y-self.position.y,distance=Math.hypot(dx,dy);
  if(mode.microgameId==='passball')return passball(snapshot,memory,horizon,goal,report);
  if(colors){
    if(mode.variant!=='follow-color'||marker<185||marker>188||!goal.door)return stop('room-unknown');
    const door=goal.door,pos=self.position;
    // The four rooms span 39 by 15 tiles. A prompt can arrive while
    // the tee is still in the lobby. Do not aim there or record an exit.
    if(Math.abs(door.x-pos.x)>1280||Math.abs(door.y-pos.y)>512)
      return {reason:'await-room',inputs:frames(horizon),report};
    if(memory.color!==marker){
      memory.exit=memory.door;
      memory.door=door;
      memory.color=marker;
    }
    const depth=(pos.x-door.x)*door.dir;
    // A tee can come to rest on the entrance itself. A fresh run-up
    // there can walk it off the requested tile just before the check.
    const settled=self.grounded&&Math.abs(self.velocityMilli?.x)<=1000&&
      Math.floor(pos.x/32)===goal.cell?.x&&Math.floor(pos.y/32)===goal.cell?.y;
    const inside=settled||depth>=12&&Math.abs(pos.y-door.y)<130;
    if(inside&&!memory.exit){
      const stay=watch(snapshot,memory,horizon,'in-room',report);
      // Brake just inside the door. A deep landing costs the next trip
      // across the arena most of the three-second color window.
      if((self.velocityMilli?.x??0)*door.dir>3000){
        for(let i=0;i<(self.grounded?2:4);i++)stay.inputs[i].direction=-door.dir;
      }
      return stay;
    }
    if(memory.exit&&(pos.x-memory.exit.x)*memory.exit.dir<-36)memory.exit=null;
    // A tee below the lip must jump before running. Replanning an
    // eight-tick run-up every eight ticks can defer takeoff forever.
    if(memory.exit&&self.grounded&&pos.y>memory.exit.y+64){
      const direction=-memory.exit.dir;
      return {reason:'jump-out',inputs:frames(horizon,{direction,jump:true,targetX:100*direction,targetY:-100}),report:{...report,exiting:true}};
    }
    // Run off the opposite sill before jumping. While dropping into
    // midfield, land to recover both jumps for the high doorway.
    const upper=marker===185||marker===187;
    // A low ceiling can catch the hook as we turn back towards an
    // upper room. Release and move out past the lip before aiming up.
    if(upper&&!memory.exit&&depth>=-36&&pos.y-door.y>160&&!self.grounded&&self.velocityMilli?.y>=0){
      const direction=-door.dir;
      return {reason:'clear-ceiling',inputs:frames(horizon,{direction,targetX:100*direction,targetY:-40}),report};
    }
    const falling=!self.grounded&&pos.y-door.y>200&&self.velocityMilli?.y>0;
    if((upper||pos.y-door.y>96)&&Math.abs(door.x-pos.x)>(falling?320:512)){
      const direction=Math.sign(door.x-pos.x);
      return {reason:'room-runup',inputs:frames(horizon,{direction,targetX:100*direction,targetY:-40}),report};
    }
    const crossing=memory.exit&&memory.exit.dir!==door.dir;
    const dest=memory.exit?{x:memory.exit.x-memory.exit.dir*(crossing?350:76),y:memory.exit.y}
      :{x:door.x+door.dir*26,y:door.y};
    const x=dest.x-pos.x,y=dest.y-pos.y;
    const jump=self.grounded&&y<-50&&(!!memory.exit||Math.abs(x)<(y<-200?560:330));
    return {reason:'toward-finisher',inputs:frames(horizon,{direction:Math.sign(x),jump,
      targetX:Math.round(x)||1,targetY:Math.round(y)}),report:{...report,destination:dest,exiting:!!memory.exit}};
  }
  if(mode.microgameId==='piggyback'){
    if(!['run','catch'].includes(mode.variant))return stop('variant-unknown');
    // Role skins may arrive before the race teleport. A lobby tee
    // above and behind us is not a runner to turn around and chase.
    if(Math.abs(dy)>800)return {reason:'await-track',inputs:frames(horizon),report};
    if(memory.captured)return watch(snapshot,memory,horizon,'watch-landing',report);
    // Keep sprinting through the line until the server confirms a win.
    // A slow runner can be a full tee behind the local prediction.
    if(mode.variant==='run'){
      const body=snapshot.players.find(p=>p.id===self.id&&p.position&&Math.abs(p.position.y-goal.y)<=800)??self;
      const hunter=snapshot.players.filter(p=>p.id!==self.id&&p.skin==='pinky'&&p.position&&
        Math.abs(p.position.x-body.position.x)<320&&Math.abs(p.position.y-body.position.y)<360)
        .sort((a,b)=>dist(a.position,body.position)-dist(b.position,body.position))[0];
      const closing=hunter?Math.max(0,((hunter.velocity?.x??0)-(body.velocity?.x??0))/256):0;
      const lead=Math.min(16,Math.max(0,snapshot.tick-snapshot.gameTick||0));
      // A rider can keep ground speed in the air until it turns.
      // Release the first jump, then climb again before our apex
      // if the rider is still underneath. Keep running to the line.
      const gap=hunter?body.position.x-hunter.position.x:Infinity;
      const near=!!hunter&&dx>48&&gap<=(self.grounded?108+closing*(lead+10):160);
      const air=near&&!self.grounded&&Number.isInteger(self.jumped)&&!(self.jumped&2)&&
        self.velocityMilli?.y>=-7900&&hunter.position.y>body.position.y+30;
      // On landing, let an airborne rider pass over us. Jumping
      // straight back up puts our tee inside its capture radius.
      const overhead=hunter&&hunter.position.y<self.position.y-36;
      const jump=near&&(self.grounded&&!overhead||air);
      return {reason:jump?'evade-rider':'run-through',inputs:frames(horizon,{
        direction:1,jump,targetX:hunter?-100:100,targetY:hunter?-14:0}),report};
    }
    const runners=snapshot.players.filter(p=>p.id!==self.id&&p.skin==='twintri'&&p.position&&Math.abs(p.position.y-goal.y)<=800)
      .sort((a,b)=>dist(a.position,self.position)-dist(b.position,self.position));
    const runner=runners[0];
    if(runner){
      const x=runner.position.x+(runner.velocity?.x??0)*8/256;
      const direction=Math.sign(x-self.position.x),height=runner.position.y-self.position.y;
      return {reason:'intercept-runner',inputs:frames(horizon,{direction,jump:height<-55&&self.grounded,
        targetX:Math.round(x-self.position.x)||1,targetY:Math.round(height)}),report:{...report,runner:runner.id}};
    }
  }
  if(['reachendnade1','reachendnade2'].includes(mode.microgameId)){
    // On the reverse course the finish is to the right of the lobby
    // but far left of the spawn. Wait for the teleport so we never
    // steer into the other race's finish tile.
    if(Math.abs(dy)>800)return {reason:'await-track',inputs:frames(horizon),report};
    if(memory.captured){
      if(snapshot.arcs?.some(a=>a.type===3&&dist(a,self.position)<460))
        return {reason:'dodge-bombs',inputs:frames(horizon),report};
      return watch(snapshot,memory,horizon,'watch-landing',report);
    }
    // Aim for the bottom of the finish strip before braking. In the
    // elevated lane, the next column is an active grenade emitter.
    if(Math.abs(dx)<540&&Number.isFinite(goal.floorY))
      return {reason:'toward-finisher',inputs:frames(horizon,{direction:Math.sign(dx),targetX:Math.sign(dx)||1}),
        report:{...report,destination:{x:goal.x,y:goal.floorY},landing:true}};
  }
  if(mode.microgameId==='train'){
    // Several games share the same win tile. Only remember an exit
    // once we are on the approach level, clear of the lobby.
    if(!memory.runDir&&Math.abs(dy)>800)
      return {reason:'await-train',inputs:frames(horizon),report};
    memory.runDir??=Math.sign(dx)||1;
    memory.exitX??=goal.x;
    const dir=memory.runDir,into=(self.position.x-memory.exitX)*dir;
    // Save the air jump for the opening. Once through, climb the wall
    // on the entrance side, clear of the moving train below.
    if(into>=0){
      const above=dy>44;
      const jump=!above&&!memory.leapt&&!(self.jumped&2);
      if(jump)memory.leapt=true;
      const targetX=-dir*Math.round(into+32);
      const inputs=frames(horizon,{direction:into<56?dir:0,jump,hook:above,targetX,targetY:-255});
      return {reason:above?'train-climb':'train-clear',inputs,report:{...report,into,jump}};
    }
  }
  if(Math.abs(dx)<8&&Math.abs(dy)<8)return {reason:'finisher-reached',inputs:frames(horizon),report:{...report,dx,dy}};
  const jump=dy<-40&&self.grounded===true;
  return {reason:'toward-finisher',inputs:frames(horizon,{direction:Math.abs(dx)<8?0:Math.sign(dx),jump,targetX:Math.sign(dx)||1,targetY:0}),report:{...report,dx,dy,distance,jump}};
}
// Target uses a server-controlled tee. Firing the wrong weapon can
// eliminate us, so first request the switch, then wait to observe it.
function target(snapshot,memory,horizon){
  const {self,tick,players,tuning,mode}=snapshot;
  const weapon={pistol:1,shotgun:2,grenades:3,laser:4}[mode.variant];
  const report={microgame:'target',variant:mode.variant,round:mode.round};
  if(!Number.isInteger(weapon))return {reason:'variant-unknown',stop:true,inputs:frames(horizon),report};
  if(memory.captured)return watch(snapshot,memory,horizon,'watch-landing',report);
  const visible=players.filter(p=>p.id!==self.id&&p.teeLabel==='HIT ME'&&p.position);
  if(visible.length!==1)return {reason:'locate-target',inputs:frames(horizon,{wantedWeapon:weapon+1}),report};
  const foe=visible[0],dx=foe.position.x-self.position.x,dy=foe.position.y-self.position.y;
  const distance=Math.hypot(dx,dy);
  const me=players.find(p=>p.id===self.id),active=me?.weapon;
  const projectile=weapon===1?'gun':weapon===3?'grenade':null;
  const speed=projectile&&tuning?.values?.[projectile+'_speed']/tuning?.scale/50;
  let aimY=dy,clear=true;
  if(speed>0){
    // Lead a vertical sweep by the projectile flight time and compensate
    // for the observed curvature. This mod's shotgun is a straight laser.
    const vy=Math.max(-8,Math.min(8,(foe.velocity?.y??0)/256));
    const bend=(tuning.values[projectile+'_curvature']??0)/tuning.scale;
    for(let pass=0;pass<3;pass++){
      const travel=Math.max(0,Math.hypot(dx,aimY)-21);
      const future=dy+vy*(1+travel/speed);
      aimY=future-bend*travel*travel/10000;
      // Avoid shooting down through the platform or through the upper
      // lip when the target is out of the shooting lane.
      clear=future<50&&aimY>-460;
    }
  }
  // The server encodes the infinite-ammo pistol as zero in snapshots.
  const canFire=active===weapon&&(weapon===1||me.ammoCount!==0)&&clear&&tick>=(memory.nextShot??0);
  const scale=Math.min(1,1900/Math.max(1,Math.abs(dx),Math.abs(aimY)));
  const inputs=frames(horizon,{wantedWeapon:weapon+1,targetX:Math.round(dx*scale)||1,targetY:Math.round(aimY*scale)});
  if(canFire){
    inputs[0].fire=true;
    memory.nextShot=tick+(weapon===1?14:28);
  }
  return {reason:active!==weapon?'equip':canFire?'shoot-target':'track-target',inputs,report:{...report,distance}};
}
function cow(snapshot,memory,horizon){
  const {self,players,mode}=snapshot;
  const report={microgame:'cow',round:mode.round};
  const corridor=snapshot.session.mapCrc===-1594595859,center=13680;
  const cows=players.filter(p=>p.id!==self.id&&p.teeLabel==='cow'&&p.skin==='giraffe'&&p.position);
  if(memory.captured){
    // Clear the next tee's hammer line after scoring.
    if(cows.length===1&&dist(self.position,cows[0].position)<104){
      const cowX=cows[0].position.x;
      // The end stops leave too little space to pass on the wall side.
      const direction=corridor&&Math.abs(cowX-center)>2016?
        Math.sign(center-cowX):Math.sign(self.position.x-cowX)||1;
      return {reason:'make-room',inputs:frames(horizon,{direction,targetX:-direction}),report};
    }
    return watch(snapshot,memory,horizon,'watch-landing',report);
  }
  if(cows.length!==1){
    // Cow spawns are on both ends of the WarioWare corridor, beyond
    // the 1000 px snapshot radius. Sweep one half then cross the room.
    // Never swing at an unseen target or at an ambiguous label.
    if(!cows.length&&corridor&&self.grounded){
      // The lobby can be grounded on the first frame. A change of
      // floor beyond the visible area starts a new sweep after the warp.
      const first=(memory.roomSeat??self.id)%2?1:-1;
      if(memory.searchY==null||Math.abs(self.position.y-memory.searchY)>800){
        memory.searchY=self.position.y;
        // The farthest spawns are 2048 px from the center. Move
        // 40 px inside snapshot range, even from an off-center start.
        memory.turnX=Math.abs(self.position.x-center)<512?
          center+first*1088:self.position.x+first*1152;
        memory.searchDir=first;
      }
      // Once the first side is clear, finish the opposite sweep.
      // Turning again can leave the farthest spawn just out of view.
      if((self.position.x-memory.turnX)*first>=0)memory.searchDir=-first;
      const direction=memory.searchDir;
      return {reason:'search-cow',inputs:frames(horizon,{direction,targetX:direction,wantedWeapon:1}),report};
    }
    return {reason:'locate-cow',inputs:frames(horizon),report};
  }
  const pos=cows[0].position,distance=dist(self.position,pos);
  const dx=pos.x-self.position.x,dy=pos.y-self.position.y;
  const inputs=frames(horizon,{direction:Math.abs(dx)>20?Math.sign(dx):0,jump:self.grounded&&dy<-32,
    wantedWeapon:1,targetX:Math.round(dx)||1,targetY:Math.round(dy)});
  if(distance<65)inputs[0].fire=true;
  return {reason:distance<65?'milk-cow':'approach',inputs,report:{...report,target:pos,distance}};
}
// The client map exposes four entrances. It cannot tell which two
// the server picked. Alternate the two reachable floor doors by player
// and round. Jump over the lip and let gravity take the tee through.
function luckydoor(snapshot,memory,horizon){
  const {self,session,region,mode}=snapshot;
  const report={microgame:'luckydoor',round:mode.round};
  if(session.mapName!=='WarioWare'||session.mapCrc!==-1594595859)
    return {stop:true,reason:'door-map-unknown',inputs:frames(horizon),report};
  if(!memory.door){
    const number=16+((memory.roomSeat??self.id)+mode.round)%2;
    const cells=region?.specials?.filter(p=>p.teleType===10&&p.teleNumber===number);
    if(cells?.length!==4)return watch(snapshot,memory,horizon,'locate-door',report);
    const col=Math.min(...cells.map(p=>p.x)),row=Math.min(...cells.map(p=>p.y));
    if(![0,1].every(dx=>[0,1].every(dy=>cells.some(p=>p.x===col+dx&&p.y===row+dy))))
      return {stop:true,reason:'door-geometry-unknown',inputs:frames(horizon),report};
    memory.door={x:(col+1)*32,y:(row+1)*32,number};
  }
  const door=memory.door,dx=door.x-self.position.x,dy=door.y-self.position.y;
  if(memory.captured||Math.abs(dy)>640)return watch(snapshot,memory,horizon,'watch-landing',report);
  const vx=(self.velocityMilli?.x??0)/1000;
  const steer=dx-vx*(self.grounded?2:6);
  const jump=self.grounded&&Math.abs(dx)<215;
  const direction=Math.abs(steer)<8?0:Math.sign(steer);
  const inputs=frames(horizon,{direction,jump,targetX:Math.round(dx)||1,targetY:Math.round(dy)});
  return {reason:'enter-door',inputs,report:{...report,door}};
}
// The server introduces the Ninja after a delay. Other players share
// the survival objective. Only react to the unique visible NPC.
function ninjasurvival(snapshot,memory,horizon){
  const {self,players}=snapshot,report={microgame:'ninjasurvival',round:snapshot.mode.round};
  const threats=players.filter(p=>p.id!==self?.id&&p.teeLabel==='Ninja'&&p.position);
  // Use the quiet opening to reach the upper platforms. Once the
  // Ninja has been seen, a missing snapshot is not a fresh start.
  if(!threats.length&&self?.position&&!memory.seenNinja&&snapshot.region?.game){
    const climb=climbLedge(snapshot,memory,horizon);
    if(climb.report.ledge)return climb;
  }
  if(!self||threats.length!==1)return watch(snapshot,memory,horizon,'no-threat',report);
  memory.seenNinja=true;
  const threat=threats[0],dx=threat.position.x-self.position.x,dy=threat.position.y-self.position.y;
  const distance=Math.hypot(dx,dy),away=-Math.sign(dx||1);
  // A full run carries us off a five-tile platform. Take a short
  // step toward the screened side and leave room to brake at the lip.
  const {region}=snapshot,{x,y}=self.position;
  const aim={targetX:Math.round(dx)||1,targetY:Math.round(dy)};
  if(self.grounded&&region?.game&&dy>64){
    const row=Math.floor((y+20)/32)-region.y;
    const solid=col=>col>=0&&col<region.width&&[1,3].includes(region.game[row*region.width+col]);
    const col=Math.floor(x/32)-region.x;
    if(solid(col)){
      let a=col,b=col;
      while(solid(a-1))a--;
      while(solid(b+1))b++;
      const left=(a+region.x)*32,right=(b+1+region.x)*32;
      const center=(left+right)/2,side=Math.sign(center-threat.position.x);
      const near=side===1?left:right;
      const toCover=(center-x)*side+(right-left)/4;
      if(a>0&&b+1<region.width&&right-left>=128&&right-left<=224&&side&&
         Math.abs(threat.position.x-near)<96&&dy<280&&threat.velocity?.y<-3*256&&
         Math.abs(self.velocityMilli?.x)<2000&&toCover>=24){
        const duration=toCover>=60?5:3;
        const inputs=frames(horizon,aim);
        for(let i=0;i<duration;i++)inputs[i].direction=side;
        return {reason:'shift-cover',inputs,report};
      }
      if(dy>96&&x-left>=20&&right-x>=20&&Math.abs(self.velocityMilli?.x)<2000&&
         solid(Math.floor((x+dx*20/dy)/32)-region.x)){
        if(players.some(p=>p.id!==self.id&&!p.teeLabel&&p.position&&
           Math.abs(p.position.x-x)<144&&Math.abs(p.position.y-y)<24))
          return watch(snapshot,memory,horizon,'share-cover',report);
        return {reason:'hold-cover',inputs:frames(horizon,aim),report};
      }
    }
  }
  // TeeWare only scores pistol impacts in the target game. In this
  // shared survival round keep the line clear for nearby players.
  const inputs=frames(horizon,{direction:distance<650?away:0,jump:distance<96&&self.grounded,
    targetX:Math.round(dx)||1,targetY:Math.round(dy)});
  return {reason:distance<650?'retreat-from-threat':'track-threat',inputs,
    report:{...report,distance,target:threat.position,attackTick:threat.attackTick,velocity:threat.velocity}};
}
// blockfight ("Fight and stay alive!"): survival free-for-all in a shared
// arena. Offense is optional win-condition support. The combat loop is a
// small observation-driven state machine over one target:
//   track (estimate target velocity) -> approach (walk/hook, candidates
//   verify) -> attack (hammer inside reach, aim leads the target) ->
//   recover (progress stagnation picks a bounded alternative: back off and
//   jump, hook-traverse, or drop-reposition) -> reassess.
// All state lives in the caller-owned memory; every decision is derived from
// the current snapshot. Stagnation is measured from real distances, recovery
// actions are bounded, and the round timer bounds the reassess wait.
const SWING_RANGE=74,HOOK_RANGE=340,WALK_IN=150,AIM_LEAD_TICKS=8;
const RECOVER_WINDOW=60,PROGRESS_WINDOW=90,PROGRESS_MIN=12;
// Recovery is a bounded retreat: back off and jump to break the stall, then
// the approach re-plans from the new position. The hook-traverse and
// drop-reposition alternatives were removed after live data showed their
// candidate predictions failing wholesale (empty prediction results) and
// the retreat being the only action that reliably changed the position.
function combatRecover(memory,dx,dy,horizon){
  const back=-Math.sign(dx||1);
  const grounded=memory.selfRef?.grounded===true;
  return {reason:'recover:reverse-jump',inputs:frames(horizon,{direction:back,jump:grounded,wantedWeapon:1,targetX:-Math.sign(dx||1),targetY:0}),report:{recover:'reverse-jump'}};
}
function chooseOpponent(snapshot,memory,others){
  const {self,tick}=snapshot;
  const choices=others.map(p=>({p,d:dist(p.position,self.position)})).sort((a,b)=>a.d-b.d);
  const nearest=choices[0],previous=choices.find(c=>c.p.id===memory.track?.id);
  if(snapshot.mode.microgameId!=='blockfight'||memory.survival||!previous||choices.length===1)return nearest;
  const hooked=choices.find(c=>c.p.id===self.hookedPlayer);
  if(hooked)return hooked;
  // A nearby challenger just swung. Only react to an observed hammer
  // animation, and don't confuse a swing with evidence that it hit us.
  const challenger=choices.find(c=>c.d<=96&&tick-(memory.reactedAt??-Infinity)>=25&&c.p.weapon===0&&c.p.attackTick>0&&
    c.p.attackTick>(memory.reactedAt??0)&&tick>=c.p.attackTick&&tick-c.p.attackTick<=20);
  if(challenger){
    memory.reactedAt=challenger.p.attackTick;
    return challenger;
  }
  // Resist flicker at equal distances. After a two-second exchange
  // invite another nearby opponent, unless that would abandon a duel
  // for someone on the other side of the arena.
  if(tick-memory.track.since>=(memory.switchAt??100)){
    const other=choices.find(c=>c!==previous&&c.d<=Math.min(HOOK_RANGE,nearest.d+96));
    if(other)return other;
  }
  return previous.d<=nearest.d+40||(tick-memory.track.since<24&&previous.d<=nearest.d+96)?previous:nearest;
}
// Direct fire is processed before the predicted movement tick. Use
// both bodies from the same decoded snapshot. A hammer checks a disc
// of radius 42 centered 21 px along our aim, so 63 px is the maximum.
function hammerWindow(snapshot,foe){
  const me=snapshot.players.find(p=>p.id===snapshot.self.id);
  if(!me?.position||!foe.position||!Number.isInteger(me.weapon))return undefined;
  if(me.weapon!==0)return null;
  const dx=foe.position.x-me.position.x,dy=foe.position.y-me.position.y;
  const vx=((foe.velocity?.x??0)-(me.velocity?.x??0))/256;
  const vy=((foe.velocity?.y??0)-(me.velocity?.y??0))/256;
  for(let offset=0;offset<8;offset++){
    // Measured direct-input lag on the local server is 1 to 2 ticks.
    const delay=offset+1.5;
    const x=dx+delay*vx,y=dy+delay*vy;
    if(Math.hypot(x,y)<=60)return {offset,x:Math.round(x)||1,y:Math.round(y)};
  }
  return null;
}
// HitEnemy uses the lobby's suspended platforms. A hook into a
// platform directly under our feet cannot pull the tee below it.
// Walk around the first blocking edge, then reassess the sight line.
function aroundPlatform(region,here,foe){
  const dx=foe.x-here.x,dy=foe.y-here.y;
  if(!region?.game||Math.abs(dy)<64)return 0;
  const solid=(x,y)=>[1,3].includes(region.game[y*region.width+x]);
  const n=Math.ceil(Math.hypot(dx,dy)/14);
  for(let i=1;i<n;i++){
    const x=Math.floor((here.x+dx*i/n)/32)-region.x;
    const y=Math.floor((here.y+dy*i/n)/32)-region.y;
    if(x<0||y<0||x>=region.width||y>=region.height)return 0;
    if(!solid(x,y))continue;
    let a=x,b=x;
    while(a>0&&solid(a-1,y))a--;
    while(b+1<region.width&&solid(b+1,y))b++;
    if(a===0||b===region.width-1)return 0;
    const left=32*(region.x+a)-32,right=32*(region.x+b+1)+32;
    const cost=edge=>Math.abs(here.x-edge)+0.6*Math.abs(foe.x-edge);
    return Math.sign((cost(left)<cost(right)?left:right)-here.x);
  }
  return 0;
}
function blockfight(snapshot,memory,horizon){
  const self=snapshot.self,mode=snapshot.mode;
  memory._tick=snapshot.tick;
  memory.selfRef=self;
  const report={microgame:mode.microgameId,round:mode?.round??null};
  const stop=(reason,extra)=>({reason,stop:true,inputs:frames(horizon),report:{...report,...extra}});
  if(!self||!Number.isFinite(self.position?.x)||!Number.isFinite(self.position?.y))return stop('self-unknown');
  // A round announcement can precede the arena snapshot. A run-up
  // aimed at the lobby would take effect after the teleport.
  const arena=mode.microgameId==='blockfight'&&snapshot.session.mapName==='WarioWare'&&
    snapshot.session.mapCrc===-1594595859;
  if(arena&&self.position.y<8800)
    return {reason:'await-arena',inputs:frames(horizon),report};
  // HitEnemy credits a kill directly. Let the remaining players finish
  // once a new local hammer kill has appeared in the public kill feed.
  if(mode.microgameId==='hitenemy'&&memory.hammerScored){
    memory.track=null;
    return watch(snapshot,memory,horizon,'watch-landing',report);
  }
  const others=(snapshot.players??[]).filter(p=>p.id!==self.id&&Number.isFinite(p.position?.x)&&
    Number.isFinite(p.position?.y)&&(!arena||p.position.y>=8800));
  if(!others.length){
    memory.track=null;
    memory.progressLog=[];
    memory.recoverUntilTick=0;
    if(memory.survival===true)return {reason:'survival:holding',inputs:frames(horizon),report};
    // In the arena a missing opponent may already have fallen.
    if(mode.microgameId==='blockfight')return {reason:'no-target-visible',inputs:frames(horizon),report};
    // The client's entity list flickers between snapshots; the last observed
    // target position stays usable for a short, bounded window instead of
    // stalling the whole approach mid-round.
    const last=memory.lastTarget;
    if(last&&Number.isFinite(last.x)&&Number.isFinite(last.y)&&Number.isInteger(last.tick)&&snapshot.tick-last.tick<=100){
      const dx=last.x-self.position.x,dy=last.y-self.position.y;
      return {reason:'approach-last-known',inputs:frames(horizon,{direction:Math.abs(dx)<8?0:Math.sign(dx),jump:dy<-40&&self.grounded===true,wantedWeapon:1,targetX:Math.sign(dx)||1,targetY:0}),report:{...report,note:'entity list flicker; approaching last observed target',lastTarget:{x:last.x,y:last.y,age:snapshot.tick-last.tick}}};
    }
    return {reason:'no-target-visible',inputs:frames(horizon),report:{...report,note:'rooms hide players; holding'}};
  }
  // A fire edge can be ignored during reload. Count distinct observed
  // swings, never input proposals. After a quick pair against one tee,
  // let it move or counter before engaging again.
  const track=memory.track;
  const body=snapshot.players.find(p=>p.id===self.id);
  if(mode.microgameId==='blockfight'&&!memory.survival&&track&&body?.weapon===0&&
     body.attackTick>=memory.firstGameTick&&body.attackTick<=snapshot.gameTick&&
     body.attackTick>(memory.swingTick??0)){
    if(memory.swingTarget===track.id&&body.attackTick-memory.swingTick<=36){
      memory.breakTarget=track.id;
      memory.breakUntil=body.attackTick+36;
      memory.swingTarget=null;
    }else memory.swingTarget=track.id;
    memory.swingTick=body.attackTick;
  }
  const resting=memory.breakUntil>snapshot.gameTick;
  const fresh=resting?others.filter(p=>p.id!==memory.breakTarget&&dist(self.position,p.position)<=HOOK_RANGE):[];
  // Only compare progress and velocity for the same player.
  const nearest=chooseOpponent(snapshot,memory,fresh.length?fresh:others);
  if(track&&track.id===nearest.p.id&&Number.isInteger(track.tick)&&snapshot.tick>track.tick){
    const dt=snapshot.tick-track.tick;
    memory.targetVel={x:(nearest.p.position.x-track.x)/dt,y:(nearest.p.position.y-track.y)/dt};
  }else if(!track||track.id!==nearest.p.id){
    memory.targetVel=null;
    memory.progressLog=[];
    memory.recoverUntilTick=0;
  }
  memory.track={id:nearest.p.id,x:nearest.p.position.x,y:nearest.p.position.y,tick:snapshot.tick,
    since:track?.id===nearest.p.id?track.since:snapshot.tick};
  memory.lastTarget={x:nearest.p.position.x,y:nearest.p.position.y,tick:snapshot.tick};
  const vel=memory.targetVel;
  // At equal speed, measuring from our predicted body to the other
  // tee's older snapshot can hide a full tee of separation. Compare two
  // observed bodies and aim ahead of a runner on the same level.
  const vx=(nearest.p.velocity?.x??0)/256;
  const fleeing=mode.microgameId==='blockfight'&&!memory.survival&&body?.position&&
    Math.abs(nearest.p.position.y-body.position.y)<24&&
    Math.sign(nearest.p.position.x-body.position.x)*vx>2;
  const origin=fleeing?body.position:self.position;
  const dx=nearest.p.position.x-origin.x,dy=nearest.p.position.y-origin.y;
  if(fleeing)nearest.d=Math.hypot(dx,dy);
  const leadTicks=Math.max(AIM_LEAD_TICKS,Math.min(20,(snapshot.tick-snapshot.gameTick||0)+2));
  const lead=fleeing?{x:nearest.p.position.x+vx*leadTicks,y:nearest.p.position.y}
    :vel?{x:nearest.p.position.x+vel.x*AIM_LEAD_TICKS,y:nearest.p.position.y+vel.y*AIM_LEAD_TICKS}:null;
  const aimX=Math.round((lead?lead.x:nearest.p.position.x)-self.position.x)||1;
  const aimY=Math.round((lead?lead.y:nearest.p.position.y)-self.position.y);
  const out=[];
  const targetPos=lead?{x:lead.x,y:lead.y}:{x:nearest.p.position.x,y:nearest.p.position.y};
  // Crossing or chasing at the same speed is not a stall. A fresh
  // jump or turn should end recovery before its time limit.
  const log=memory.progressLog??=[];
  log.push({tick:snapshot.tick,d:nearest.d,...nearest.p.position});
  while(log.length&&snapshot.tick-log[0].tick>PROGRESS_WINDOW)log.shift();
  if(memory.recoverUntilTick>snapshot.tick&&dist(memory.recoveryTarget,nearest.p.position)>=32)
    memory.recoverUntilTick=0;
  const recovering=(memory.recoverUntilTick??0)>snapshot.tick;
  const flat=log.every(p=>Math.abs(p.d-nearest.d)<32&&dist(p,nearest.p.position)<32);
  if(!recovering&&flat&&log.length>=5&&log[0].d-nearest.d<PROGRESS_MIN&&nearest.d>SWING_RANGE){
    memory.progressLog=[];
    memory.recoveryTarget={...nearest.p.position};
    memory.recoverUntilTick=snapshot.tick+(mode.microgameId==='hitenemy'?12:RECOVER_WINDOW);
    memory.recovering=true;
  }else if(!recovering){
    memory.recovering=false;
  }
  // BlockFight survival stance (memory.survival): the win is staying alive,
  // so keep the enemy beyond hammer range and walk away when it closes in.
  // Never swing or pursue a stale target in this stance.
  if(memory.survival===true){
    memory.lastTarget={x:nearest.p.position.x,y:nearest.p.position.y,tick:snapshot.tick};
    if(nearest.d<SWING_RANGE*3){
      const away=-Math.sign(dx||1);
      return {reason:'survival:keep-distance',inputs:frames(horizon,{direction:away,jump:dy>40&&self.grounded===true,wantedWeapon:1,targetX:-Math.sign(dx||1),targetY:0}),report:{...report,distance:nearest.d,action:'keep-distance',target:targetPos}};
    }
    return {reason:'survival:holding',inputs:frames(horizon),report:{...report,distance:nearest.d,action:'hold',target:targetPos}};
  }
  // A visible partner can say hello during the run-in as well as
  // between exchanges. Only borrow the look direction on footwork
  // frames. A strike or a hook still owns its aim and timing.
  function footwork(reason,inputs,details){
    const other=nearest.p;
    if(arena&&others.length===1&&other.emoticon===2&&other.emoticonTick>=memory.firstGameTick){
      const look=watch(snapshot,memory,horizon,reason,details);
      if(details.nodding)for(let i=0;i<inputs.length;i++){
        inputs[i].targetX=look.inputs[i].targetX;
        inputs[i].targetY=look.inputs[i].targetY;
      }
    }
    return {reason,inputs,report:details};
  }
  if(resting&&nearest.p.id===memory.breakTarget){
    memory.progressLog=[];
    const inputs=frames(horizon,{wantedWeapon:1,targetX:Math.round(dx)||1,targetY:Math.round(dy)});
    return footwork('give-space',inputs,{...report,target:nearest.p.position,distance:nearest.d});
  }
  // A tee sandwiched between us and a recent hammer swing has little
  // room to respond. Let it leave the middle before piling on. Compare
  // all three observed bodies, not our predicted position. A swing is
  // a cue to wait, never proof that the other hammer connected.
  if(mode.microgameId==='blockfight'&&body?.position&&others.length>1&&
     dist(body.position,nearest.p.position)<104){
    // Target rotation may already point at the attacker across the
    // middle tee. Swinging through the middle would hit it as well.
    const fromMe=p=>dist(body.position,p.position);
    const middle=others.reduce((a,b)=>fromMe(a)<=fromMe(b)?a:b);
    const challenger=others.find(p=>{
      if(p===middle||p.weapon!==0||(nearest.p!==middle&&nearest.p!==p))return false;
      if(!(p.attackTick>0&&p.attackTick>=memory.firstGameTick&&p.attackTick<=snapshot.gameTick&&
           snapshot.gameTick-p.attackTick<18))return false;
      const gap=dist(p.position,middle.position);
      return gap<116&&fromMe(p)>Math.max(gap,fromMe(middle));
    });
    if(challenger){
      memory.progressLog=[];
      const inputs=frames(horizon,{wantedWeapon:1,targetX:Math.round(challenger.position.x-body.position.x)||1,
        targetY:Math.round(challenger.position.y-body.position.y)});
      return {reason:'wait-opening',inputs,report:{...report,watching:challenger.id,distance:nearest.d}};
    }
  }
  // Follow a fleeing tee during the tug. Backing away from a runner
  // leaves both players outside hammer range when the line releases.
  // Still cap the pull at six ticks and leave time for a counter.
  // Hook acceleration briefly makes us look faster than a fleeing tee.
  // A linear extrapolation then predicts a hit beyond the hammer disc.
  // Keep closing until the observed bodies are within reach.
  const chasing=fleeing&&nearest.d>60&&Math.abs(vx)>=5&&Math.abs(dy)<12;
  const strike=chasing?null:hammerWindow(snapshot,nearest.p);
  const attached=mode.microgameId==='blockfight'&&self.hookedPlayer===nearest.p.id;
  if(attached&&mode.allowHook===true&&!(memory.hookBlockedUntilTick>snapshot.tick)&&
     !(memory.tugCooldown>snapshot.tick)){
    memory.tugCooldown=snapshot.tick+20;
    if((chasing||nearest.d>SWING_RANGE)&&!strike){
      const inputs=frames(horizon,{wantedWeapon:1,targetX:Math.round(dx)||1,targetY:Math.round(dy)});
      const dir=Math.sign(dx);
      const running=dir*vx>2;
      for(let i=0;i<6;i++){
        inputs[i].hook=true;
        if(self.grounded&&Math.abs(dx)>88)inputs[i].direction=running?dir:-dir;
      }
      memory.progressLog=[];
      return {reason:'hook-tug',inputs,report:{...report,target:targetPos,distance:nearest.d}};
    }
  }
  if(strike||!chasing&&nearest.d<=SWING_RANGE){
    const swingDir=Math.abs(dx)<6?0:Math.sign(dx);
    const inputs=frames(horizon,{direction:swingDir,wantedWeapon:1,
      targetX:strike?.x??(Math.round(dx)||1),targetY:strike?.y??Math.round(dy)});
    // After a simultaneous swing, the second tee can draw out the
    // next attack with a short step. Recheck range and aim on the next
    // observation. Never keep deferring the same exchange.
    const other=nearest.p;
    if(mode.microgameId==='blockfight'&&others.length===1&&
       self.grounded&&strike?.offset<=4&&Math.abs(dy)<=24&&other.weapon===0&&
       memory.feinted!==memory.swingTick&&memory.swingTick>=memory.firstGameTick&&
       other.attackTick>=memory.firstGameTick&&other.attackTick<=snapshot.gameTick&&
       snapshot.gameTick-memory.swingTick>=13&&snapshot.gameTick-memory.swingTick<=80&&
       Math.abs(other.attackTick-memory.swingTick)<=2&&
       (other.attackTick<memory.swingTick||other.attackTick===memory.swingTick&&
        (self.id<other.id)===(mode.round%2===1))&&
       Math.sign(dx)*(vx-(body.velocity?.x??0)/256)<=0){
      memory.feinted=memory.swingTick;
      memory.progressLog=[];
      for(let i=3;i<inputs.length;i++)inputs[i].direction=0;
      return {reason:'draw-swing',inputs,report:{...report,target:other.position,distance:nearest.d}};
    }
    if(strike!==null)inputs[strike?.offset??0].fire=true;
    memory.progressLog=[];
    return {reason:strike===null?'close-gap':'hammer-swing',inputs,
      report:{...report,distance:nearest.d,action:strike===null?'position':'hammer',target:targetPos,strike}};
  }
  if(mode.microgameId==='hitenemy'){
    const direction=aroundPlatform(snapshot.region,self.position,nearest.p.position);
    if(direction){
      memory.progressLog=[];
      memory.recoverUntilTick=0;
      return {reason:'round-platform',inputs:frames(horizon,{direction,wantedWeapon:1,
        targetX:Math.round(dx)||1,targetY:Math.round(dy)}),report:{...report,target:nearest.p.position}};
    }
  }
  if(memory.recovering&&(memory.recoverUntilTick??0)>snapshot.tick){
    if(mode.microgameId==='blockfight'){
      // A reverse jump on the narrow arena launches the tee off its own edge.
      // Close on the current position, avoiding an overshooting lead.
      return {reason:'recover:close',inputs:frames(horizon,{direction:Math.sign(dx),wantedWeapon:1,targetX:Math.round(dx)||1,targetY:Math.round(dy)}),
        report:{...report,target:nearest.p.position,distance:nearest.d}};
    }
    const rec=combatRecover(memory,dx,dy,horizon);
    rec.report={...report,...rec.report,distance:nearest.d,target:targetPos};
    return rec;
  }
  if(memory.recovering){memory.recovering=false;memory.progressLog=[];}
  // Hook authorization comes only from the server-side rule declaration;
  // memory cannot grant it. Native prediction feedback (hook paths through
  // teleport tiles are rejected) degrades to non-hook combat for a while.
  const allowHook=snapshot.mode?.allowHook===true&&!(memory.hookBlockedUntilTick>snapshot.tick)&&!(memory.tugCooldown>snapshot.tick);
  if(allowHook&&nearest.d<=HOOK_RANGE){
    // A missed hook stays retracted until the key is released. Keep
    // following the runner, release for one refresh, then aim again.
    // Hook states 1..3 are retracting, -1 is fully retracted.
    if(self.hookedPlayer===-1&&[-1,1,2,3].includes(self.hookState)){
      const inputs=frames(horizon,{direction:Math.abs(dx)<8?0:Math.sign(dx),wantedWeapon:1,
        targetX:Math.round(dx)||1,targetY:Math.round(dy)});
      return footwork('release-miss',inputs,{...report,target:nearest.p.position,distance:nearest.d});
    }
    // Hook when far, AND when the target sits well above: a vertical gap
    // cannot be closed by walking (the 93-100px ledge stalls), but the hook
    // pulls the tee up to the target's level.
    const hooking=!!fleeing||nearest.d>(mode.microgameId==='blockfight'?(memory.hookAt??96):WALK_IN)||dy<-60;
    for(let i=0;i<horizon;i++)out.push({...neutralFrame(),direction:Math.abs(dx)<8?0:Math.sign(dx),hook:hooking,fire:false,wantedWeapon:1,targetX:Math.max(-2000,Math.min(2000,aimX)),targetY:Math.max(-2000,Math.min(2000,aimY))});
    const details={...report,distance:nearest.d,action:hooking?'hook':'walk-in',target:targetPos};
    return hooking?{reason:'hook-pull',inputs:out,report:details}:footwork('approach',out,details);
  }
  const jump=dy<-40&&self.grounded===true;
  const inputs=frames(horizon,{direction:Math.abs(dx)<8?0:Math.sign(dx),jump,wantedWeapon:1,
    targetX:Math.max(-2000,Math.min(2000,aimX)),targetY:Math.max(-2000,Math.min(2000,aimY))});
  return footwork('approach',inputs,{...report,distance:nearest.d,approaching:true,jump,target:targetPos});
}
function math(snapshot,memory,horizon){
  const {self,gameTick,quizTick,mode,session}=snapshot;
  const report={microgame:'math',round:mode.round};
  if(mode.variant!=='private-answer'||mode.server?.privateAnswers!==true||
     mode.server.microgameId!=='math'||mode.server.round!==mode.round||
     session.mapName!=='WarioWare'||session.mapCrc!==-1594595859||
     !Number.isInteger(quizTick)||quizTick<=0||!Number.isInteger(gameTick)||gameTick<quizTick)
    return {stop:true,reason:'quiz-unavailable',inputs:frames(horizon),report};
  if(memory.captured)return watch(snapshot,memory,horizon,'watch-landing',report);
  // Give people time to answer first. The bridge can confirm a prompt
  // tick only. It never supplies the value or any text to send.
  const age=gameTick-quizTick;
  // Some players finish their exchange before making time to type.
  // Keep counting the actual hook and hammer use, even on a miss.
  if(memory.improvise&&(self.hookState>0||self.attackTick>=quizTick&&gameTick-self.attackTick<4))
    memory.busyUntil=gameTick+28+memory.beat*4;
  if(!memory.answered&&age>=84+9*((self.id+mode.round)%4)&&age<=135&&!(gameTick<memory.busyUntil)){
    memory.answered=true;
    report.quizTick=quizTick;
    return {reason:'answer-quiz',inputs:frames(horizon),report};
  }
  return watch(snapshot,memory,horizon,'thinking',report);
}
const BASELINES={math,dontmove,simon,kamikaze,grenadejump,superjump,flood:climbLedge,target,cow,luckydoor,gettoend,bombrain,passball:gettoend,tilecolors:gettoend,reachendnade1:gettoend,reachendnade2:gettoend,piggyback:gettoend,train:gettoend,parachute:gettoend,ninjasurvival,blockfight,hitenemy:blockfight};
// Actionability is derived from observed evidence. A caller-supplied boolean
// does not replace session, activation, clock and source provenance.
function gate(snapshot){
  if(!snapshot||typeof snapshot!=='object')return 'invalid-snapshot';
  const mode=snapshot.mode;
  if(!mode||typeof mode!=='object')return 'no-mode';
  if(mode.actionable===false)return 'mode-inactive:'+(mode.invalidReason??mode.phase??'unknown');
  if(mode.phase!=='microgame')return 'phase-'+(mode.phase??'unknown');
  if(mode.fresh===false)return 'mode-stale';
  if(mode.fresh!==true||mode.actionable!==true)return 'mode-evidence-incomplete';
  if(!Number.isInteger(mode.round)||mode.round<1)return 'round-unknown';
  if(!snapshot.session?.known||!snapshot.session.key)return 'session-unknown';
  if(!Number.isInteger(mode.startedAt)||!Number.isFinite(snapshot.observedAt)||snapshot.observedAt<mode.startedAt||!Number.isFinite(mode.maxAgeMs)||snapshot.observedAt-mode.startedAt>mode.maxAgeMs)return 'mode-clock-invalid';
  // Identity provenance: a broadcast phrase, or the game server's own log
  // line (the broker only relays the log of the server the client is
  // actually connected through). Server-tail provenance must be at least as
  // new as the mode activation it names.
  if(snapshot.source?.kind==='server-log'){
    if(snapshot.source.topic!=='server/tail'||!Number.isFinite(snapshot.source.at)||snapshot.source.at>snapshot.observedAt||snapshot.source.at<mode.startedAt)return 'mode-source-invalid';
  }else if(!snapshot.source||snapshot.source.kind!=='microgame'||!['broadcast','chat/server'].includes(snapshot.source.topic)||!Number.isFinite(snapshot.source.at)||snapshot.source.at>snapshot.observedAt||snapshot.source.at<mode.startedAt)return 'mode-source-invalid';
  if(!mode.microgameId)return 'microgame-unknown';
  return null;
}
function createMicrogameRuntime({horizon=HORIZON_DEFAULT,policies=BASELINES,memoryFactory=()=>({})}={}){
  const registry=new Map(Object.entries(policies));
  const list=()=>[...registry.keys()];
  // plan(): one snapshot in, one bounded action proposal out. Unknown microgames,
  // inactive/stale rounds and invalid snapshots must yield safe stillness.
  // The caller may pass the already validated rolling horizon so the frame
  // count follows the current request instead of a construction-time default.
  function plan(snapshot,memoryArg,horizonArg){
    const actionHorizon=Number.isInteger(horizonArg)&&horizonArg>=8&&horizonArg<=150?horizonArg:horizon;
    const safeStop=(reason,snap)=>({reason,stop:true,inputs:frames(actionHorizon),report:{phase:snap?.mode?.phase??null,microgame:snap?.mode?.microgameId??null,variant:snap?.mode?.variant??null,round:snap?.mode?.round??null}});
    const inactive=gate(snapshot);
    if(inactive)return safeStop(inactive,snapshot);
    const mode=snapshot.mode;
    const policy=registry.get(mode.microgameId);
    if(!policy)return safeStop(`unknown-microgame:${mode.microgameId??'unnamed'}`,snapshot);
    const memory=snapshot.memory??memoryArg??memoryFactory(mode.microgameId);
    try{
      // TeeWare sends a personal CTF capture sound when winMicroGame
      // first credits the player. A cue from a prior round is irrelevant.
      if(Number.isInteger(snapshot.gameTick)){
        if(memory.firstGameTick===undefined){
          memory.firstGameTick=snapshot.gameTick;
          memory.initialCue=snapshot.captureTick;
          memory.initialHammerKill=snapshot.hammerKillTick;
        }
        if(mode.microgameId==='hitenemy'&&Number.isInteger(snapshot.hammerKillTick)&&
           snapshot.hammerKillTick!==memory.initialHammerKill&&snapshot.hammerKillTick>=memory.firstGameTick&&
           snapshot.hammerKillTick<=snapshot.gameTick)memory.hammerScored=true;
        if(Number.isInteger(snapshot.captureTick)&&snapshot.captureTick!==memory.initialCue&&
           snapshot.captureTick>=memory.firstGameTick&&snapshot.captureTick<=snapshot.gameTick&&
           snapshot.session.mapName==='WarioWare')memory.captured=true;
      }
      const result=policy(snapshot,memory,actionHorizon);
      const inputs=Array.isArray(result.inputs)?result.inputs.slice(0,actionHorizon):frames(actionHorizon);
      while(inputs.length<actionHorizon)inputs.push(neutralFrame());
      return {...result,stop:result.stop===true,inputs};
    }catch(error){
      return {...safeStop('policy-error',snapshot),error:error.message};
    }
  }
  return {plan,register(id,policy){registry.set(id,policy);},list,horizon};
}


module.exports={createMicrogameRuntime,BASELINES,neutralFrame};

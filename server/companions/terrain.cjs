'use strict';
const {FIRST,profile,ICON}=require('./social.cjs');

const {projectileRisk,raceArc,freezeArc,ninjaSafety}=require('../../policy/tactics.cjs');

// Both scorers read 0, 4, 8, ... 24. Keep intermediate ticks unobserved.
// Scores combine public projectile samples with this tee's own native paths.
function dodge(scene,plan,paths){
  if(plan.stop||!paths.length)return;
  const {mode,self,region,gameTick}=scene,game=mode.microgameId;
  const choices=paths.find(p=>p[0]===self.id);
  if(!choices)return;
  const goal=scene.goal?.finisher;
  const race=game==='reachendnade1'||game==='reachendnade2';
  const scored=race&&scene.memory.captured;
  if(scene.memory.captured&&!scored)return;
  const ninja=scene.players.find(p=>p.teeLabel==='Ninja');
  if(game==='ninjasurvival'&&!ninja)return;
  const arcs=scene.arcs.map(a=>race?raceArc(a,goal?.floorY+16):
    game==='gettoend'?freezeArc(a,region,self.position.y):a);
  if(!ninja&&!arcs.length)return;
  // A runner committed to a sprint reacts to the last few samples.
  // Keep the full trace for route progress and for the Ninja planner.
  const horizon=scene.memory.improvise&&!scored?4+4*(scene.memory.beat%2):24;
  const input=plan.inputs[0],dir=input.direction;
  let best=-Infinity,choice=null,riskSeen=false;
  for(const candidate of choices.slice(1)){
    const [direction,jump]=candidate,trace=[self.position];
    for(let i=0;i<6;i++)trace[4*i+4]={x:candidate[2*i+2],y:candidate[2*i+3]};
    const end=trace[24];
    end.grounded=!!candidate[14];
    const progress=goal?Math.abs(goal.x-self.position.x)-Math.abs(goal.x-end.x):0;
    let score=direction===dir?36:0;
    score+=jump===Number(input.jump)?16:0;
    if(ninja){
      // A Ninja dash often hits several tees. Spread out rather than
      // choosing the same cover or crossing a neighbour's dash line.
      let crowd=0;
      for(const p of scene.players){
        if(p.id===self.id||p===ninja)continue;
        const dx=p.position.x-ninja.position.x,dy=p.position.y-ninja.position.y;
        const range=Math.hypot(dx,dy);
        const gap=Math.hypot(end.x-p.position.x,end.y-p.position.y);
        let danger=Math.max(0,206-gap)*2.7;
        if(range>55&&gap<470){
          const ex=end.x-ninja.position.x,ey=end.y-ninja.position.y;
          const lateral=Math.abs(ex*dy-ey*dx)/range;
          if(ex*dx+ey*dy>0)danger+=Math.max(0,94-lateral)*1.6;
        }
        crowd=Math.max(crowd,danger);
      }
      // Nova leaves a wider margin. Rex will share cover; neither
      // preference replaces the dash safety score below.
      score-=crowd*({escape:1.35,brawl:0.74,casual:0.88}[profile(self.id)?.style]??1);
      score+=ninjaSafety(trace,{target:ninja.position,velocity:ninja.velocity,attackTick:ninja.attackTick},region,gameTick);
    }else{
      const risk=projectileRisk(horizon<24?trace.slice(0,horizon+1):trace,arcs,race);
      if(direction===dir&&risk>0)riskSeen=true;
      if(scored){
        // Stop racing once credited, but a grenade still in flight can
        // kill a tee on the line. Dodge toward the course, away from
        // the emitter immediately past the finish.
        const back=(end.x-goal.x)*(game==='reachendnade1'?-1:1);
        score-=back< -38?2000:Math.abs(back-64)*0.2;
      }else score+=progress*(race?1.35:0.75);
      score-=risk;
      if(jump)score-=self.grounded?12:35;
    }
    if(score>best){best=score;choice={direction,jump:!!jump};}
  }
  if(!choice||(!ninja&&!riskSeen))return;
  if(choice.direction===dir&&choice.jump===!!input.jump)return;
  input.direction=choice.direction;
  input.jump=choice.jump;
  plan.reason=ninja?'dash-cover':race?'slip-grenade':'evade-arc';
}

// After the first credited hit the cow is still a live physics object.
// Follow its rebound, not a timer that assumes every swing connected.
function playCow(scene,plan){
  const {self,players,memory,gameTick:tick}=scene;
  const cow=players.find(p=>p.teeLabel==='cow'&&p.skin==='giraffe');
  if(!cow)return;
  const input=plan.inputs[0],style=profile(self.id).style;
  const {x,y}=self.position,dx=cow.position.x-x,dy=cow.position.y-y;
  const vx=self.velocity.x/256,vy=self.velocity.y/256;
  const cx=cow.velocity.x/256,cy=cow.velocity.y/256;
  const guest=players.find(p=>p.id<FIRST&&Math.abs(p.position.x-cow.position.x)<400);
  const air=4497-cow.position.y;
  memory.milked??=tick;
  const age=tick-memory.milked;
  // A runner can cross under a rising cow. On the next descent
  // approach from the far side instead of parking on the other hitters.
  const inward=Math.sign(13680-cow.position.x)||1;
  const side=guest?Math.sign(guest.position.x-cow.position.x)||inward:inward;
  const cycle=Math.floor((age+13*self.id)/89);
  const chasing=style==='brawl'||style==='hook'||
    style==='casual'&&cy>1||style==='social'&&!!guest&&air<65;
  let offset=0;
  if(style==='escape')offset=(cycle%2?1:-1)*144;
  if(style==='social')offset=guest?-side*38:inward*(cycle%2?170:74);
  if(style==='casual'&&!chasing)offset=side*102;
  const lead=style==='hook'?5:3;
  const target=Math.max(11618,Math.min(15742,cow.position.x+cx*lead+offset));
  const gap=target-x-vx*(self.grounded?1.7:3);
  input.direction=Math.abs(gap)>8?Math.sign(gap):0;
  input.hook=false;
  input.wantedWeapon=1;
  input.targetX=Math.round(dx+cx-vx)||1;
  input.targetY=Math.round(dy+cy-vy);
  const near=Math.abs(dx+2*(cx-vx))<60;
  const rise=cy< -3&&air>14;
  const launch=style==='brawl'?rise||air>66:style==='hook'?air>62||cy< -8:
    style==='escape'?Math.abs(dx)<62:style==='casual'?air>95:guest&&guest.velocity.y< -1700;
  input.jump=self.grounded&&age>6&&launch&&(near||style==='escape');
  if(!self.grounded&&!(self.jumped&2)&&vy>=-1&&dy< -79&&near&&chasing)input.jump=true;
  // TeeWare's hammer adds the most lift from below. Let an overhead
  // swing go instead of batting the cow down onto the next player.
  const ready=tick-self.attackTick>=17&&self.weapon===0;
  input.fire=!!(chasing&&ready&&dy<12&&Math.hypot(dx+cx-vx,dy+cy-vy)<60);
  plan.reason=input.fire?'juggle-cow':input.jump?'jump-after-cow':chasing?'follow-cow':'circle-cow';
}

// Direct server inputs arrive on the next physics tick. Use the same map
// markers as the client, with takeoff and release timed for this cadence.
function steer(scene,plan){
  if(plan.stop)return;
  const state=scene.memory;
  const {mode,self,gameTick:tick}=scene,goal=scene.goal?.finisher,me=self.position;
  const input=plan.inputs[0],slot=self.id-FIRST,beat=state.beat??0;
  const vx=self.velocity.x/256,vy=self.velocity.y/256;
  if(mode.microgameId==='grenadejump'&&state.improvise&&plan.reason==='grenade-jump'){
    // First try a running jump with a late shot. On a miss, shorten
    // the delay on each subsequent takeoff until the two line up.
    state.shotDelay??=4+beat*2;
    state.fireTick+=state.shotDelay;
    state.shotDelay=Math.max(0,state.shotDelay-4);
    input.direction=me.x<816?1:-1;
    return;
  }
  if(mode.microgameId==='superjump'&&plan.reason==='climb'){
    // Time each new press from our last one. Release in between, even
    // when a snapshot arrives late. Nova likes short, quick bursts.
    const interval=[6,8,10,4,10][slot]+2*(beat%3)+(state.improvise?8:0);
    input.jump=tick>=(state.nextJump??0)&&!(self.jumped&1);
    if(input.jump)state.nextJump=tick+interval;
    return;
  }
  if(mode.microgameId==='cow'&&state.captured)return playCow(scene,plan);
  if(mode.microgameId==='cow'&&state.searchDir&&
     (plan.reason==='search-cow'||plan.reason==='locate-cow')){
    // When the scout ahead has not found anything, the second runner
    // crosses its returning path in the air. Never jump past a visible cow.
    const dir=state.searchDir,style=profile(self.id).style;
    const returning=dir!==((state.roomSeat%2)?1:-1);
    if(!self.grounded&&state.scoutJump){
      input.direction=dir;
      input.targetX=dir*150;
      input.targetY=vy>0?55:-46;
    }else if(self.grounded&&state.scoutJump!==dir&&Math.abs(vx)>7){
      const ahead=scene.players.some(p=>p.id!==self.id&&!p.teeLabel&&
        (p.position.x-me.x)*dir>0&&(p.position.x-me.x)*dir<210);
      const offset=(me.x-13680)*dir;
      if(!returning&&offset>130&&offset<310&&(style==='hook'||style==='escape'&&ahead)||
         returning&&offset>-850&&offset<50&&(style==='social'||style==='casual'&&ahead)){
        input.jump=true;
        state.scoutJump=dir;
      }
    }
    return;
  }
  // Two scouts fan out while airborne. The second pair lands before
  // choosing a side. Both pairs still use the ordinary visual search.
  if(mode.microgameId==='cow'&&plan.reason==='locate-cow'&&
     Math.abs(me.x-13680)<512&&Math.abs(me.y-4448)<180&&state.roomSeat<2){
    input.direction=state.roomSeat?1:-1;
    input.targetX=input.direction*140;
    input.targetY=20;
    return;
  }
  if(mode.microgameId==='kamikaze'&&mode.variant==='chase'&&mode.allowHook){
    // Only the first input of a plan is returned to the server. Keep
    // the eight-tick tug while flying or attached to the intended tee.
    const HOOK_FLYING=4;
    if(plan.reason==='hook-tug')state.chaseTug={until:tick+8,to:state.track.id};
    const tug=state.chaseTug;
    if(tug?.until>tick&&(self.hookState===HOOK_FLYING||self.hookedPlayer===tug.to))input.hook=true;
    return;
  }
  // Use the time before the grenades arrive to pick a position. Only
  // Rex deliberately drops off a shelf. Stop steering as soon as the
  // ordinary bomb planner sees a grenade.
  if(mode.microgameId==='bombrain'&&plan.reason==='watch-sky'&&tick-mode.startedAt/20<155){
    const style=profile(self.id).style;
    const guest=scene.players.find(p=>p.id<FIRST&&Math.abs(p.position.x-me.x)<740);
    if(!state.perch){
      const inward=Math.sign(816-me.x)||1;
      const side=Math.sign((guest?.position.x??816)-me.x)||inward;
      const floor=me.y>6230;
      const offset=style==='brawl'?side*(floor?174:146):style==='hook'?side*56:
        style==='escape'?-side*(floor?128:47):style==='social'?inward*27:0;
      state.perch={target:Math.max(255,Math.min(1374,me.x+offset))};
    }
    const gap=state.perch.target-me.x-vx*2;
    input.direction=Math.abs(gap)>10?Math.sign(gap):0;
    if(style==='social'&&guest&&!state.perch.hopped&&self.grounded&&
       guest.velocity.y< -1200&&Math.abs(guest.position.x-me.x)<280){
      input.jump=true;
      state.perch.hopped=true;
    }
    return;
  }
  // Alternate open shafts, including the third and fourth climbers
  // from the same outer spawn. Their launches are staggered in pairs.
  if(mode.microgameId==='flood'&&state.ledge?.y===672&&me.x===state.ledge.center&&me.y>830){
    const rank=state.spawnRank??scene.players.filter(p=>p.id>=FIRST&&p.id<self.id&&Math.abs(p.position.x-me.x)<180).length;
    const outward=Math.sign(me.x-656);
    state.ledge.side=(outward||-1)*(rank%2?-1:1);
    input.direction=state.ledge.side;
  }
  // Turning over the first ledge too early pulls our partner into its
  // underside. Brake in the open shaft while there's still time to land.
  if(mode.microgameId==='flood'&&state.ledge?.y===672&&plan.reason==='land-on-ledge'&&self.allowHook&&vy<-3&&
     scene.players.some(p=>p.id<FIRST&&p.emoticon===ICON.wow&&p.emoticonTick*20>=mode.startedAt&&
       p.position.y>736&&Math.abs(p.position.x-me.x)<80&&Math.abs(p.position.x-state.ledge.center)>88)){
    const {center,side}=state.ledge;
    input.direction=(me.x-center+vx*3)*side<106?side:0;
  }
  // Keep the top platforms open for late arrivals. Reserve room
  // for anyone already standing there, then take separate places.
  if(mode.microgameId==='flood'&&plan.reason==='on-ledge'&&state.ledge?.y===416){
    const center=state.ledge.center;
    const here=scene.players.filter(p=>Math.abs(p.position.x-center)<180&&p.position.y<535);
    const guests=here.filter(p=>p.id<FIRST&&p.grounded);
    const rank=here.filter(p=>p.id>=FIRST&&p.id<self.id).length;
    const spots=[-66,66,-33,33,0];
    const busy=x=>Number(guests.some(p=>Math.abs(p.position.x-center-x)<34));
    spots.sort((a,b)=>busy(a)-busy(b));
    const dx=center+spots[rank]-me.x,gap=dx-vx*1.8;
    // At running speed, braking only when centered overshoots the lip.
    const brake=Math.abs(vx)>=6&&Math.abs(dx)<Math.abs(vx)*2.7;
    input.direction=brake||Math.abs(gap)<5?0:Math.sign(gap);
    return;
  }
  if(mode.microgameId==='flood'&&state.improvise&&state.ledge?.y===416&&
     plan.reason==='rise-beside-ledge'&&!self.grounded&&!(self.jumped&2)){
    // A climber taking the inside line spends the spare jump earlier.
    // The second ledge is taller, so this can leave us short of its lip.
    input.jump=vy>=-5-beat;
    return;
  }
  if(mode.microgameId==='luckydoor'&&state.door){
    // The successful teleporter always drops everyone on x=12880.
    // No live teleporter destination is available to the controller.
    if(state.captured){
      const dx=12964+slot*68-me.x-vx*1.55;
      input.direction=!self.grounded||Math.abs(dx)<=8?0:Math.sign(dx);
      input.jump=input.fire=input.hook=false;
      input.targetX=12880-me.x||1;
      input.targetY=2417-me.y;
      plan.reason='watch-landing';
      return;
    }
    if(state.roomSeat>=2||!self.allowHook||me.y>1100)return;
    // The upper door is above the same column as the lower one. Rise
    // through the middle first, then steer over the lip of the platform.
    const sign=Math.sign(state.door.x-14544);
    const x=(me.x-14544)*sign;
    const above=me.y<648||x>206;
    input.direction=above||x+vx*sign*5<112?sign:0;
    input.jump=self.grounded&&me.y>820;
    input.hook=me.y<837&&me.y>659&&self.hookedPlayer<0;
    input.targetX=14544+sign*161-me.x;
    input.targetY=508-me.y;
    plan.reason='upper-door';
    return;
  }
  if((mode.microgameId==='reachendnade1'||mode.microgameId==='reachendnade2')&&goal&&me.y>10400){
    const dir=mode.microgameId==='reachendnade1'?1:-1;
    const left=(goal.x-me.x)*dir;
    if(state.captured){
      // Clear the finish strip for the next runner. The native dodge
      // still takes priority over drifting back towards the course.
      const back=[45,165,253,102,209][slot];
      input.direction=left-vx*dir*1.8<back-16?-dir:left>back+22?dir:0;
      input.targetX=-dir*145;
      input.targetY=-45;
      return;
    }
    const style=profile(self.id).style;
    const nearby=scene.players.filter(p=>p.id!==self.id&&!p.teeLabel&&
      Math.abs(p.position.x-me.x)<126&&Math.abs(p.position.y-me.y)<65);
    // Runners at top speed can overlap for several seconds after they
    // land. Let a neighbour through. The bomb dodge can interrupt this.
    if(left>490&&self.grounded&&Math.abs(vx)>=8&&tick>=(state.yieldAfter??0)){
      // Nova takes point. Echo lets even Potato run ahead. Only one
      // of a pair can brake, including when both tees exactly overlap.
      const order=[2,1,4,0,3];
      const beside=nearby.find(p=>Math.abs(p.position.x-me.x)<68&&
        Math.abs(p.velocity.x/256-vx)<3&&
        (p.id<FIRST||order[p.id-FIRST]<order[slot]));
      if(beside){
        state.waitFor=beside.id;
        state.until=tick+12+beat*2;
        state.yieldAfter=tick+245;
        if(style==='brawl'&&self.weapon===0){
          input.fire=true;
          input.targetX=beside.position.x-me.x||dir;
          input.targetY=beside.position.y-me.y;
          input.direction=0;
          plan.reason='swing-past';
          return;
        }
      }
    }
    // Use a free arc to pass a neighbour. Rex runs underneath. Echo
    // follows the last runner briefly instead of joining the pack.
    if(left>490&&self.grounded&&Math.abs(vx)>=8&&nearby.length){
      if((style==='hook'||style==='escape')&&tick>=(state.boundUntil||0)&&
        (style==='hook'||nearby.every(p=>p.id!==FIRST)||tick%180>85)){
        input.jump=true;
        state.boundUntil=tick+(style==='hook'?125:184);
        state.highArc=style==='hook'||state.improvise;
      }
    }
    if(state.until>tick&&nearby.some(p=>p.id===state.waitFor))input.direction=0;
    if(state.highArc&&!self.grounded&&!(self.jumped&2)&&vy>0&&vy<4){
      input.jump=true;
      state.highArc=false;
    }
    input.targetX=dir*135;
    input.targetY=input.jump?-105:Math.round(vy*7);
    return;
  }
  // Run the same short course on different arcs. The finish strip spans
  // the full height. An early double jump goes over the low emitter.
  if(mode.microgameId==='gettoend'&&!state.captured&&goal&&me.y>7600&&me.y<8000){
    const lane=(slot+(mode.round??0))%5;
    const takeoff=[316,0,710,496,920][lane];
    if(!takeoff||me.x<takeoff||me.x>=goal.x)return;
    if(!state.leapt&&self.grounded){
      state.leapt=tick;
      input.jump=true;
    }else if(state.leapt&&!self.grounded&&!(self.jumped&2)&&
             (lane===0&&tick-state.leapt>=19||lane===3&&vy>2)){
      input.jump=true;
    }
    input.targetY=input.jump?-90:Math.round(vy*7);
    input.targetX=150;
    return;
  }
  // The shooting platform and the short race disable collision between
  // tees. Leave the firing spot and the finish line clear after scoring.
  const shooting=mode.microgameId==='target';
  if(shooting&&!state.captured&&state.improvise&&
     (plan.reason==='track-target'||plan.reason==='shoot-target')){
    // Strafe for a clear view. A snap shot follows the visible tee
    // without correcting for projectile travel or curvature.
    const foe=scene.players.find(p=>p.teeLabel==='HIT ME');
    if(foe){
      const side=slot%2?1:-1;
      input.direction=Math.sign(5488+side*145-me.x-2*vx);
      input.targetX=foe.position.x-me.x||1;
      input.targetY=foe.position.y-me.y;
    }
    return;
  }
  if(state.captured&&(shooting||mode.microgameId==='gettoend'&&goal)){
    state.arrived??=tick;
    const elapsed=tick-state.arrived;
    const style=profile(self.id).style;
    let x=shooting?5488+[-103,-165,82,174,128][slot]:goal.x+[-110,-206,-59,-159,-254][slot];
    if(shooting){
      // Chase the moving target from below, back up for a jump, or
      // cross to the other end. Never fire a second weapon after credit.
      const target=scene.players?.find(p=>p.teeLabel==='HIT ME');
      const guest=scene.players?.find(p=>p.id<FIRST);
      if(style==='hook'&&target&&elapsed>14)x=Math.max(5310,Math.min(5660,target.position.x));
      if(style==='brawl'&&elapsed>46)x=5640;
      if(style==='social'&&guest&&elapsed>32)x=guest.position.x<5488?5394:5582;
      if(style==='escape'&&elapsed>68)x=5350;
    }else if(style==='hook'&&elapsed>26){
      x=goal.x-345;
    }else if(style==='brawl'&&elapsed>34){
      x=goal.x+62;
    }
    const gap=x-me.x-vx*1.55;
    input.direction=Math.abs(gap)<=8||!self.grounded&&!state.cheered?0:Math.sign(gap);
    input.jump=input.fire=input.hook=false;
    // Celebrate only on the wide, collision-free platforms after credit.
    if(self.grounded&&!state.cheered&&Math.abs(gap)<16&&
       (style==='brawl'||style==='casual'&&tick-state.arrived>=46)){
      state.cheered=true;
      input.jump=true;
    }
    if(shooting&&style==='hook'&&elapsed>=23&&elapsed<32&&self.grounded)input.jump=true;
    if(shooting&&style==='escape'&&elapsed>=74&&elapsed<82&&self.grounded)input.jump=true;
    if(!shooting&&style==='social'){
      // Echo turns back to the runner and hops once as they arrive.
      // Observe the crossing itself, not another player's private cue.
      const line=goal.x-16;
      const runner=scene.players.find(p=>p.id<FIRST&&
        (state.runner==null?p.position.x<line-55:p.id===state.runner));
      if(runner){
        state.runner=runner.id;
        input.targetX=runner.position.x-me.x||1;
        input.targetY=runner.position.y-me.y;
        if(runner.position.x>=line)state.hopAt??=tick+8;
        if(tick===state.hopAt&&self.grounded)input.jump=true;
      }
    }
    plan.reason='watch-landing';
    return;
  }
  if(!goal)return;
  if(state.captured){
    if(mode.microgameId==='train'&&state.train){
      input.direction=0;input.jump=false;
      input.hook=![1,2,3,-1].includes(self.hookState);
      input.targetX=state.train.x-me.x-state.train.dir*30;
      input.targetY=-160;
      plan.reason='hang-clear';
    }
    return;
  }
  if(mode.microgameId==='parachute'){
    // Brake the fall once, before the tee passes the platform edge.
    state.drop??={dir:Math.sign(goal.x-me.x),x:goal.x,at:tick};
    // Aim for different depths on the broad platform. A late brake
    // leaves less time to drift inward, so stay closer to the lip.
    const {dir,x}=state.drop,dx=(x-me.x)*dir+[178,113,67,40,26][slot],dy=goal.y-me.y;
    input.direction=dx>30?dir:dx<-22?-dir:0;
    // Separate the starting arcs. A wide turn costs time to get
    // back over the platform and leaves less space to brake.
    const wide=state.improvise?14+4*beat:[0,6,10,2,8][slot];
    if(tick-state.drop.at<wide)input.direction=-dir;
    const brake=state.improvise?85+beat*36:[550,450,350,255,170][slot];
    input.jump=!self.grounded&&!(self.jumped&2)&&dy<=brake&&dy>0&&vy>6;
    input.targetX=dir*130;input.targetY=dy;
    plan.reason=input.jump?'brake-fall':'land-platform';
  }else if(mode.microgameId==='train'){
    // Run before jumping. Keep short forward ceiling anchors until the
    // opening, then spend the saved air jump and stay above the train.
    state.train??={dir:Math.sign(goal.x-me.x),x:goal.x};
    const {dir,x}=state.train,dx=(x-me.x)*dir,dy=me.y-goal.y;
    input.direction=dx>-95?dir:0;
    if(dx<=0){
      input.jump=!(self.jumped&2)&&dy>=0&&!state.exitJump;
      if(input.jump)state.exitJump=true;
      input.hook=dy>40&&vy>-11;
      input.targetX=-dir*(40-dx);input.targetY=-Math.max(40,dy);
      plan.reason='climb-exit';
      return;
    }
    input.jump=self.grounded&&Math.abs(vx)>=9&&dx>140;
    // Spend the air jump on the approach for a faster first anchor.
    // Without that spare jump a low arc can run into the train.
    if(state.improvise&&!self.grounded&&!(self.jumped&2)&&dx>620&&vy>=-4)input.jump=true;
    input.hook=false;
    const limit=[257,285,257,248,255][slot],hold=state.improvise?6+beat:slot===0||slot===2?16:12;
    if(dy<limit&&dx>45){
      const ahead=Math.min(dx-40,state.improvise?92+beat*12:[215,177,215,185,190][slot]);
      const release=state.swing&&tick-state.swing.t>=hold;
      if(!state.swing||release&&self.hookState===0){
        state.swing={t:tick,x:ahead*dir,y:-(dy+6)};
      }
      input.hook=tick-state.swing.t<hold;
      input.targetX=state.swing.x;input.targetY=state.swing.y;
    }
    plan.reason=input.hook?'ceiling-swing':'build-speed';
  }else if(mode.microgameId==='tilecolors'&&goal.door){
    // Both colors are mandatory. Leave the old sill before turning
    // toward a door on the same side, then air jump near the apex.
    const door=goal.door,dir=door.dir,upper=goal.tile===185||goal.tile===187;
    const nav=state.terrain??={},dist=(door.x-me.x)*dir;
    if(nav.tile!==goal.tile){
      nav.old=nav.last;nav.last=door;
      if(nav.old&&state.improvise)nav.turnAt=tick+12+beat*7;
      nav.leaving=nav.dir===dir;
      nav.tile=goal.tile;nav.dir=dir;
    }
    input.hook=false;input.jump=false;
    input.targetX=door.x-me.x||dir;input.targetY=door.y-me.y;
    if(tick<nav.turnAt){
      input.direction=nav.old.dir;
      plan.reason='finish-stride';
      return;
    }
    if(nav.old&&self.grounded&&me.y>nav.old.y+63&&me.y<nav.old.y+144&&
      (me.x-nav.old.x)*nav.old.dir>=16){
      // Get a running start before jumping out of a deep seat.
      // An immediate jump loses ground acceleration in the doorway.
      input.jump=(me.x-nav.old.x)*nav.old.dir<=111;
      input.direction=-nav.old.dir;
      plan.reason='pop-out';
      return;
    }
    if(nav.leaving){
      if(dist<(upper?264:173)){
        input.direction=-dir;
        plan.reason='out-of-door';
        return;
      }
      nav.leaving=false;
    }
    const inside=dist<=-2&&Math.abs(me.y-door.y)<=124;
    if(inside){
      // Spread from the sill to the back wall. The whole colored
      // floor counts. Face the opening while waiting for the next call.
      const gap=[56,16,94,132,170][slot]+dist;
      const brake=gap-vx*dir*(self.grounded?1.5:2.3);
      input.direction=brake>8?dir:brake< -8?-dir:0;
      plan.reason='rest-inside';
      return;
    }
    input.direction=dir;
    if(upper){
      if(self.grounded&&me.y>door.y+116&&dist<469&&vx*dir>=8)input.jump=true;
      if(!self.grounded&&!(self.jumped&2)&&me.y<door.y+238&&me.y>door.y+67&&vy>=-3&&vy<3&&dist<340)
        input.jump=true;
      plan.reason='upper-door';
    }else{
      if(self.grounded&&me.y>door.y+66&&dist<248)input.jump=true;
      plan.reason='lower-door';
    }
  }
}
module.exports={steer,dodge};

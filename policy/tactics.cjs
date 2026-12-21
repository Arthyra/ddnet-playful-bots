'use strict';
// Score visible projectiles, cover and arena edges against native trajectories.
// In the two grenade races only, the moving balls bounce at the flat
// floor (one half tile below the lowest finish marker). Fit the native
// samples at 0, 12 and 24 ticks and reflect the vertical impact speed
// with TeeWare's five-percent bounce loss. Never change the native trace.
function raceArc(arc,floor){
  const s=arc.samples;
  if(arc.type!==3||!Number.isFinite(floor))return arc;
  const bend=(s[13]-2*s[7]+s[1])/288;
  if(!(bend>0))return arc;
  const vy=(s[13]-s[1])/24-24*bend;
  const impact=Math.sqrt(vy*vy+4*bend*(floor-s[1]));
  const hit=(impact-vy)/(2*bend);
  if(!(hit<24&&hit>=-24))return arc;
  const samples=s.slice();
  for(let tick=0;tick<=24;tick+=4){
    const dt=tick-hit;
    if(dt>0)samples[tick/2+1]=Math.round(Math.min(floor,floor-impact*dt/1.05+bend*dt*dt));
  }
  return {...arc,samples,free:s};
}
// GetToEnd has two vertical freeze shots. Free flight can put the
// next sample through the floor before our first input is applied.
// Fold only a straight vertical path in a visible, bounded column.
function freezeArc(arc,region,selfY){
  const s=arc.samples;
  if(arc.type!==2||!region?.game||!Number.isFinite(selfY)||
     !s.every((v,i)=>i%2||v===arc.x))return arc;
  const col=Math.floor(arc.x/32)-region.x,row=Math.floor(selfY/32)-region.y;
  if(col<0||col>=region.width||row<0||row>=region.height)return arc;
  const tile=y=>region.game[y*region.width+col];
  const solid=y=>tile(y)===1||tile(y)===3;
  let top=row,bottom=row;
  while(top>=0&&!solid(top))top--;
  while(bottom<region.height&&!solid(bottom))bottom++;
  if(top<0||bottom>=region.height||bottom<=top+1)return arc;
  const min=(top+1+region.y)*32,span=(bottom-top-1)*32;
  if(arc.y<min-16||arc.y>min+span+16)return arc;
  const samples=s.map((v,i)=>{
    if(!(i%2))return v;
    const phase=Math.abs(v-min)%(2*span);
    return min+Math.min(phase,2*span-phase);
  });
  return {...arc,samples,free:s};
}
// Compare the native movement trace with *visible* projectiles. Work in
// relative coordinates so a fast shot cannot skip over us between samples.
// Only rank complete, otherwise safe candidates. A bounce may invalidate
// a free-flight estimate, so later samples have less influence.
function projectileRisk(trace,arcs,race=false){
  let risk=0;
  for(const {type,samples} of arcs){
    const clearance=type===3?(race?94:144):54;
    let closest=0;
    for(let i=0;i<Math.min(24,trace.length-1);i+=4){
      const j=i/2,end=Math.min(i+4,trace.length-1),fraction=(end-i)/4;
      const x=trace[i].x-samples[j],y=trace[i].y-samples[j+1];
      const dx=trace[end].x-trace[i].x-(samples[j+2]-samples[j])*fraction;
      const dy=trace[end].y-trace[i].y-(samples[j+3]-samples[j+1])*fraction;
      const t=Math.min(1,Math.max(0,-(x*dx+y*dy)/(dx*dx+dy*dy||1)));
      const distance=Math.hypot(x+dx*t,y+dy*t);
      // A race grenade explodes on contact. Keep an extra margin
      // for the observed bounce error even late in the horizon.
      const contact=race&&distance<54?1:0;
      closest=Math.max(closest,contact+(1-distance/clearance)*(1-i/48));
    }
    risk+=1000*closest;
  }
  return risk;
}

function ninjaSafety(trace,report,region,tick){
  const ninja=report.target;
  function cover(p,from=ninja){
    if(!region?.game)return false;
    const dx=p.x-from.x,dy=p.y-from.y,n=Math.ceil(Math.hypot(dx,dy)/14);
    for(let i=1;i<n;i++){
      const x=Math.floor((from.x+dx*i/n)/32)-region.x;
      const y=Math.floor((from.y+dy*i/n)/32)-region.y;
      if(x<0||y<0||x>=region.width||y>=region.height)continue;
      const t=region.game[y*region.width+x];
      if(t===1||t===3)return true;
    }
    return false;
  }
  const start=trace[0],end=trace.at(-1),early=trace[Math.min(8,trace.length-1)];
  const dx=start.x-ninja.x,dy=start.y-ninja.y;
  const lateral=Math.abs(dx*(end.y-start.y)-dy*(end.x-start.x))/Math.max(1,Math.hypot(dx,dy));
  const ready=!report.attackTick||tick-report.attackTick>=23;
  const range=Math.hypot(end.x-ninja.x,end.y-ninja.y);
  // Breaking line of sight interrupts the dash countdown. Don't
  // trade that for extra distance at a dead end. A second jump is
  // especially useful near a ledge, so don't spend it just to hover.
  const blocked=cover(end),hidden=cover(early);
  // While screened from a dash, keep a foot on the platform. A jump
  // for a little extra distance can leave no lateral escape on descent.
  const footing=blocked&&end.grounded?180:0;
  const retreat=blocked?0.3*Math.min(300,range):0.8*Math.min(540,range);
  const dodge=Math.min(180,lateral)*(ready&&!blocked?1.2:0.15);
  const descent=Math.max(0,end.y-start.y);
  // Avoid lining up against a long outer wall for a vertical dash.
  // The arena uses directional stops above the solid side walls.
  let corner=0;
  if(region?.game){
    const row=Math.floor(end.y/32)-region.y;
    for(const dir of [-1,1])for(let d=16;d<192;d+=32){
      const col=Math.floor((end.x+dir*d)/32)-region.x;
      if(col<0||col>=region.width||row<0||row>=region.height)break;
      const wall=y=>[1,3,60,61,62].includes(region.game[y*region.width+col]);
      if(wall(row)&&wall(row-2)&&wall(row+2)){
        corner=Math.max(corner,192-d);
        break;
      }
    }
  }
  // A running ninja can clear the lip before our next observation.
  // Check the same native route against that angle. Ignore dashes
  // and any extrapolation that goes through a solid platform.
  let exposed=0;
  const v=report.velocity;
  if(v&&region?.game&&Math.hypot(v.x,v.y)<=16*256){
    const ahead={x:ninja.x+8*v.x/256,y:ninja.y+8*v.y/256};
    const gap=Math.hypot(early.x-ahead.x,early.y-ahead.y);
    if(gap<240&&!cover(ahead)&&!cover(early,ahead))exposed=(240-gap)*4+180;
  }
  return retreat+dodge+footing+(blocked?820:0)+(hidden?420:0)-descent*0.45-corner*2.2-exposed;
}
// Arena geometry comes from the local tile window. A solid
// obstacle shields a tee from a death tile behind it.
function arenaTactic(region,character,opponent,plan,memory,tick,refreshTicks){
  if(!region?.game)return null;
  const pos=character.position,foe=opponent?.position;
  const tile=(x,y)=>{
    const col=Math.floor(x/32)-region.x,row=Math.floor(y/32)-region.y;
    if(col>=0&&col<region.width&&row>=0&&row<region.height)return region.game[row*region.width+col];
    return null;
  };
  const danger=(point,dx,dy,range)=>{
    for(let d=32;d<=range;d+=32){
      const t=tile(point.x+dx*d,point.y+dy*d);
      if(t===2)return true;
      if(t===null||t===1||t===3)break;
    }
    return false;
  };
  const hammer=plan.reason==='hammer-swing'&&foe;
  const vx=character.velocityMilli?.x/1000;
  const drift=Math.sign(vx);
  const vy=character.velocityMilli?.y/1000;
  if(!character.grounded&&vy<-14&&Number.isInteger(character.jumped)&&!(character.jumped&2)&&
     danger(pos,0,-1,Math.min(480,vy*vy+48))){
    // An air jump resets upward speed after stacked hits. The normal
    // native horizon still has to clear the ceiling before we commit.
    return {source:'combat:air-brake',frames:plan.inputs.map((f,i)=>({...f,
      jump:i===(character.jumped&1),hook:false,direction:0,fire:!!hammer&&i===0}))};
  }
  if(memory.survival&&foe){
    const away=Math.sign(pos.x-foe.x);
    // A runner can travel another 80 px before the next observation.
    // Start crossing while we can still jump, before the opponent's
    // hammer adds speed toward a wall just beyond the current scan.
    const approach=Math.max(0,away*vx)*refreshTicks;
    // A hook from overhead can lift us off the floor before we see
    // a grounded tick. Run underneath while there is vertical space.
    const under=foe.y<pos.y-56&&away*vx>0&&
      [16,48,80,112,144].some(d=>d<=48+Math.max(0,vy)*refreshTicks&&[1,3].includes(tile(pos.x,pos.y+d)));
    if((character.grounded||under)&&away&&plan.report.distance<196&&danger(pos,away,0,256+32*Math.ceil(approach/32))&&
       !(memory.escape?.under&&memory.escape.until>tick))
      memory.escape={until:tick+28,dir:-away,start:tick,under};
    if(memory.escape?.until>tick&&!danger(pos,memory.escape.dir,0,128)){
      return {source:memory.escape.under?'survival:cross-under':'survival:cross-over',frames:plan.inputs.map((f,i)=>({...f,
        direction:memory.escape.dir,jump:!memory.escape.under&&i===0&&tick===memory.escape.start,hook:false,fire:false}))};
    }
  }
  // Near a lethal ceiling the tee below has the useful angle. Even
  // during a pause, drift out of its hammer disc without jumping.
  if(!character.grounded&&foe&&foe.y-pos.y>12&&foe.y-pos.y<132&&
     Math.abs(foe.x-pos.x)<104&&danger(pos,0,-1,192)){
    const escape=Math.sign(pos.x-foe.x)||drift||1;
    if(!danger(pos,escape,0,128))
      return {source:'combat:dodge-uppercut',frames:plan.inputs.map((f,i)=>({...f,
        direction:i<6?escape:0,hook:false,jump:false,fire:false}))};
  }
  // Do not chase a crossing opponent into the wall at full speed.
  if(Math.abs(vx)>=5&&danger(pos,drift,0,96+Math.abs(vx)*10)&&
     (!foe||(foe.x-pos.x)*drift<12)){
    return {source:'combat:wall-brake',frames:plan.inputs.map((f,i)=>({...f,
      direction:i<6?-drift:0,hook:false,jump:false,fire:!!hammer&&i===0}))};
  }
  // An air jump can slow the launched tee without ending the climb.
  // Follow under it near an exposed ceiling. A hook from below would
  // pull it back down before we can meet it on the way down.
  const lift=-(opponent?.velocity?.y??0)/256;
  if(foe&&foe.y<pos.y-24&&lift>3&&['hook-pull','hook-tug'].includes(plan.reason)&&
     danger(foe,0,-1,Math.min(480,Math.max(256,lift*lift+64)))){
    const dx=foe.x-pos.x;
    return {source:'combat:follow-launch',frames:plan.inputs.map((f,i)=>({...f,
      direction:i<6&&Math.abs(dx)>20?Math.sign(dx):0,jump:false,hook:false,fire:false}))};
  }
  // Move inward while the tee below slows or comes toward the wall.
  // Pull for one refresh and let go as it passes underneath.
  if(!character.grounded&&foe&&
     ['hook-pull','hook-tug'].includes(plan.reason)&&foe.y-pos.y>48&&foe.y-pos.y<248){
    const dx=foe.x-pos.x,dir=Math.sign(dx);
    if(dir&&Math.abs(dx)<176&&dir*opponent.velocity?.x<2*256&&danger(pos,-dir,0,224)){
      const release=character.hookedPlayer===opponent.id&&Math.abs(dx)<40;
      return {source:'combat:cross-pull',frames:plan.inputs.map((f,i)=>({...f,
        direction:i<6?dir:0,hook:f.hook&&!release&&i<4,jump:false,fire:false}))};
    }
  }
  // Reset the distance once per exchange, only on clear floor. Do
  // not give up the inside position when both tees are near a wall.
  if(plan.reason==='give-space'&&foe&&character.grounded&&memory.stepped!==memory.breakUntil&&
     plan.report.distance<96&&Math.abs(foe.y-pos.y)<60){
    const back=Math.sign(pos.x-foe.x);
    if(back&&!danger(pos,back,0,224)&&!danger(foe,-back,0,160)&&
       [32,64,96].every(d=>[1,3].includes(tile(pos.x+back*d,pos.y+20)))){
      memory.stepped=memory.breakUntil;
      return {source:'combat:backstep',frames:plan.inputs.map((f,i)=>({...f,direction:i<4?back:0}))};
    }
  }
  if(!hammer)return null;
  const dx=foe.x-pos.x,dy=foe.y-pos.y,dir=Math.sign(dx);
  if(dy<-10&&danger(foe,0,-1,224)){
    // An airborne victim can reach the ceiling from a single upward hit.
    // Stay below it, aiming at the current body instead of a distant lead.
    return {source:'combat:uppercut',frames:plan.inputs.map((f,i)=>({...f,
      direction:Math.abs(dx)>32&&i<2?dir:0,targetX:Math.round(dx),targetY:Math.round(dy)}))};
  }
  if(!dir||Math.abs(dy)>=24)return null;
  const supported=character.grounded&&[1,3].includes(tile(pos.x,pos.y+20));
  const drop=supported&&[32,64,96].some(d=>[0,2].includes(tile(foe.x+d*dir,pos.y+20)));
  if(!drop&&!danger(foe,dir,0,192))return null;
  const run=plan.report.distance>48?3:0;
  return {source:'combat:edge-shove',frames:plan.inputs.map((f,i)=>({...f,
    direction:i<run?dir:0,fire:i===(run?2:0),targetX:dir*100,targetY:0}))};
}

module.exports={projectileRisk,raceArc,freezeArc,ninjaSafety,arenaTactic};

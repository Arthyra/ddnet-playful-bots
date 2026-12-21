'use strict';

// A short cast leads a moving tee by its flight time. Keep the same
// bystander and world checks both when choosing and when releasing a cast.
function lineUp(me,target,players,map){
  const a=me.position,b=target.position;
  const range=Math.hypot(b.x-a.x,b.y-a.y);
  if(range<48||range>340)return null;
  const lead=Math.min(4,1+Math.floor(range/90));
  const x=b.x-a.x+lead*target.velocity.x/256;
  const y=b.y-a.y+lead*target.velocity.y/256;
  const d=Math.hypot(x,y);
  if(d<40||d>368||!map.clear(a.x,a.y,a.x+x,a.y+y))return null;
  for(const p of players){
    if(!p.position||p===me||p===target)continue;
    const dx=p.position.x-a.x,dy=p.position.y-a.y;
    // Braking and collisions can reverse the target's velocity. Check
    // the whole corridor out to both its current and projected range.
    const end=Math.max(range,d)+28;
    for(let dt=0;dt<=lead;dt++){
      const px=dx+dt*p.velocity.x/256,py=dy+dt*p.velocity.y/256;
      const along=(x*px+y*py)/d;
      if(along>0&&along<end&&Math.abs(x*py-y*px)/d<38)return null;
    }
  }
  return {x,y};
}

// Use only the current trajectory of a grenade within sight. Look for
// a crossing between the two tees, before the grenade hits a platform.
// Our own dodge still owns all movement and jumping.
function crossing(shots,a,target,map){
  const b=target.position;
  for(const [type,x,y,...samples] of shots){
    if(type!==3||Math.abs(x-a.x)>1000||Math.abs(y-a.y)>800||y>b.y+72)continue;
    for(let i=0;i<samples.length;i+=2){
      const gx=samples[i],gy=samples[i+1],dt=4+2*i;
      if(dt<8||gy<y)continue;
      const tx=b.x+target.velocity.x/256*Math.min(dt,10);
      const ty=b.y+(target.grounded?0:target.velocity.y/256*Math.min(dt,8));
      const dx=gx-tx;
      if(Math.abs(gy-ty)>70||Math.abs(dx)>165||Math.abs(dx)<32||
         dx*(a.x-tx)<=0||Math.abs(gx-a.x)<75||Math.abs(a.x-tx)<Math.abs(dx))continue;
      if(map.clear(x,y,gx,gy))return true;
      break;
    }
  }
  return false;
}

function opening(f,b,h,map,provoked){
  const a=b.position,p=h.position,dx=p.x-a.x,dy=p.y-a.y;
  const age=f.tick-f.since;
  if(f.game==='flood'){
    // Aim from below or the side. A hook from above can save a climber.
    if(age<24||age>=177||dy>16||p.y>830)return null;
    // Reeling a descending tee straight onto the same platform helps
    // them land sooner. Save the hook for their next takeoff.
    const low=272+384*Math.round((p.x-272)/384);
    const safeX=p.y<416?(p.x<656?368:944):low;
    if(h.velocity.y>=0&&Math.abs(p.x-safeX)<68&&Math.abs(a.x-safeX)<89&&
       (p.y<416||p.y>504&&p.y<672))return null;
    if(dy<=-38&&-dy>=Math.abs(dx)*0.3)return 'drag';
    if(provoked&&Math.abs(dx)>60&&!h.grounded)return 'return';
    // Pull away from the nearest landing, never towards the safe middle.
    const top=p.y<520;
    const center=top?(p.x<656?368:944):low;
    if(Math.abs(dx)>70&&(a.x-p.x)*(p.x-center)>0&&
       (top||!h.grounded||provoked))return 'edge';
    return null;
  }
  if(age<35)return null;
  if(crossing(f.shots,a,h,map))return 'crossing';
  if(provoked)return 'return';
  // There is a long pause before the first bombs reach the platforms.
  // Invite an exposed tee off a ledge while the sky is still clear.
  if(age<165&&Math.abs(dx)>98&&((h.grounded&&p.y<6200&&dy<0)||
     (!h.grounded&&dy>40&&dy<185&&h.velocity.y<0)))return 'ledge';
  return null;
}

// A short pause at the lower shelf can separate two otherwise
// synchronized climbers. Always leave enough time for the second climb.
function canWait(f,b,h){
  const age=f.tick-f.since;
  return f.game==='flood'&&age>=72&&age<=104&&b.grounded&&Math.abs(b.position.y-657)<4&&
    Math.abs(h.position.x-b.position.x)<125&&h.position.y>=520&&h.position.y<=670&&
    (h.grounded||h.velocity.y>0||h.position.y>605);
}

module.exports={lineUp,opening,canWait};
